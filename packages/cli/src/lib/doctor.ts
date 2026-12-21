import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_CATALOG, WORKER_CATALOG } from './catalog.js';
import { checkoutRoot } from './checkout.js';
import { NPM_PACKAGE_RE, npmCommand, npmNeedsShell } from './npm.js';
import { pkg as cli } from './pkg.js';
import { DIRS, isFileLinkedFromProject, isWorkspaceMember } from './project.js';
import { resolvePackageDir } from './runtime.js';
import { isLocalPackagePath, type StackSpec } from './spec.js';
import {
  cloneCommand,
  cloneInstallCommand,
  MDK_REPO_URL,
  mdkSourceRoot,
  parseCloneDir,
  WORKERS_SOURCE_DIR_ENV,
} from './worker-clone.js';

/**
 * The dependency check behind `mdk doctor`: every `@tetherto/mdk-*` dependency of the project
 * resolves to a published package in the stack's MAJOR. The stack's MAJOR is the running CLI's,
 * because the CLI brings the Kernel, the Gateway and the app runtime that `mdk run` starts.
 *
 * Read-only and offline: it reads the project's manifests and its `node_modules`. Asking the
 * registry is a separate, opt-in step (`verifyPublished`).
 */

/** Package root of the CLI (from `dist/lib/*.js` and `src/lib/*.ts` alike). */
const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const MDK_PACKAGE_PREFIX = '@tetherto/mdk-';

export type FindingLevel = 'error' | 'warning';

export type FindingCode =
  /** Declared, but no copy is installed where the manifest resolves it from. */
  | 'not-installed'
  /** Comes from a path, a link or a git source instead of the registry. */
  | 'not-published'
  /** Installed, but in another release line than the stack's: another MAJOR, or another MINOR on `0.x`. */
  | 'wrong-major'
  /** The registry has no such version (`--registry`). */
  | 'not-on-registry'
  /** The registry could not be asked (`--registry`). */
  | 'registry-unverified';

export interface DependencyFinding {
  level: FindingLevel;
  code: FindingCode;
  package: string;
  /** The manifest that declares it, relative to the project. */
  manifest: string;
  /** What that manifest declares. */
  spec: string;
  /** The version found on disk, or null when none is installed. */
  installed: string | null;
  message: string;
}

export interface DependencyReport {
  /** The stack's MAJOR: the running CLI's. */
  major: number;
  /** The release line dependencies must be in: the MAJOR, or `0.<MINOR>` before `1.0.0`. */
  line: string;
  cliVersion: string;
  /** Manifests read, relative to the project. */
  manifests: string[];
  /** `@tetherto/mdk-*` dependencies checked across them. */
  checked: number;
  /** Packages left out because they version independently of MDK. */
  skipped: string[];
  findings: DependencyFinding[];
  ok: boolean;
}

export type RegistryAnswer = 'published' | 'missing' | 'unknown';
export type RegistryLookup = (name: string, version: string, dir: string) => RegistryAnswer;

export interface DependencyCheckOptions {
  /** Defaults to the running CLI's version. */
  cliVersion?: string;
  /** Defaults to the checkout the CLI runs from, or null for a published install. */
  checkout?: string | null;
  /** Where `mdk onboard` keeps its clones of the MDK repo. Defaults to `~/.mdk/src`. */
  sourceRoot?: string;
  /**
   * The local MDK tree `mdk onboard` takes the catalog Workers from in place of a clone, as
   * `MDK_WORKERS_SOURCE_DIR` names it (CI sets it to test a packed CLI before its tag is published).
   * Defaults to that variable; unset or empty, there is none.
   */
  sourceDir?: string | null;
  /** Set to also ask the registry for every version installed from it. */
  registry?: RegistryLookup;
}

interface Manifest {
  dir: string;
  /** Its package.json, relative to the project. */
  path: string;
  /** The project's own source, so its devDependencies are installed and count. */
  owned: boolean;
  /** An app's `ui-src`: installed only to rebuild the UI, which the app runs without. */
  uiSource: boolean;
  json: Record<string, unknown>;
}

/**
 * Catalog packages that install from their own repository (`source`) version independently of
 * MDK, so their own version and origin are not checked. The MDK packages they depend on still are.
 */
const INDEPENDENT = new Set([...APP_CATALOG, ...WORKER_CATALOG].filter((e) => e.source).map((e) => e.value));

/**
 * The release line a version belongs to: its MAJOR, or `0.<MINOR>` before `1.0.0`, where a MINOR
 * release can break a public interface.
 */
const releaseLine = (version: string): string | null => {
  const m = /^v?(\d+)\.(\d+)\./.exec(version);
  if (!m) return null;
  return Number(m[1]) === 0 ? `0.${Number(m[2])}` : String(Number(m[1]));
};

/** `path` with its symlinks resolved; for a path that does not exist, those of its nearest existing ancestor. */
function real(path: string): string {
  const full = resolve(path);
  for (let at = full; ; at = dirname(at)) {
    try {
      return join(realpathSync(at), relative(at, full));
    } catch {
      if (dirname(at) === at) return full;
    }
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(real(parent), real(child));
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** The clone folder under `sourceRoot` that `path` points into (`~/.mdk/src/mdk-<ref>`), or null outside it. */
function cloneOf(sourceRoot: string, path: string): string | null {
  if (!isInside(sourceRoot, path)) return null;
  const first = relative(real(sourceRoot), real(path)).split(sep)[0];
  return first ? join(sourceRoot, first) : null;
}

/**
 * The clone under `sourceRoot` that `target` points into, when that clone folder is missing: a
 * project onboarded on another machine, or committed and checked out on a fresh CI runner.
 */
function missingClone(sourceRoot: string, target: string): string | null {
  const clone = cloneOf(sourceRoot, target);
  return clone && !existsSync(clone) ? clone : null;
}

/**
 * The clone of `main` that `path` points into (`mdk-main-<commit>`): `mdk onboard` makes one when
 * this CLI's release tag is not on the MDK repository yet, and its packages can be of another release.
 */
function fallbackClone(sourceRoot: string, path: string): string | null {
  const clone = cloneOf(sourceRoot, path);
  return clone && parseCloneDir(clone)?.commit ? clone : null;
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The directories in `dir`, a link to one included. */
function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .map((name) => join(dir, name))
      .filter(isDirectory);
  } catch {
    return [];
  }
}

/**
 * The nearest directory at or above `dir` with a package.json: a catalog subpath has none of its
 * own. Never looks above the project, whose parent directories are not part of it, and for a
 * path outside the project (`walkUp` false) only at `dir` itself, where no parent is known to be.
 */
function packageRoot(dir: string, projectDir: string, walkUp: boolean): string | null {
  const start = real(dir);
  if (!walkUp) return existsSync(join(start, 'package.json')) ? start : null;
  for (let at = start; ; at = dirname(at)) {
    if (existsSync(join(at, 'package.json'))) return at;
    if (at === projectDir || dirname(at) === at) return null;
  }
}

/**
 * The manifests that can carry an MDK dependency: the project root, what `mdk create` scaffolds
 * (`apps/*`, each app's `ui-src`, `workers/*`), and every package `mdk.yaml` declares.
 */
function collectManifests(projectDir: string, spec: StackSpec | null): Manifest[] {
  const candidates = [projectDir, ...subdirs(join(projectDir, DIRS.workers))];
  const uiSources = new Set<string>();
  for (const app of subdirs(join(projectDir, DIRS.apps))) {
    candidates.push(app, join(app, 'ui-src'));
    uiSources.add(real(join(app, 'ui-src')));
  }
  for (const entry of spec ? [...spec.spec.workers, ...spec.spec.apps] : []) {
    try {
      const dir = resolvePackageDir(projectDir, entry.package);
      // An installed package always has a package.json at its root to stop at; a path need not.
      const root = packageRoot(dir, projectDir, !isLocalPackagePath(entry.package) || isInside(projectDir, dir));
      if (root) candidates.push(root);
    } catch {
      // Not installed: `mdk status` and the environment checks already name it.
    }
  }

  const seen = new Set<string>();
  const manifests: Manifest[] = [];
  for (const candidate of candidates) {
    const dir = real(candidate);
    if (seen.has(dir)) continue;
    seen.add(dir);
    const json = readJson(join(dir, 'package.json'));
    if (!json) continue;
    const path = relative(projectDir, join(dir, 'package.json'));
    manifests.push({
      dir,
      path: path.split(sep).join('/'),
      // Judged from the project down, so a project that itself sits under a node_modules is still its own.
      owned: !path.split(sep).includes('node_modules'),
      uiSource: uiSources.has(dir),
      json,
    });
  }
  return manifests;
}

/** Each `@tetherto/mdk-*` dependency of a manifest, once; `optional` when npm may leave it out. */
function mdkDependencies(manifest: Manifest): Array<{ name: string; declared: string; optional: boolean }> {
  const fields = manifest.owned
    ? ['dependencies', 'optionalDependencies', 'devDependencies']
    : ['dependencies', 'optionalDependencies'];
  const found = new Map<string, { name: string; declared: string; optional: boolean }>();
  for (const field of fields) {
    const deps = manifest.json[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, declared] of Object.entries(deps)) {
      if (!name.startsWith(MDK_PACKAGE_PREFIX) || typeof declared !== 'string') continue;
      // npm installs a package listed in both fields as optional.
      if (field === 'optionalDependencies') found.set(name, { name, declared, optional: true });
      else if (!found.has(name)) found.set(name, { name, declared, optional: false });
    }
  }
  return [...found.values()];
}

/** The path a `file:`, `link:`, `workspace:` or bare-path spec points at, or null for any other spec. */
function localTarget(spec: string, fromDir: string): string | null {
  const m = /^(file|link|workspace):(.*)$/.exec(spec);
  if (m) return m[1] === 'workspace' ? fromDir : resolve(fromDir, m[2]!);
  return /^(\.{1,2}[\\/]|[\\/]|~[\\/])/.test(spec) || isAbsolute(spec) ? resolve(fromDir, spec) : null;
}

/** A URL without the credentials it can carry (`git+https://user:token@host/repo.git`): reports get shared and logged. */
function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]+@/i, '$1');
}

/** A git, GitHub or URL spec (`git@host:owner/repo` and `owner/repo` included): fetched from somewhere other than the registry. */
function isRemoteSource(spec: string): boolean {
  return (
    /^(git\+|git:|ssh:|github:|gitlab:|bitbucket:|gist:|https?:)/.test(spec) ||
    /^[^@\s/:]+@[^:\s/]+:\S/.test(spec) ||
    /^[A-Za-z0-9][\w.-]*\/[\w.-]+(#.*)?$/.test(spec)
  );
}

/** The copy of `name` Node resolves from `fromDir`: the first `node_modules/<name>` walking up. */
function installedCopy(name: string, fromDir: string): { dir: string; modules: string; version: string | null } | null {
  for (let at = fromDir; ; at = dirname(at)) {
    const modules = join(at, 'node_modules');
    const dir = join(modules, name);
    const json = readJson(join(dir, 'package.json'));
    if (json) return { dir, modules, version: typeof json.version === 'string' ? json.version : null };
    if (dirname(at) === at) return null;
  }
}

/**
 * True when the installed copy is a real `node_modules/<name>` directory inside the `node_modules`
 * it was found in, not a link out of it: to a path, or to a global install (`npm link`).
 */
function isRegistryInstall(copy: { dir: string; modules: string }, name: string): boolean {
  return real(copy.dir).split(sep).join('/').endsWith(`/node_modules/${name}`) && isInside(copy.modules, copy.dir);
}

/**
 * Checks every `@tetherto/mdk-*` dependency of the project. A link into the checkout the CLI
 * itself runs from is how `mdk create` and `mdk onboard` wire a project there, and a link into a
 * clone under `~/.mdk/src` is how `mdk onboard` installs a catalog Worker, which is not on npm, or into
 * the local tree `MDK_WORKERS_SOURCE_DIR` names when it takes them from there instead.
 * Both are warnings, and so are the links between workspaces inside either tree; any other path,
 * link or git source is an error.
 */
export function checkDependencies(
  projectDir: string,
  spec: StackSpec | null,
  opts: DependencyCheckOptions = {},
): DependencyReport {
  const project = real(projectDir);
  const cliVersion = opts.cliVersion ?? cli.version;
  const stackLine = releaseLine(cliVersion) ?? '0';
  const checkout = opts.checkout === undefined ? checkoutRoot(CLI_ROOT) : opts.checkout;
  const sourceRoot = opts.sourceRoot ?? mdkSourceRoot();
  // An empty value stays out: resolve('') is the working directory, which would hold every link.
  const envDir = opts.sourceDir === undefined ? process.env[WORKERS_SOURCE_DIR_ENV] : opts.sourceDir;
  const sourceDir = envDir ? resolve(envDir) : null;
  const manifests = collectManifests(project, spec);
  const findings: DependencyFinding[] = [];
  const skipped = new Set<string>();
  const registryAnswers = new Map<string, RegistryAnswer>();
  let checked = 0;

  // Each install directory reads its own .npmrc, so an answer holds for that directory only. One
  // registry that does not answer will not answer for the next package either: stop asking there.
  const registryDown = new Set<string>();
  const ask = (name: string, version: string, dir: string): RegistryAnswer => {
    const key = `${dir}\n${name}@${version}`;
    if (!registryAnswers.has(key)) {
      const answer = registryDown.has(dir) ? 'unknown' : opts.registry!(name, version, dir);
      if (answer === 'unknown') registryDown.add(dir);
      registryAnswers.set(key, answer);
    }
    return registryAnswers.get(key)!;
  };
  // The directory npm installed a copy from, whose .npmrc it read: the one holding the outermost
  // node_modules the copy sits under.
  const installedFrom = (modules: string): string => {
    const owner = dirname(real(modules));
    if (!isInside(project, owner)) return owner;
    const parts = relative(project, owner).split(sep);
    const at = parts.indexOf('node_modules');
    return at === -1 ? owner : join(project, ...parts.slice(0, at));
  };

  // npm records where each installed copy came from in node_modules/.package-lock.json. A copy
  // an `overrides` entry or another manifest pinned to a git source or a tarball on disk sits in
  // node_modules like a registry install, and only that record tells them apart.
  const installRecords = new Map<string, Record<string, unknown>>();
  const recordedSource = (copyDir: string, installDir: string): string | null => {
    if (!installRecords.has(installDir)) {
      const packages = readJson(join(installDir, 'node_modules', '.package-lock.json'))?.packages;
      installRecords.set(installDir, packages && typeof packages === 'object' ? (packages as Record<string, unknown>) : {});
    }
    const entry = installRecords.get(installDir)![relative(installDir, real(copyDir)).split(sep).join('/')];
    const resolved = entry && typeof entry === 'object' ? (entry as { resolved?: unknown }).resolved : null;
    return typeof resolved === 'string' && /^(git\+|git:|ssh:|file:)/.test(resolved) ? withoutCredentials(resolved) : null;
  };

  for (const manifest of manifests) {
    const manifestPath = manifest.path;
    // npm installs a path-linked or workspace package from the project root, and nothing is ever
    // installed by hand inside a package under node_modules.
    const installAtRoot =
      !manifest.owned || isFileLinkedFromProject(project, manifest.dir) || isWorkspaceMember(project, manifest.dir);
    const installDir = installAtRoot || dirname(manifestPath) === '.' ? 'the project directory' : dirname(manifestPath);
    for (const { name, declared, optional } of mdkDependencies(manifest)) {
      if (INDEPENDENT.has(name)) {
        skipped.add(name);
        continue;
      }
      checked++;
      const copy = installedCopy(name, manifest.dir);
      const installed = copy?.version ?? null;
      const shown = withoutCredentials(declared);
      const add = (level: FindingLevel, code: FindingCode, message: string): void => {
        findings.push({ level, code, package: name, manifest: manifestPath, spec: shown, installed, message });
      };

      const target = localTarget(declared, manifest.dir);
      const linked = target ?? (copy && !isRegistryInstall(copy, name) ? real(copy.dir) : null);
      const source = copy && !linked && !isRemoteSource(declared) ? recordedSource(copy.dir, installedFrom(copy.modules)) : null;
      let fromRegistry = false;
      if (linked) {
        const where = target ? shown : linked;
        if (checkout != null && isInside(checkout, linked)) {
          add('warning', 'not-published', `${name} is linked from the MDK checkout this CLI runs from (${where}), not installed from the registry.`);
        } else if (isInside(sourceRoot, linked)) {
          add('warning', 'not-published', `${name} is linked from the MDK source clone under ~/.mdk/src (${where}), not installed from the registry.`);
        } else if (sourceDir != null && isInside(sourceDir, linked)) {
          add('warning', 'not-published', `${name} is linked from the MDK source tree ${WORKERS_SOURCE_DIR_ENV} names (${where}), not installed from the registry.`);
        } else {
          add('error', 'not-published', `${name} resolves to a path (${where}), not a published package. Depend on ^${cliVersion} instead.`);
        }
      } else if (isRemoteSource(declared)) {
        add('error', 'not-published', `${name} is installed from ${shown}, not from the registry. Depend on ^${cliVersion} instead.`);
      } else if (source) {
        add(
          'error',
          'not-published',
          `${name} (${shown}) is installed from ${source}, not from the registry. Remove the override or dependency that pins it there.`,
        );
      } else {
        fromRegistry = true;
      }

      if (!copy) {
        // npm may leave an optional dependency out (another platform, a failed build): not a finding.
        if (optional) continue;
        const clone = target ? missingClone(sourceRoot, target) : null;
        if (clone && target) {
          const made = parseCloneDir(clone);
          const repoPath = relative(real(clone), real(target)).split(sep).join('/');
          add(
            'error',
            'not-installed',
            `${name} (${shown}) is not installed: it links into ${clone}, the MDK source clone mdk onboard makes, which is not on this machine. ` +
              `npm install cannot create it: run ${cloneCommand({ cloneDir: clone, ...made })}, then ${cloneInstallCommand(clone, [repoPath])}, ` +
              `then npm install in ${installDir}; or run mdk onboard on this machine.`,
          );
        } else if (manifest.uiSource) {
          add('warning', 'not-installed', `${name} (${shown}) is not installed; it is needed only to rebuild the app's UI. Run npm install in ${dirname(manifestPath)}.`);
        } else {
          add('error', 'not-installed', `${name} (${shown}) is not installed. Run npm install in ${installDir}.`);
        }
        continue;
      }
      if (installed === null || releaseLine(installed) !== stackLine) {
        const fallback = linked ? fallbackClone(sourceRoot, linked) : null;
        const mismatch = `${name} is installed at ${installed ?? 'an unknown version'}, but this stack runs MDK ${stackLine}.x (CLI ${cliVersion}).`;
        add(
          'error',
          'wrong-major',
          fallback
            ? `${mismatch} It is linked from ${fallback}, a clone of main that mdk onboard fell back to because v${cliVersion} ` +
                `was not on ${MDK_REPO_URL} yet. Once that tag is published, run mdk onboard again to link it from the release.`
            : mismatch,
        );
        continue;
      }

      if (!fromRegistry || !opts.registry || installed === null) continue;
      const key = `${name}@${installed}`;
      const answer = ask(name, installed, installedFrom(copy.modules));
      if (answer === 'missing') {
        add('error', 'not-on-registry', `${key} was not found on the registry npm uses here: it is not published there, or this npm may not read it.`);
      } else if (answer === 'unknown') {
        add('warning', 'registry-unverified', `${key} could not be verified: the registry did not answer.`);
      }
    }
  }

  return {
    major: Number(stackLine.split('.')[0]),
    line: stackLine,
    cliVersion,
    manifests: manifests.map((m) => m.path),
    checked,
    skipped: [...skipped].sort(),
    findings,
    ok: !findings.some((f) => f.level === 'error'),
  };
}

const REGISTRY_TIMEOUT_MS = 15_000;
const VERSION_RE = /^[0-9A-Za-z.+-]+$/;

/**
 * Asks the registry npm is configured with in `dir` whether `name@version` is published
 * (`npm view`). `missing` only when npm says so: a 404, or a clean answer with no such version.
 * Anything else (offline, a timeout, an auth failure) is `unknown`.
 */
export const verifyPublished: RegistryLookup = (name, version, dir) => {
  // npm runs through a shell on Windows, so only names and versions with nothing to interpret.
  if (!NPM_PACKAGE_RE.test(name) || !VERSION_RE.test(version)) return 'unknown';
  const res = spawnSync(...npmCommand(['view', `${name}@${version}`, 'version', '--json']), {
    cwd: dir,
    encoding: 'utf8',
    shell: npmNeedsShell(),
    timeout: REGISTRY_TIMEOUT_MS,
  });
  if (res.error) return 'unknown';
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  if (res.status === 0) return (res.stdout ?? '').includes(`"${version}"`) ? 'published' : (res.stdout ?? '').trim() === '' ? 'missing' : 'unknown';
  return /\bE404\b/.test(output) ? 'missing' : 'unknown';
};
