import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { fetchTemplate } from './fetch-template.js';
import { installDeps, npmCommand, type InstallResult } from './npm.js';
import { DIRS, fileSpec } from './project.js';
import { isInside, NAME_RE } from './names.js';
import { checkoutRoot, UI_PACKAGES_BUILD, unbuiltPackages } from './checkout.js';
import { pkg as cliPkg } from './pkg.js';
import { MDK_FALLBACK_REF, MDK_REPO_URL, mdkReleaseRef } from './mdk-repo.js';
import { DASHBOARD_APPS_ENV, type DashboardApp } from './dashboard-apps.js';
import { installShutdown } from './shutdown.js';
import { theme } from './theme.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Template subtree name — a runnable Vite app that doubles as the CLI template. */
const TEMPLATE_DIR_NAME = 'mdk-ui-shell-template';

const REPO_URL = MDK_REPO_URL;

/** The template's path inside the MDK repo, which its docs' relative links are written against. */
const TEMPLATE_REPO_PATH = `examples/${TEMPLATE_DIR_NAME}`;

/** Package root of the CLI (from `dist/lib/*.js` and `src/lib/*.ts` alike). */
const CLI_ROOT = resolve(__dirname, '..', '..');

/**
 * Default ref for the GitHub template: this CLI's own release tag, so a given
 * CLI version always scaffolds (and `npm install`s) the template it shipped
 * with rather than whatever is on a mutable branch.
 */
export function defaultTemplateRef(): string {
  return mdkReleaseRef();
}

/** Ref a failed default-release-tag fetch falls back to: the release tag may not be published yet. */
const FALLBACK_TEMPLATE_REF = MDK_FALLBACK_REF;

/**
 * Points a failed fetch at `--ref main`, but only when the ref it failed on is
 * this CLI's own release tag — the one case where "not published yet" can be
 * true. A ref chosen deliberately (a SHA, another tag, `main` itself) gets no
 * hint, since it would read oddly there.
 *
 * Keyed on the ref's value rather than on whether a `--ref` was passed: the
 * `create dashboard` command declares `defaultTemplateRef()` as the flag's
 * commander default, so by here the release tag arrives as an explicit ref
 * whether the user typed it or not.
 */
function mainHint(ref: string | undefined): string {
  if (ref !== undefined && ref !== defaultTemplateRef()) return '';
  return ` If ${defaultTemplateRef()} is not published yet, retry with --ref ${FALLBACK_TEMPLATE_REF}.`;
}

/**
 * Standalone only: a local `mdk-ui-shell-template` copied in place of the GitHub
 * fetch. CI sets it to test a packed CLI whose `v<version>` tag is not published yet.
 */
export const TEMPLATE_DIR_ENV = 'MDK_DASHBOARD_TEMPLATE_DIR';

/** Branch, tag or SHA — the characters a git ref in a URL path can safely use. */
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/**
 * Builds the GitHub tree URL for the UI shell template at a given ref. Standalone
 * (published) installs scaffold from here since the heavy Vite app is not bundled
 * into the CLI package.
 */
export function shellTemplateUrl(ref = defaultTemplateRef()): string {
  if (!REF_RE.test(ref) || ref.includes('..')) throw new Error(`Invalid git ref "${ref}".`);
  return `${REPO_URL}/tree/${ref}/${TEMPLATE_REPO_PATH}`;
}

/** Folder + package.json name for a stack's dashboard app. */
export function dashboardNameFromStack(stackName: string): string {
  return `${stackName}-dashboard`;
}

export interface DashboardOptions {
  /** Package + display name for the generated shell (e.g. `my-stack-dashboard`). */
  name: string;
  /** Project root the app is created under. */
  parentDir: string;
  /**
   * Where the app lands, relative to `parentDir` (default `apps/dashboard`).
   * Kept separate from `name` so the path stays stable while the package keeps a
   * descriptive, stack-derived name.
   */
  subdir?: string;
  /** Branch/tag to fetch from GitHub when not inside the monorepo (default: `v<cli version>`). */
  ref?: string;
  /** Overwrite the target directory if it already exists (default: false). */
  force?: boolean;
  /** Run `npm install` in the scaffolded dashboard (default: true). */
  install?: boolean;
  /**
   * Gateway base URL the dev server proxies to (`http://localhost:<port>`).
   * When omitted it is read from `<parentDir>/mdk.yaml`'s `spec.gateway.port`.
   */
  gatewayUrl?: string;
}

export interface DashboardResult {
  ok: boolean;
  message: string;
  detail?: string;
  appPath?: string;
  /** Where the template came from: the local monorepo checkout, GitHub, or `TEMPLATE_DIR_ENV`. */
  source?: 'monorepo' | 'github' | 'dir';
  /** Warning surfaced when `npm install` could not complete (scaffold still ok). */
  installWarning?: string;
  /** The first `npm install` failed and was retried with `--legacy-peer-deps`. */
  installRetried?: boolean;
  /**
   * Monorepo only: the linked MDK UI packages have no `dist/` yet, so the shell
   * cannot run until they are built. Says what to run, and where.
   */
  uiPackagesHint?: string;
}

/** npm flag the dashboard install falls back to (see `installDashboardDeps`). */
export const LEGACY_PEER_DEPS_FLAG = '--legacy-peer-deps';

/** Printed when the first install failed and the retry with LEGACY_PEER_DEPS_FLAG succeeded, under npm's error. */
export const LEGACY_PEER_DEPS_RETRY_NOTICE = `npm install failed, so it was retried with ${LEGACY_PEER_DEPS_FLAG}; the npm error above can be ignored.`;

/**
 * Runs `npm install` in the dashboard, retrying once with `--legacy-peer-deps`
 * when npm itself fails. npm 11.0 to 11.5 crash with "Cannot read properties of
 * null (reading 'edgesOut')" while resolving the template's nested optional peers
 * (oxlint -> vite-plus -> vitest 5, against the template's vitest 4); npm 11.6
 * fixed it. The retry skips that peer resolution, and the template declares the
 * MDK packages' peers itself, so the tree still builds. A missing `npm` is not
 * retried: it would fail the same way. The first attempt's npm errors are held
 * back, so an install the retry recovers shows none.
 */
function installDashboardDeps(dir: string, run: boolean): InstallResult & { retried?: boolean } {
  const first = installDeps(dir, run, [], true);
  if (first.ok || first.exitCode === undefined) return first;

  const retry = installDeps(dir, run, [LEGACY_PEER_DEPS_FLAG]);
  if (retry.ok) return { ...retry, retried: true };
  return {
    ...retry,
    retried: true,
    message: `${retry.message ?? 'npm install failed.'} If you are on npm 11.0 to 11.5, upgrade to npm 11.6 or newer.`,
  };
}

/** The MDK UI library packages the template links via `file:` (monorepo-local). */
const MDK_DEP_SCOPE = '@tetherto/';

/**
 * Locates the runnable UI shell template inside the monorepo the CLI runs from
 * (`<root>/packages/cli` → `<root>/examples/mdk-ui-shell-template`). Returns the
 * template dir (and monorepo root) when the CLI is run from the monorepo, else
 * null (published/standalone — scaffold from GitHub instead).
 */
function findLocalTemplate(): { templateDir: string; monorepoRoot: string } | null {
  const root = checkoutRoot(CLI_ROOT);
  if (!root) return null;
  const templateDir = join(root, 'examples', TEMPLATE_DIR_NAME);
  return existsSync(join(templateDir, 'package.json')) ? { templateDir, monorepoRoot: root } : null;
}

/** The published range to pin standalone MDK deps to (`^<cliVersion>`, else `latest`). */
function publishedMdkRange(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(CLI_ROOT, 'package.json'), 'utf8')) as {
      version?: string;
    };
    if (pkg.version) return `^${pkg.version}`;
  } catch {
    /* fall through */
  }
  return 'latest';
}

/**
 * Disk artifacts the runnable template accrues in place (it is a real app you can
 * `npm run dev`) that must never land in a scaffolded copy.
 */
const COPY_EXCLUDES = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.env',
  '.env.local',
  '.vite',
  'package-lock.json',
]);

function isCopyExcluded(src: string): boolean {
  const base = src.split('/').pop() ?? '';
  return COPY_EXCLUDES.has(base) || base.endsWith('.log') || base.endsWith('.tsbuildinfo');
}

// finalizeShell needs the template's package.json.
function copyTemplate(templateDir: string, appPath: string): void {
  if (!statSync(templateDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`template directory not found: ${templateDir}`);
  }
  if (!existsSync(join(templateDir, 'package.json'))) {
    throw new Error(`template directory has no package.json: ${templateDir}`);
  }
  cpSync(templateDir, appPath, { recursive: true, filter: (src) => !isCopyExcluded(src) });
}

// Builds the dashboard with any existing one (--force) moved aside, and puts that back
// if the copy or finalizing fails, so a bad template never costs the user their dashboard.
function replaceDashboard(appPath: string, build: () => void): void {
  const backup = existsSync(appPath) ? `${appPath}.mdk-replaced-${process.pid}` : undefined;
  if (backup) renameSync(appPath, backup);
  try {
    build();
  } catch (error) {
    rmSync(appPath, { recursive: true, force: true });
    if (backup) renameSync(backup, appPath);
    throw error;
  }
  if (backup) rmSync(backup, { recursive: true, force: true });
}

/**
 * Scaffolds the MDK UI shell (dashboard) into a project directory.
 *
 * When the CLI runs from the monorepo, it copies the local
 * `examples/mdk-ui-shell-template` (no network). Otherwise it downloads the
 * template subtree from GitHub. Either way it finalizes the copy for its target:
 * sets the app name, rewrites the template's monorepo-local `file:` MDK deps
 * (→ links relative to the dashboard in the monorepo, → a published range standalone),
 * and injects the display name.
 */
export async function createDashboard(opts: DashboardOptions): Promise<DashboardResult> {
  if (!NAME_RE.test(opts.name)) {
    return {
      ok: false,
      message: `Invalid dashboard name "${opts.name}". Use lowercase letters, digits, '.', '_' or '-'.`,
    };
  }
  // The target is removed recursively under --force, so it must be a directory
  // strictly inside `<parentDir>/apps` — never `apps` itself or anything above.
  const appsRoot = resolve(opts.parentDir, DIRS.apps);
  const appPath = resolve(opts.parentDir, opts.subdir ?? DIRS.dashboard);
  if (appPath === appsRoot || !isInside(appsRoot, appPath)) {
    return { ok: false, message: `Refusing to scaffold outside ${appsRoot}: ${appPath}` };
  }
  if (existsSync(appPath) && !opts.force) {
    return { ok: false, message: `${appPath} already exists (use --force to overwrite).` };
  }

  const local = findLocalTemplate();
  const templateDir = local ? undefined : process.env[TEMPLATE_DIR_ENV] || undefined;
  const gatewayUrl = opts.gatewayUrl ?? readGatewayUrl(opts.parentDir);

  try {
    if (local) {
      replaceDashboard(appPath, () => {
        copyTemplate(local.templateDir, appPath);
        finalizeShell(appPath, opts.name, { templateDir: local.templateDir, isMonorepo: true, gatewayUrl, ref: opts.ref });
      });
    } else if (templateDir) {
      replaceDashboard(appPath, () => {
        copyTemplate(resolve(templateDir), appPath);
        finalizeShell(appPath, opts.name, { templateDir: appPath, isMonorepo: false, gatewayUrl, ref: opts.ref });
      });
    } else {
      await fetchTemplate(shellTemplateUrl(opts.ref), appPath, opts.force ?? false);
      finalizeShell(appPath, opts.name, { templateDir: appPath, isMonorepo: false, gatewayUrl, ref: opts.ref });
    }

    // Installed in place, not at the project root: the dashboard is deliberately
    // outside the npm workspaces (see project.ts WORKSPACES) so its Vite/React
    // tree is never hoisted alongside the `file:`-linked MDK UI packages.
    const install = installDashboardDeps(appPath, opts.install !== false);
    const uiPackagesHint = local ? unbuiltLinksHint(appPath, local.monorepoRoot) : undefined;
    return {
      ok: true,
      message: '',
      appPath,
      source: local ? 'monorepo' : templateDir ? 'dir' : 'github',
      installWarning: install.ok ? undefined : install.message,
      installRetried: install.retried,
      ...(uiPackagesHint ? { uiPackagesHint } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      message: local
        ? 'Could not scaffold the UI shell from the local monorepo template.'
        : templateDir
          ? `Could not scaffold the UI shell from ${TEMPLATE_DIR_ENV} (${templateDir}).`
          : `Could not fetch the UI shell (check your network connection and the ref).${mainHint(opts.ref)}`,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * The MDK packages the scaffolded dashboard links with `file:` export `./dist/*`
 * and have no `prepare` step, so a fresh checkout must build them before the
 * dashboard runs. Returns the command to run when any lacks `dist/`.
 */
function unbuiltLinksHint(appPath: string, monorepoRoot: string): string | undefined {
  const pkg = JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  const linked = Object.entries(pkg.dependencies ?? {})
    .filter(([name, spec]) => name.startsWith(MDK_DEP_SCOPE) && spec.startsWith('file:'))
    .map(([, spec]) => resolve(appPath, spec.slice('file:'.length)));
  const missing = unbuiltPackages(linked);
  if (missing.length === 0) return undefined;
  const names = missing.map((dir) => dir.slice(monorepoRoot.length + 1)).join(', ');
  return `The linked MDK UI packages are not built (${names}). Build them in ${monorepoRoot}: ${UI_PACKAGES_BUILD}`;
}

/**
 * Finalize the freshly copied tree for the new runnable-template conventions:
 *  - remove a stale `package-lock.json`.
 *  - copy `.env.example` → `.env` so the app loads its config out of the box.
 *  - set package.json `name` + rewrite the template's `file:` MDK deps for the
 *    target context (relative local links in the monorepo; a published range
 *    standalone) so `npm install` resolves them from the new location.
 *  - inject the chosen name into the `APP_NAME` display constant.
 *  - pin the docs' links into the rest of the MDK repo to GitHub at `ref`.
 */
function finalizeShell(
  dir: string,
  appName: string,
  {
    templateDir,
    isMonorepo,
    gatewayUrl,
    ref = defaultTemplateRef(),
  }: { templateDir: string; isMonorepo: boolean; gatewayUrl?: string | null; ref?: string },
): void {
  rmSync(join(dir, 'package-lock.json'), { force: true });

  // Activate the env file: Vite loads `.env`, not `.env.example`. Copied rather
  // than renamed so the example stays in the repo as the committed reference —
  // the generated `.env` is machine-local and gitignored.
  const envExample = join(dir, '.env.example');
  const envFile = join(dir, '.env');
  if (existsSync(envExample) && !existsSync(envFile)) {
    copyFileSync(envExample, envFile);
  }

  // Point the dev-server proxy at this stack's gateway (mdk.yaml port), and sign
  // in the way an MDK Gateway does: user name and password (`mdk user add`),
  // checked by the Kernel's token issuer. No bypass: the Gateway enforces spec.rbac.
  if (gatewayUrl && existsSync(envFile)) {
    let env = readFileSync(envFile, 'utf8');
    env = setEnvVar(env, 'VITE_GATEWAY_URL', gatewayUrl);
    env = setEnvVar(env, 'VITE_OAUTH_BASE_URL', gatewayUrl);
    env = setEnvVar(env, 'VITE_AUTH_MODE', 'password');
    env = setEnvVar(env, 'VITE_AUTH_BYPASS', 'false');
    writeFileSync(envFile, env, 'utf8');
  }

  rewritePackageJson(join(dir, 'package.json'), { appName, templateDir, isMonorepo });
  setDisplayName(dir, appName);
  rewriteDocLinks(dir, ref);
}

/** Inline `](target)` links and `[slug]: target` definitions in Markdown. */
const MD_LINK_RE = /(\]\(\s*<?|^\s*\[[^\]]+\]:\s*<?)([^)\s>#]+)(#[^)\s>]*)?/gm;

/**
 * The template's docs link into the rest of the MDK repo (`../../ui/packages/…`,
 * `../mvp-site/…`); copied out of the repo those links dangle. Rewrite each
 * relative link that leaves the app to its GitHub URL at `ref`, the release the
 * template came from. Links inside the app and fenced code are left alone.
 */
export function rewriteDocLinks(dir: string, ref: string): void {
  for (const file of listMarkdown(dir)) {
    const fileDir = relative(dir, dirname(file)).split(sep).join('/');
    let fenced = false;
    const body = readFileSync(file, 'utf8');
    const next = body
      .split('\n')
      .map((line) => {
        if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
        if (fenced) return line;
        return line.replace(MD_LINK_RE, (match, lead: string, target: string, hash = '') => {
          if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return match;
          if (!posix.normalize(posix.join(fileDir, target)).startsWith('../')) return match;
          const repoPath = posix.normalize(posix.join(TEMPLATE_REPO_PATH, fileDir, target));
          if (repoPath.startsWith('../')) return match;
          const kind = target.endsWith('/') ? 'tree' : 'blob';
          return `${lead}${REPO_URL}/${kind}/${ref}/${repoPath.replace(/\/$/, '')}${hash}`;
        });
      })
      .join('\n');
    if (next !== body) writeFileSync(file, next, 'utf8');
  }
}

function listMarkdown(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listMarkdown(path);
    return entry.name.endsWith('.md') ? [path] : [];
  });
}

/** Reads `http://localhost:<gateway.port>` from `<parentDir>/mdk.yaml`, else null. */
function readGatewayUrl(parentDir: string): string | null {
  const specPath = resolve(parentDir, 'mdk.yaml');
  if (!existsSync(specPath)) return null;
  try {
    const doc = parseYaml(readFileSync(specPath, 'utf8')) as {
      spec?: { gateway?: { port?: number } };
    };
    const port = doc.spec?.gateway?.port;
    if (typeof port === 'number' && port > 0) return `http://localhost:${port}`;
  } catch {
    /* not fatal — fall back to the template default */
  }
  return null;
}

/** Sets `KEY=value` in a dotenv string, replacing an existing line or appending. */
function setEnvVar(content: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(content)) return content.replace(re, line);
  return `${content}${content.endsWith('\n') ? '' : '\n'}${line}\n`;
}

/**
 * Rewrite the scaffolded package.json for its target context. The app takes the
 * chosen bare name (the `@tetherto/` scope belongs to the MDK library packages).
 * The template links MDK packages via `file:` so it runs in place; a copy must
 * not inherit those now-broken relative links:
 *   - MONOREPO → resolve each `file:` link against the template dir, then
 *     write it relative to the scaffolded app (committable, no workspace needed).
 *   - STANDALONE → rewrite `file:` MDK deps to a published range.
 */
function rewritePackageJson(
  pkgJsonPath: string,
  { appName, templateDir, isMonorepo }: { appName: string; templateDir: string; isMonorepo: boolean },
): void {
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
    name?: string;
    dependencies?: Record<string, string>;
  };
  pkg.name = appName;

  const deps = pkg.dependencies;
  if (deps) {
    const range = publishedMdkRange();
    for (const [name, spec] of Object.entries(deps)) {
      if (!spec.startsWith('file:') || !name.startsWith(MDK_DEP_SCOPE)) continue;
      deps[name] = isMonorepo
        ? fileSpec(dirname(pkgJsonPath), resolve(templateDir, spec.slice('file:'.length)))
        : range;
    }
  }
  writeFileSync(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

/**
 * The shell centralises its human-facing name in an `APP_NAME` constant
 * (src/constants/env.ts) — the browser tab + Home heading read it. Rewrite it to
 * the chosen name. No-op for templates without that constant.
 */
function setDisplayName(dir: string, appName: string): void {
  const envPath = join(dir, 'src', 'constants', 'env.ts');
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, 'utf8');
  // A replacer function (not a `$`-pattern string) and a JSON-encoded literal,
  // so nothing in the name is interpreted by `replace` or as TypeScript.
  const next = content.replace(
    /(export const APP_NAME\s*=\s*)(['"]).*?\2/,
    (_match, prefix: string) => `${prefix}${JSON.stringify(appName)}`,
  );
  if (next !== content) writeFileSync(envPath, next, 'utf8');
}

/** True when `dir` has a package.json declaring an npm `dev` script. */
function hasDevScript(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    return typeof pkg.scripts?.dev === 'string';
  } catch {
    return false;
  }
}

/**
 * Every app under `apps/` that can run as a dashboard — i.e. has a `dev` script
 * — by directory name, sorted. A scaffolded *app* declares `dev:ui` rather than
 * `dev` (see `app-scaffold.ts`), so this lists dashboards only.
 *
 * The directory name is the selector because `mdk create dashboard <name>`
 * creates `apps/<name>`; the one divergence is the default dashboard, whose
 * directory is `dashboard` while its package is `<stack>-dashboard`.
 */
export function dashboardNames(projectDir: string): string[] {
  const appsRoot = resolve(projectDir, DIRS.apps);
  if (!existsSync(appsRoot)) return [];
  return readdirSync(appsRoot)
    .sort()
    .filter((name) => hasDevScript(join(appsRoot, name)));
}

/**
 * Locates a scaffolded dashboard app in a project.
 *
 * With a `name` it is `apps/<name>` or nothing — a project can hold several
 * dashboards, so a named request must never silently land on another one.
 * Callers validate the name first (`isValidName`); the `isInside` guard here is
 * the backstop that keeps a traversing name inside `apps/`.
 *
 * With no name, tries the canonical `apps/dashboard` first (what `mdk create
 * dashboard` uses with no name); failing that, the first `apps/*` with a `dev`
 * script, so a dashboard created with a custom name is still found without
 * extra plumbing. Callers say which one they picked — see `mdk run dashboard`.
 *
 * Returns null when no matching app is found.
 */
export function findDashboardDir(projectDir: string, name?: string): string | null {
  const appsRoot = resolve(projectDir, DIRS.apps);

  if (name !== undefined) {
    const dir = resolve(appsRoot, name);
    if (!isInside(appsRoot, dir) || dir === appsRoot) return null;
    return hasDevScript(dir) ? dir : null;
  }

  const canonical = resolve(projectDir, DIRS.dashboard);
  if (hasDevScript(canonical)) return canonical;

  if (!existsSync(appsRoot)) return null;
  for (const entry of readdirSync(appsRoot).sort()) {
    const dir = join(appsRoot, entry);
    if (hasDevScript(dir)) return dir;
  }
  return null;
}

/** The line Vite prints once its dev server listens: `  ➜  Local:   http://localhost:3030/`. */
const DEV_SERVER_LISTENING = /\bLocal:\s+https?:\/\//;
const DASHBOARD_UP_TIMEOUT_MS = 30_000;
/** How long `stop()` waits after SIGTERM before SIGKILL; under the shutdown's own grace period, so the kill lands first. */
const DASHBOARD_STOP_GRACE_MS = 3000;

/** The CLI's pid, read by dashboard-guard.ts (not imported here: importing it would run it). */
const GUARD_PARENT_PID_ENV = 'MDK_DASHBOARD_PARENT_PID';

/**
 * Windows only: `NODE_OPTIONS` that preload dashboard-guard into each Node
 * process of the dev server chain, so it exits once this CLI is gone (see that
 * file). The guard sits next to this module, `.js` in `dist/` and `.ts` when
 * run from source. A file URL is used because NODE_OPTIONS reads a backslash in
 * a quoted Windows path as an escape, and a URL has neither backslashes nor spaces.
 */
function guardNodeOptions(): string {
  const guard = new URL(`./dashboard-guard${extname(fileURLToPath(import.meta.url))}`, import.meta.url);
  return [process.env.NODE_OPTIONS, `--import=${guard.href}`].filter(Boolean).join(' ');
}

/**
 * A scaffolded dashboard keeps the template's package.json `version`: the MDK
 * release it came from. One older than this CLI can import packages or entry
 * points a later release removed, which shows only as a blank page with the
 * error in the browser console, so say so before starting it.
 */
export function staleDashboardWarning(projectDir: string, dir: string): string | undefined {
  let version: unknown;
  try {
    version = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: unknown }).version;
  } catch {
    return undefined;
  }
  if (typeof version !== 'string' || version.localeCompare(cliPkg.version, 'en', { numeric: true }) >= 0) {
    return undefined;
  }
  const name = dir === resolve(projectDir, DIRS.dashboard) ? '' : ` ${basename(dir)}`;
  return (
    `${relative(projectDir, dir) || dir} was scaffolded from the MDK ${version} template and this CLI is ${cliPkg.version}. ` +
    `If it shows a blank page or misses newer features, recreate it with \`mdk create dashboard${name} --force\` ` +
    '(this replaces the folder, so copy your own pages out first).'
  );
}

/** A running dashboard dev server and how to stop it. */
export interface DashboardHandle {
  process: ChildProcess;
  stop: () => Promise<void>;
  /** Resolves with how the dev server exited (`code 1`), if it exits without `stop()`. */
  crashed: Promise<string>;
}

/**
 * Runs the dashboard's dev server (`npm run dev`) in `dir`, streaming its
 * output directly to this process's stdio.
 *
 * Unlike the Kernel, Gateway and Workers — all booted in-process — the
 * dashboard is a separate Vite/React app with its own dependency tree (kept out
 * of the project's npm workspaces precisely so its React is never hoisted
 * alongside anyone else's, see `project.ts`), so it can only run as its own
 * process. `apps` (see `describeDashboardApps`) reaches it in the
 * `MDK_DASHBOARD_APPS` environment variable, so it can load their UIs. The
 * returned promise resolves once the dev server prints the `Local:` URL Vite
 * prints when it listens (or, failing that, after `DASHBOARD_UP_TIMEOUT_MS`,
 * with a warning), and rejects if it could not start (e.g. `npm` missing) or
 * exits before that.
 */
export function runDashboard(dir: string, apps: DashboardApp[] = []): Promise<DashboardHandle> {
  return new Promise((resolveHandle, reject) => {
    // Fixed argv only: win32 needs a shell to run `npm.cmd` (see npm.ts).
    // `npm run dev` is a chain (npm → sh → vite), and SIGTERM to npm alone can
    // leave Vite holding its port. `detached` makes the chain its own process
    // group, so stop() signals all of it; the CLI owns Ctrl+C and stops it.
    // stdin is ignored then: a background group that reads the terminal is
    // suspended (SIGTTIN), so Vite's keyboard shortcuts are given up to keep it
    // running. Windows has no process groups: there the guard ends the chain if
    // the CLI is killed, and stop() kills the process tree.
    const win32 = process.platform === 'win32';
    const ownGroup = !win32;
    const child = spawn(...npmCommand(['run', 'dev']), {
      cwd: dir,
      // stdout is piped to see the URL the dev server prints once it listens.
      stdio: [ownGroup ? 'ignore' : 'inherit', 'pipe', 'inherit'],
      detached: ownGroup,
      // The installed apps travel to the dev server, which serves their UIs.
      env: {
        ...process.env,
        // Piping stdout hides the terminal from the dev server, which would then drop its colours.
        ...(process.stdout.isTTY ? { FORCE_COLOR: '1' } : {}),
        [DASHBOARD_APPS_ENV]: JSON.stringify(apps),
        ...(win32 ? { [GUARD_PARENT_PID_ENV]: String(process.pid), NODE_OPTIONS: guardNodeOptions() } : {}),
      },
      shell: win32,
    });

    const signal = (sig: NodeJS.Signals): void => {
      // child.kill() would end only the cmd.exe the shell adds, leaving npm and
      // Vite running. A console process cannot be asked to stop from outside, so
      // the whole tree is killed whichever signal was meant.
      if (win32 && child.pid !== undefined) {
        const res = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        if (res.status === 0) return;
      }
      if (ownGroup && child.pid !== undefined) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch {
          /* group already gone: fall back to the child itself */
        }
      }
      child.kill(sig);
    };

    // Signal 0 only probes: it succeeds while any process is left in the group.
    const groupAlive = (): boolean => {
      if (!ownGroup || child.pid === undefined) return false;
      try {
        process.kill(-child.pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const gone = (): boolean => (child.exitCode !== null || child.signalCode !== null) && !groupAlive();

    let stopping = false;
    let crash: (how: string) => void = () => {};
    const handle: DashboardHandle = {
      process: child,
      crashed: new Promise((resolve) => (crash = resolve)),
      stop: () =>
        new Promise((resolveStop) => {
          stopping = true;
          if (gone()) {
            resolveStop();
            return;
          }
          // npm exiting is not proof Vite has: wait for the whole group, and kill a
          // group that outlives the grace period, so the CLI never exits with Vite
          // still on its port.
          const deadline = Date.now() + DASHBOARD_STOP_GRACE_MS;
          let killed = false;
          const poll = setInterval(() => {
            if (!killed && Date.now() >= deadline) {
              killed = true;
              signal('SIGKILL');
            }
            // Nothing outlives SIGKILL for long; don't hang the CLI on one that does.
            if (gone() || (killed && Date.now() >= deadline + DASHBOARD_STOP_GRACE_MS)) {
              clearInterval(poll);
              resolveStop();
            }
          }, 100);
          signal('SIGTERM');
        }),
    };

    // The CLI installs its shutdown only once this resolves, and the detached
    // group never sees the terminal's Ctrl+C or hangup — so until then the same
    // shutdown stops the group from here, or the CLI would exit and leave Vite
    // holding its port.
    const release = ownGroup ? installShutdown([{ label: 'dashboard', stop: handle.stop }]) : () => {};
    const settle = (): void => {
      clearTimeout(timer);
      release();
    };

    let up = false;
    const started = (): void => {
      up = true;
      settle();
      resolveHandle(handle);
    };
    // A dev server that never prints the line (a silent logLevel, its own dev script) still counts as up.
    const timer = setTimeout(() => {
      process.stderr.write(
        `${theme.warn('warning')}: the dashboard dev server printed no Local: URL within ${DASHBOARD_UP_TIMEOUT_MS / 1000}s; it may still be starting.\n`,
      );
      started();
    }, DASHBOARD_UP_TIMEOUT_MS);

    child.once('error', (error: NodeJS.ErrnoException) => {
      settle();
      reject(
        error.code === 'ENOENT'
          ? new Error(`${error.path ?? 'npm'} was not found on PATH — cannot start the dashboard dev server.`)
          : new Error(`Failed to start the dashboard dev server: ${error.message}`),
      );
    });

    // Whole lines, so a URL split across chunks still matches; colour codes stripped first.
    let partial = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      if (up) return;
      const lines = (partial + chunk.toString()).split('\n');
      partial = lines.pop() ?? '';
      if (lines.some((line) => DEV_SERVER_LISTENING.test(stripVTControlCharacters(line)))) started();
    });

    child.once('exit', (code, signal) => {
      settle();
      if (stopping) return;
      const how = signal ? `signal ${signal}` : `code ${code}`;
      reject(new Error(`The dashboard dev server exited with ${how} before it started.`));
      crash(how);
    });
  });
}
