import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { validateApp } from './app-package.js';
import { addAppToStackFile } from './app-scaffold.js';
import { installDeps, installPackages } from './npm.js';
import { parseSource } from './package-source.js';
import { ensureProjectManifest, readStackName } from './project.js';
import { ensureAppCredential } from './credentials.js';
import { acquireEditLock } from './run-lock.js';
import {
  conflictMessage,
  highRiskGrants,
  highRiskMessage,
  planAppGrant,
  planChangedMessage,
  samePlan,
  writeAppGrant,
  type GrantPlan,
  type GrantSummary,
  type RbacRule,
} from './rbac.js';
import { resolveProjectPackageDir, splitPackageSubpath } from './runtime.js';
import { isLocalPackagePath, shortName, toAppName } from './spec.js';
import type { StackFileUpdate } from './scaffold.js';
import { addWorkerToStackFile } from './worker-scaffold.js';
import { catalogWorkerForSource } from './catalog.js';
import { hasExampleConfig, readExampleConfig, type ExampleConfig } from './worker-example-config.js';
import { SMOKE_CONFIG_FILE } from './worker-smoke.js';
import { DEFAULT_TELEMETRY_POLL_INTERVAL_MS } from './worker-telemetry.js';
import { validateWorker } from './worker-package.js';

export type PackageKind = 'app' | 'worker';

export interface AddPackageOptions {
  kind: PackageKind;
  /** npm spec or GitHub repo, see `parseSource`. */
  source: string;
  /** Project directory holding `mdk.yaml`. */
  dir: string;
  /** Instance name in `mdk.yaml` (default: derived from the package name). */
  name?: string;
  /** Run `npm install` (default: true). A GitHub source needs it to learn the package name. */
  install?: boolean;
  /**
   * A worker: read `devices[].opts` from the package's own example config.
   * That runs one file from the package. Unset, it runs for a package on disk
   * (`path`) and for a first-party catalog worker, never for any other npm or
   * GitHub package; `true` asks for it, `false` refuses it.
   */
  seedDeviceOpts?: boolean;
  /**
   * A worker: declare a package already on disk at this path instead of
   * installing one. npm is not involved and `mdk.yaml` references it by path.
   */
  path?: string;
  /**
   * An app: grant exactly what it requests, including high-risk access (see
   * `highRiskGrants`), and replace a role whose request changed.
   */
  acceptPermissions?: boolean;
  /** An app whose requested Kernel access changed: keep its role in spec.rbac as it is. */
  keepPermissions?: boolean;
  /** An app: called before a role is written into spec.rbac (new or replaced), to show what it grants. */
  showPermissions?: (review: PermissionReview) => void;
  /**
   * An app requesting high-risk access without `acceptPermissions`: asked
   * whether to grant it anyway (an interactive confirm). Absent, or false, and
   * the add is refused.
   */
  confirmPermissions?: (review: PermissionReview) => boolean | Promise<boolean>;
}

/** What `mdk add app` is about to grant an app, for the operator to review. */
export interface PermissionReview {
  appName: string;
  reference: string;
  role: string;
  serviceAccount: string;
  rules: RbacRule[];
  /** The high-risk grants among `rules` (see `highRiskGrants`); `[]` when none. */
  highRisk: string[];
}

export interface AddPackageResult {
  ok: boolean;
  message?: string;
  /** Validation errors that stopped the add (package.json is restored). */
  errors?: string[];
  packageName?: string;
  /** npm ran, so package.json lists the dependency. */
  installed?: boolean;
  /** A GitHub source: the commit the lockfile resolved, now recorded in package.json too. */
  commit?: string;
  /** What `mdk.yaml` references: the package name, plus the subpath if any. */
  reference?: string;
  instanceName?: string;
  stackFile?: StackFileUpdate;
  /** A worker without a bundled mock needs its `devices[].opts` filled in. */
  needsDeviceOpts?: boolean;
  /** Declared from disk with `--path`: npm was not involved at all. */
  declaredByPath?: boolean;
  /** A worker whose contract sets no sweep interval: the one written into its `mdk.yaml` config. */
  seededPollIntervalMs?: number;
  /**
   * A worker: the `devices[].opts` keys its own example config contributed
   * (`blanked` when their values were emptied), or why it could not be read.
   * Absent for a package that ships no example config at all.
   */
  exampleDeviceOpts?: { keys: string[]; blanked: boolean } | { error: string };
  /** A worker from npm or GitHub that ships an example config which was not run, since nobody asked (`--seed-opts`). */
  seedSkipped?: boolean;
  /** An app: what install did to its role in spec.rbac (see GrantAction), and its service account. */
  grant?: GrantSummary;
  /** An app: its service-account credential in this instance (`.mdk/credentials`), never in the package. */
  credential?: { file: string; created: boolean } | { error: string };
  /** Resolved directory of the installed package (used for post-add steps like model download). */
  packageDir?: string;
}

const fail = (message: string, extra: Partial<AddPackageResult> = {}): AddPackageResult => ({
  ok: false,
  message,
  ...extra,
});

export function readDependencies(dir: string): Record<string, string> {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    return pkg.dependencies ?? {};
  } catch {
    return {};
  }
}

/** The dependency npm just added: new, or changed, or (for a re-add) pointing at the spec we asked for. */
function installedName(before: Record<string, string>, after: Record<string, string>, spec: string): string | undefined {
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
  if (changed.length === 1) return changed[0];
  return Object.keys(after).find((k) => after[k] === spec || after[k]?.includes(spec.replace(/^github:/, '')));
}

/**
 * A third-party package's install scripts would run before it is validated, and
 * a range would let the next install pick a version nobody checked.
 */
export const ADD_INSTALL_ARGS = ['--ignore-scripts', '--save-exact'];

const MANIFESTS = ['package.json', 'package-lock.json'];

/** A git dependency's resolved URL ends in its full commit SHA. */
const RESOLVED_SHA = /#([0-9a-f]{40})$/;

/** Re-serializes `value` the way `original` was laid out: its indent (spaces or tab) and trailing newline. */
function asWritten(original: string, value: unknown): string {
  const indent = /^([ \t]+)"/m.exec(original)?.[1] ?? 2;
  return `${JSON.stringify(value, null, indent)}${original.endsWith('\n') ? '\n' : ''}`;
}

/**
 * npm records a git dependency as the bare spec (`github:owner/repo`, or with the
 * branch or tag given), so package.json would follow whatever that ref points at
 * next; only the lockfile pins the commit. Writes that commit into the spec, in
 * package.json and in the lockfile's root entry, so the two stay in sync for
 * `npm ci`, keeping each file's own indent. Returns the commit, or undefined when
 * the lockfile has none to copy. If either write fails, both files are put back
 * as npm left them (bare spec, still consistent), and undefined is returned.
 */
export function pinGitCommit(dir: string, name: string): string | undefined {
  const pkgFile = join(dir, 'package.json');
  const lockFile = join(dir, 'package-lock.json');
  let pkgText: string;
  let lockText: string;
  let pkg: { dependencies?: Record<string, string> };
  let lock: { packages?: Record<string, { resolved?: string; dependencies?: Record<string, string> }> };
  try {
    pkgText = readFileSync(pkgFile, 'utf8');
    lockText = readFileSync(lockFile, 'utf8');
    pkg = JSON.parse(pkgText) as typeof pkg;
    lock = JSON.parse(lockText) as typeof lock;
  } catch {
    return undefined;
  }

  const sha = RESOLVED_SHA.exec(lock.packages?.[`node_modules/${name}`]?.resolved ?? '')?.[1];
  const spec = pkg.dependencies?.[name];
  if (!sha || !spec?.startsWith('github:')) return undefined;

  const pinned = `${spec.split('#')[0]}#${sha}`;
  if (pinned === spec) return sha;
  pkg.dependencies![name] = pinned;
  const root = lock.packages?.[''];
  if (root?.dependencies?.[name] !== undefined) root.dependencies[name] = pinned;

  try {
    writeFileSync(pkgFile, asWritten(pkgText, pkg), 'utf8');
    writeFileSync(lockFile, asWritten(lockText, lock), 'utf8');
    return sha;
  } catch {
    // Half-written, package.json and the lockfile would disagree and `npm ci` stop.
    for (const [file, text] of [[pkgFile, pkgText], [lockFile, lockText]] as const) {
      try {
        writeFileSync(file, text, 'utf8');
      } catch {
        // Nothing more to do: the add itself stands either way.
      }
    }
    return undefined;
  }
}

type Snapshot = Array<[string, string | null]>;

function snapshot(dir: string): Snapshot {
  return MANIFESTS.map((name) => {
    const file = join(dir, name);
    return [file, existsSync(file) ? readFileSync(file, 'utf8') : null];
  });
}

/**
 * Puts package.json and the lockfile back as they were and resyncs node_modules,
 * so a refused package neither stays installed nor replaces the version an app
 * already listed in mdk.yaml runs.
 */
function restore(dir: string, saved: Snapshot): void {
  for (const [file, content] of saved) {
    if (content === null) rmSync(file, { force: true });
    else writeFileSync(file, content, 'utf8');
  }
  installDeps(dir, true, ['--ignore-scripts']);
}

/**
 * Undoes only this command's own change to package.json: puts `name`'s entry
 * back as it was in `previous` (or drops it), then resyncs the lockfile and
 * node_modules. Used once the edit lock was let go for a prompt: another
 * command may have added its own dependency since, which writing back the whole
 * snapshot would remove.
 */
function undoOwnInstall(dir: string, name: string, previous: string | undefined): void {
  const file = join(dir, 'package.json');
  const text = readFileSync(file, 'utf8');
  const pkg = JSON.parse(text) as { dependencies?: Record<string, string> };
  pkg.dependencies ??= {};
  if (previous === undefined) {
    // This command added the entry, so nothing listed the package when it
    // started. An app listing it now was written while the prompt was open,
    // by an add that has already finished: dropping the dependency would
    // leave that app in mdk.yaml with its package uninstalled. Leave it to
    // the add that claimed it.
    if (appsUsingPackage(dir, name).length === 0) delete pkg.dependencies[name];
  } else pkg.dependencies[name] = previous;
  writeFileSync(file, asWritten(text, pkg), 'utf8');
  installDeps(dir, true, ['--ignore-scripts']);
}

/**
 * The `spec.apps` entries that run `name`. An app records the reference it was
 * added with, which is the package name or a subpath of it (see `reference`),
 * so both shapes count.
 */
function appsUsingPackage(dir: string, name: string): string[] {
  try {
    const doc = parseYaml(readFileSync(resolve(dir, 'mdk.yaml'), 'utf8')) as {
      spec?: {
        apps?: Array<{ name?: string; package?: string }>;
        workers?: Array<{ name?: string; package?: string }>;
      };
    };
    // A reference is the package name or a subpath of it, and a local path is
    // nobody's npm dependency: the same reading removeApp uses to decide
    // whether a package is still spoken for.
    const owns = (reference: unknown): boolean =>
      typeof reference === 'string' &&
      reference !== '' &&
      !isLocalPackagePath(reference) &&
      splitPackageSubpath(reference).pkg === name;
    return [
      ...(doc.spec?.apps ?? []).map((a) => ['app', a] as const),
      ...(doc.spec?.workers ?? []).map((w) => ['worker', w] as const),
    ]
      .filter(([, e]) => owns(e.package))
      .map(([kind, e]) => `${kind} ${e.name ?? name}`);
  } catch {
    return [];
  }
}

/** The name `spec.apps` already runs `reference` under, if it lists it. */
function listedAppName(dir: string, reference: string): string | undefined {
  try {
    const doc = parseYaml(readFileSync(resolve(dir, 'mdk.yaml'), 'utf8')) as {
      spec?: { apps?: Array<{ name?: string; package?: string }> };
    };
    return doc.spec?.apps?.find((a) => a.package === reference)?.name;
  } catch {
    return undefined;
  }
}

/**
 * `mdk add worker --path <dir>`: declares a Worker package that is already on
 * disk, with the same validation, the same example-config seeding and the same
 * `mdk.yaml` entry as an installed one — the step the guide used to ask
 * operators to write by hand.
 *
 * npm is not involved: the package stays where it is and `mdk.yaml` references
 * it by path, so there is no dependency to record and nothing to restore.
 */
function addWorkerFromPath(opts: AddPackageOptions, raw: string): AddPackageResult {
  const packageDir = resolve(opts.dir, raw);
  if (!existsSync(join(packageDir, 'package.json'))) {
    return fail(`No package.json in ${packageDir}. --path takes the Worker package's own directory.`);
  }

  let packageName: string;
  try {
    packageName = (JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { name?: string }).name ?? '';
  } catch (error) {
    return fail(`Could not read ${join(packageDir, 'package.json')}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!packageName) return fail(`${join(packageDir, 'package.json')} has no "name".`);

  // `mdk run` resolves a relative reference against the project directory, so
  // store it that way: an absolute path would not survive moving the project.
  const rel = relative(resolve(opts.dir), packageDir).split(sep).join('/');
  const reference = rel && !rel.startsWith('..') ? `./${rel}` : rel || '.';

  const { errors, telemetryPollIntervalMs } = validateWorker(packageDir);
  if (errors.length) {
    return fail(`${reference} is not a valid worker; mdk.yaml was not changed.`, { errors, packageName, reference });
  }

  const instanceName = toAppName(opts.name?.trim() || shortName(packageName));
  const mock = detectMockModule(packageDir);
  const seededPollIntervalMs = telemetryPollIntervalMs === undefined ? DEFAULT_TELEMETRY_POLL_INTERVAL_MS : undefined;
  const example =
    opts.seedDeviceOpts !== false && hasExampleConfig(packageDir) ? readExampleConfig(packageDir) : undefined;
  const { update, deviceOptKeys, deviceOptsBlanked } = addWorkerToStackFile(opts.dir, instanceName, reference, {
    mock,
    telemetryPollIntervalMs: seededPollIntervalMs,
    exampleConfig: example?.ok ? example.config : undefined,
  });
  if (update === 'name-taken') {
    return fail(
      `spec.workers already has a worker named "${instanceName}" with another package; mdk.yaml was not changed. ` +
        'Pick another name with --name.',
      { packageName, reference, instanceName, stackFile: update },
    );
  }
  return {
    ok: true,
    packageName,
    reference,
    instanceName,
    stackFile: update,
    needsDeviceOpts: !mock,
    installed: false,
    declaredByPath: true,
    ...(update === 'added' && seededPollIntervalMs !== undefined ? { seededPollIntervalMs } : {}),
    ...(update === 'added' ? exampleDeviceOptsReport(deviceOptKeys, deviceOptsBlanked, example) : {}),
  };
}

/**
 * `mdk add app|worker <source>`: installs the package from npm or GitHub, checks it is a
 * valid app or worker, and registers it in `mdk.yaml`. `package.json` is updated by npm
 * itself, and restored if the package is refused. `mdk.yaml` is only touched once the
 * package validates.
 */
export async function addPackage(opts: AddPackageOptions): Promise<AddPackageResult> {
  const stackName = readStackName(opts.dir);
  if (!stackName) {
    return fail(`No mdk.yaml in ${opts.dir}. Run \`mdk onboard\` first, or pass --dir <project>.`);
  }

  // The edit lock is taken before package.json is snapshotted and mdk.yaml read,
  // and held to the end except while an operator answers the permission prompt:
  // both files are written back whole, so a concurrent `mdk add` or `mdk remove
  // app` would otherwise be lost (or, for a rollback, a later install removed).
  const lock: { held: { release(): void } | null } = { held: null };
  try {
    lock.held = acquireEditLock(opts.dir);
  } catch (error) {
    return fail(`${(error instanceof Error ? error.message : String(error)).split('\n')[0]} Nothing was changed.`);
  }
  try {
    return await addPackageLocked(opts, stackName, lock);
  } finally {
    lock.held?.release();
  }
}

async function addPackageLocked(
  opts: AddPackageOptions,
  stackName: string,
  lock: { held: { release(): void } | null },
): Promise<AddPackageResult> {
  if (opts.path !== undefined) return addWorkerFromPath(opts, opts.path);

  let source;
  try {
    source = parseSource(opts.source, opts.kind);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }

  const install = opts.install !== false;
  if (!install && source.kind === 'github') {
    return fail('A GitHub source has to be installed to learn its package name; drop --no-install.');
  }

  try {
    ensureProjectManifest(opts.dir, stackName);
  } catch (error) {
    return fail(`Could not prepare package.json: ${error instanceof Error ? error.message : String(error)}`);
  }

  const before = readDependencies(opts.dir);
  const saved = install ? snapshot(opts.dir) : null;
  // How a refusal undoes the install: the whole snapshot while the edit lock has
  // been held since it was taken; only this package's entry once it was let go.
  let undo = (): void => {
    if (saved) restore(opts.dir, saved);
  };
  const refuse = (message: string, extra: Partial<AddPackageResult> = {}): AddPackageResult => {
    undo();
    return fail(saved ? `${message} package.json was restored.` : message, extra);
  };

  const result = installPackages(opts.dir, [source.installSpec], install, ADD_INSTALL_ARGS);
  if (!result.ok) return refuse(result.message ?? 'npm install failed.');

  const packageName = source.packageName ?? installedName(before, readDependencies(opts.dir), source.installSpec);
  if (!packageName) {
    return refuse(`Installed ${source.installSpec} but could not tell which package it added.`);
  }
  const reference = source.subpath ? `${packageName}/${source.subpath}` : packageName;

  let packageDir: string;
  try {
    packageDir = resolveProjectPackageDir(opts.dir, reference);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error), { packageName });
  }

  const app = opts.kind === 'app' ? validateApp(packageDir) : undefined;
  const worker = app ? undefined : validateWorker(packageDir);
  const errors = app ? app.errors : worker!.errors;
  if (errors.length) {
    return refuse(`${reference} is not a valid ${opts.kind}; mdk.yaml was not changed.`, {
      errors,
      packageName,
      reference,
    });
  }

  const commit = install && source.kind === 'github' ? pinGitCommit(opts.dir, packageName) : undefined;

  const instanceName = toAppName(opts.name?.trim() || shortName(source.subpath ?? packageName));
  if (app) {
    // A re-add without --name updates the app already running this package;
    // another --name is a second app.
    const listed = opts.name ? undefined : listedAppName(opts.dir, reference);
    const appName = listed ?? instanceName;

    // Decided before mdk.yaml is touched, so a refused grant changes nothing.
    if (opts.acceptPermissions && opts.keepPermissions) {
      return refuse('Pass --accept-permissions or --keep-permissions, not both.', { packageName, reference, instanceName: appName });
    }
    const permissions = app.manifest.permissions ?? [];
    let plan;
    try {
      plan = planAppGrant(opts.dir, appName, permissions, { accept: opts.acceptPermissions, keep: opts.keepPermissions });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      return refuse(`${text.split('\n')[0]} mdk.yaml was not changed.`, {
        errors: (error as { errors?: string[] }).errors ?? [],
        packageName,
        reference,
        instanceName: appName,
      });
    }
    if (plan.action === 'conflict') {
      return refuse(conflictMessage(plan, reference), { packageName, reference, instanceName: appName });
    }

    // A role about to be written is shown first; high-risk access in it is
    // granted only when accepted (--accept-permissions or an interactive confirm).
    if ((plan.action === 'add' || plan.action === 'replace') && plan.requested) {
      const review: PermissionReview = {
        appName,
        reference,
        role: plan.roleName,
        serviceAccount: plan.serviceAccount,
        rules: plan.requested.rules,
        highRisk: highRiskGrants(plan.requested.rules),
      };
      opts.showPermissions?.(review);
      if (review.highRisk.length && !opts.acceptPermissions) {
        let confirmed = false;
        if (opts.confirmPermissions) {
          // Not held while the operator reads: other commands may edit meanwhile.
          // What follows is checked against that (the plan again), and a refusal
          // from here on undoes only this package's own entry.
          if (saved) undo = () => undoOwnInstall(opts.dir, packageName, before[packageName]);
          lock.held?.release();
          lock.held = null;
          let answer: unknown;
          let failed: { error: unknown } | undefined;
          try {
            answer = await opts.confirmPermissions(review);
          } catch (error) {
            failed = { error };
          }
          try {
            lock.held = acquireEditLock(opts.dir);
          } catch (error) {
            // Without the lock nothing can be undone safely: say what is left.
            const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
            return fail(
              `${reason} mdk.yaml was not changed, but ${packageName} stays in package.json; ` +
                `re-run \`mdk add app ${opts.source}\`, or \`npm uninstall ${packageName}\` to drop it.`,
              { packageName, reference, instanceName: appName },
            );
          }
          // A prompt that failed (its terminal closed, say) is no answer: undo the
          // install as a no would, and say why.
          if (failed) {
            const reason = failed.error instanceof Error ? failed.error.message : String(failed.error);
            return refuse(`The permission prompt failed (${reason.split('\n')[0]}); nothing was granted and mdk.yaml was not changed.`, {
              packageName,
              reference,
              instanceName: appName,
            });
          }
          confirmed = answer === true;
        }
        if (!confirmed) {
          return refuse(highRiskMessage(plan, reference, review.highRisk, !!opts.confirmPermissions), {
            packageName,
            reference,
            instanceName: appName,
          });
        }
      }
    }

    // The review above may have waited on the operator; mdk.yaml may have been
    // edited meanwhile (a narrower role written in another terminal). Plan again
    // and refuse rather than write the earlier plan over that edit.
    let now: GrantPlan | undefined;
    let replanError: string | undefined;
    try {
      now = planAppGrant(opts.dir, appName, permissions, { accept: opts.acceptPermissions, keep: opts.keepPermissions });
    } catch (error) {
      replanError = error instanceof Error ? error.message : String(error);
    }
    if (!now || !samePlan(plan, now)) {
      return refuse(planChangedMessage([plan.roleName], `mdk add app ${opts.source}`, replanError ? [replanError] : []), {
        packageName,
        reference,
        instanceName: appName,
      });
    }

    const stackFile = addAppToStackFile(opts.dir, reference, appName);
    if (stackFile === 'name-taken') {
      return refuse(
        `spec.apps already has an app named "${instanceName}" with another package; mdk.yaml was not changed. ` +
          'Pick another name with --name.',
        { packageName, reference, instanceName, stackFile },
      );
    }
    const written = stackFile === 'added' || stackFile === 'exists' ? writeAppGrant(opts.dir, plan) : false;
    let credential: AddPackageResult['credential'];
    try {
      const c = ensureAppCredential(opts.dir, appName);
      credential = { file: c.file, created: c.created };
    } catch (error) {
      // `mdk run` creates it at boot; the add itself stands.
      credential = { error: error instanceof Error ? error.message : String(error) };
    }
    return {
      ok: true,
      packageName,
      reference,
      instanceName: appName,
      stackFile,
      installed: install,
      commit,
      grant: { action: plan.action, role: plan.roleName, serviceAccount: plan.serviceAccount, written },
      credential,
      packageDir,
    };
  }

  const mock = detectMockModule(packageDir);
  // A contract that declares its own interval keeps it: the vendor picked what the
  // device tolerates, and the in-repo Workers alone span 30 s to 5 min. Only a
  // contract with none gets a seed, so the Worker polls and the series exists.
  const seededPollIntervalMs =
    worker!.telemetryPollIntervalMs === undefined ? DEFAULT_TELEMETRY_POLL_INTERVAL_MS : undefined;
  // The package's own example config is the only machine-readable statement of
  // what its plugin reads per device — no contract carries a config schema. It
  // costs a child process, so skip it when the operator asked us not to run the
  // package's code, and when there is nothing to read.
  // Installed from npm or GitHub, the package is third-party code until shown
  // otherwise: its smoke.config.js runs only when asked (--seed-opts) or when
  // its source is a first-party catalog worker's. Judged by the source given,
  // not `packageName`: a GitHub repo chooses that name itself.
  const seedInstalled = opts.seedDeviceOpts === true || (opts.seedDeviceOpts === undefined && !!catalogWorkerForSource(source));
  const example = seedInstalled && hasExampleConfig(packageDir) ? readExampleConfig(packageDir) : undefined;
  const seedSkipped = !seedInstalled && opts.seedDeviceOpts === undefined && hasExampleConfig(packageDir);
  const { update, deviceOptKeys, deviceOptsBlanked } = addWorkerToStackFile(opts.dir, instanceName, reference, {
    mock,
    telemetryPollIntervalMs: seededPollIntervalMs,
    exampleConfig: example?.ok ? example.config : undefined,
  });
  if (update === 'name-taken') {
    return refuse(
      `spec.workers already has a worker named "${instanceName}" with another package; mdk.yaml was not changed. ` +
        'Pick another name with --name.',
      { packageName, reference, instanceName, stackFile: update },
    );
  }
  return {
    ok: true,
    packageName,
    reference,
    instanceName,
    stackFile: update,
    needsDeviceOpts: !mock,
    installed: install,
    commit,
    ...(update === 'added' && seededPollIntervalMs !== undefined ? { seededPollIntervalMs } : {}),
    ...(update === 'added' ? exampleDeviceOptsReport(deviceOptKeys, deviceOptsBlanked, example) : {}),
    ...(update === 'added' && seedSkipped ? { seedSkipped } : {}),
  };
}

/**
 * What to tell the operator about the example config: the keys it contributed,
 * or — only when the package shipped one and it could not be read — why not. A
 * package without one says nothing, since most third-party packages do not ship
 * one and a note on every add would be noise.
 */
function exampleDeviceOptsReport(
  keys: string[] | undefined,
  blanked: boolean | undefined,
  example: ExampleConfig | undefined,
): Pick<AddPackageResult, 'exampleDeviceOpts'> {
  if (keys?.length) return { exampleDeviceOpts: { keys, blanked: !!blanked } };
  if (example && !example.ok && example.error !== `no ${SMOKE_CONFIG_FILE}`) {
    return { exampleDeviceOpts: { error: example.error } };
  }
  return {};
}

/**
 * What `config.mock` should say for a worker package: `true` for the
 * conventional `mock/server.js`, the module's path when the package ships its
 * simulator under one other `*server*.js` name (`mock/cgi-server.js`), and
 * `false` when there is nothing `mdk run` could start.
 */
export function detectMockModule(packageDir: string): boolean | string {
  const dir = join(packageDir, 'mock');
  if (existsSync(join(dir, 'server.js'))) return true;
  if (!existsSync(dir)) return false;
  const servers = readdirSync(dir).filter((f) => /server[\w.-]*\.js$/.test(f));
  return servers.length === 1 ? `mock/${servers[0]!}` : false;
}
