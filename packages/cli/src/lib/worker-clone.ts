import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { MDK_FALLBACK_REF, MDK_REPO_URL, mdkReleaseRef } from './mdk-repo.js';
import { installDeps, type InstallResult } from './npm.js';

/**
 * The public MDK repository the catalog workers come from. They are not on npm
 * (each is a workspace of the monorepo whose device mock loads a framework
 * beside it), so `mdk onboard` clones the repo and links them from the clone.
 */
export { MDK_REPO_URL };

/**
 * Where the clones live: `~/.mdk/src`, one per user, shared by every project
 * and kept across runs. It must sit outside the project: npm treats a `file:`
 * link to a folder inside the project as part of the project's own tree and
 * resolves the worker's dependencies from the registry, where
 * `@tetherto/mdk-worker-mock` is not, instead of from the clone's node_modules.
 */
export function mdkSourceRoot(home = homedir()): string {
  return join(home, '.mdk', 'src');
}

/**
 * The clone of one release tag: `~/.mdk/src/mdk-<ref>`. Each source the workers
 * come from has its own folder that is never changed once made, because
 * projects link into it: moving a shared clone to another release would change,
 * or remove, the workers that projects onboarded earlier still run.
 */
export function mdkCloneDir(ref: string, root = mdkSourceRoot()): string {
  return join(root, `mdk-${ref.replace(/[^A-Za-z0-9._-]/g, '_')}`);
}

/**
 * What `mdkCloneDir` and `fallbackCloneDir` encoded in a clone's folder name: the ref it was made
 * from, and for a clone of `main` the commit too (`mdk-main-<sha12>`). Null for any other folder,
 * including a name `mdkCloneDir` cannot produce: the name comes from a project's `package.json`, and
 * the ref ends up in a command the user pastes into a shell.
 */
export function parseCloneDir(dir: string): { ref: string; commit?: string } | null {
  const name = basename(dir);
  const fallback = new RegExp(`^mdk-${MDK_FALLBACK_REF}-([0-9a-f]{12})$`).exec(name);
  if (fallback) return { ref: MDK_FALLBACK_REF, commit: fallback[1] };
  const release = /^mdk-([A-Za-z0-9._-]+)$/.exec(name);
  return release ? { ref: release[1]! } : null;
}

/**
 * `arg` as one argument of a command the user pastes into a shell: bare when it is safe as it is,
 * otherwise in double quotes on Windows (where a path cannot hold `"`) and in single quotes
 * elsewhere. A home folder can hold spaces, as in `/Users/Jane Doe`. A leading `~/` stays outside
 * the quotes, so the shell still expands it.
 */
export function shellArg(arg: string, platform: NodeJS.Platform = process.platform): string {
  const win = platform === 'win32';
  if ((win ? /^[\w@+=:,./\\~-]+$/ : /^[\w@+=:,./~-]+$/).test(arg)) return arg;
  if (!win && arg.startsWith('~/')) return `~/${shellArg(arg.slice(2), platform)}`;
  return win ? `"${arg}"` : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * The shell line that makes the clone at `cloneDir` again: a shallow clone of a release tag, or
 * for a clone of `main` (`commit` set) a full clone checked out at that commit, since `main` has
 * moved on since. Onboard's fallback message, the project README and `mdk doctor` all print it.
 */
export function cloneCommand(opts: { cloneDir: string; ref?: string; commit?: string; repoUrl?: string }): string {
  const { cloneDir, ref, commit, repoUrl = MDK_REPO_URL } = opts;
  const dir = shellArg(cloneDir);
  if (ref === MDK_FALLBACK_REF && commit) return `git clone ${repoUrl} ${dir} && git -C ${dir} checkout ${commit}`;
  return `git clone --depth 1${ref && ref !== MDK_FALLBACK_REF ? ` --branch ${shellArg(ref)}` : ''} ${repoUrl} ${dir}`;
}

/**
 * The shell line that installs the given Workers' dependencies in the clone as onboard does
 * (`installCloneWorkers`): `npm install -w <path>` at the clone root, which resolves their private
 * sibling packages, such as `@tetherto/mdk-worker-mock`, from the clone. An install inside one
 * Worker's folder cannot: they are not on npm.
 */
export function cloneInstallCommand(cloneDir: string, repoPaths: string[]): string {
  const workspaces = [...new Set(repoPaths)].map((path) => `-w ${shellArg(path)}`).join(' ');
  return `(cd ${shellArg(cloneDir)} && npm install --ignore-scripts ${workspaces})`;
}

/** The clone of one commit of `main`, used while the release tag is not on the mirror. */
function fallbackCloneDir(sha: string, root: string): string {
  return mdkCloneDir(`${MDK_FALLBACK_REF}-${sha.slice(0, 12)}`, root);
}

/**
 * A local MDK source tree used as it is in place of the clone: no git, no
 * network. CI sets it to test a packed CLI whose `v<version>` tag is not
 * published yet, as `MDK_DASHBOARD_TEMPLATE_DIR` does for the UI shell.
 */
export const WORKERS_SOURCE_DIR_ENV = 'MDK_WORKERS_SOURCE_DIR';

export type CloneResult =
  | {
      ok: true;
      dir: string;
      reused: boolean;
      /** Short SHA the workers come from. */
      commit?: string;
      /** The tag or branch the clone was made from. */
      ref?: string;
      /** Set when the workers do not come from this CLI's release tag, saying why. */
      warning?: string;
      /** True when `dir` came from `WORKERS_SOURCE_DIR_ENV`. */
      fromEnv?: boolean;
    }
  | { ok: false; dir: string; message: string };

function git(args: string[], cwd?: string) {
  // No credential prompt: the repo is public, and a prompt would hang onboarding.
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

/** Last stderr line of a failed git run, for a one-line reason. */
function reason(res: ReturnType<typeof git>): string {
  if (res.error) return res.error.message;
  return (res.stderr ?? '').trim().split('\n').pop() || `exit code ${res.status}`;
}

/**
 * Lowercased, SSH remotes spelled as HTTPS, without a trailing `.git` or `/`,
 * so `git@github.com:tetherto/mdk.git` and `…/MDK/` match `…/mdk`.
 */
export function sameRepo(a: string, b: string): boolean {
  const norm = (url: string) =>
    url
      .trim()
      .toLowerCase()
      .replace(/^(?:ssh:\/\/)?git@github\.com[:/]/, 'https://github.com/')
      .replace(/\/+$/, '')
      .replace(/\.git$/, '');
  return norm(a) === norm(b);
}

/**
 * Makes sure a clone of the public MDK repo at `ref` (default: this CLI's
 * release tag) exists under `root` (default `~/.mdk/src`), in a folder of its
 * own (`mdkCloneDir`), and returns it. A clone already there is used as it is,
 * without the network: a tag does not move. Otherwise `ref` is shallow-cloned;
 * when it is not on the mirror yet, `main` is, into a folder named after its
 * commit, and `warning` says so. When neither can be fetched (offline), the
 * `main` clone this release fell back to before is used as it is, if there is
 * one. Clones made earlier for other releases or
 * commits are never touched, so projects linked to them keep working.
 *
 * Safe to run from several processes at once: each clones into a temporary
 * folder of its own and claims the final folder with an atomic rename; the one
 * that loses the race uses the winner's clone and removes only its own
 * temporary folder. A directory at the final path that is not a clone of the
 * MDK repo is left alone and reported, never overwritten.
 * `WORKERS_SOURCE_DIR_ENV` replaces all of this with a local tree. Never throws.
 */
export function ensureMdkClone(ref = mdkReleaseRef(), root = mdkSourceRoot()): CloneResult {
  const override = process.env[WORKERS_SOURCE_DIR_ENV];
  if (override) {
    const local = resolve(override);
    if (!existsSync(join(local, 'package.json'))) {
      return { ok: false, dir: local, message: `${WORKERS_SOURCE_DIR_ENV} (${local}) is not an MDK source tree.` };
    }
    return { ok: true, dir: local, reused: true, commit: headCommit(local), fromEnv: true };
  }

  const dir = mdkCloneDir(ref, root);
  if (existsSync(dir)) return reuse(dir, ref);

  try {
    mkdirSync(root, { recursive: true });
  } catch (error) {
    return { ok: false, dir, message: `could not create ${root}: ${errorText(error)}` };
  }

  const pinned = cloneToTemp(root, ref);
  if (pinned.ok) return claim(pinned.tmp, dir, ref);
  if (pinned.fatal) return { ok: false, dir, message: pinned.message };

  // Most likely the tag is not on the mirror yet: clone `main` instead.
  const fallback = cloneToTemp(root, MDK_FALLBACK_REF);
  if (!fallback.ok) {
    // Offline, most likely: use the `main` clone this release fell back to last time, as it is.
    const cached = cachedFallback(ref, root);
    if (cached) return { ...cached, warning: offlineWarning(ref, cached.commit, pinned.message) };
    return { ok: false, dir, message: `git clone ${MDK_REPO_URL} failed: ${pinned.message}.` };
  }
  const sha = headCommit(fallback.tmp, false);
  if (!sha) {
    removeOwn(fallback.tmp);
    return { ok: false, dir, message: `git clone ${MDK_REPO_URL} failed: could not read the commit of ${MDK_FALLBACK_REF}.` };
  }
  const result = claim(fallback.tmp, fallbackCloneDir(sha, root), MDK_FALLBACK_REF);
  if (!result.ok) return result;
  recordFallback(ref, root, result.dir);
  return { ...result, warning: fallbackWarning(ref, result.commit, pinned.message) };
}

/**
 * The file naming the `main` clone that `ref` last fell back to, beside the
 * clones (`~/.mdk/src/mdk-<ref>.fallback`), so it can be found again offline.
 * It lives outside every clone, so recording it changes none of their files.
 */
function fallbackPointer(ref: string, root: string): string {
  return `${mdkCloneDir(ref, root)}.fallback`;
}

/** Records `dir` as the fallback of `ref`, atomically; best-effort, a failure only loses the offline reuse. */
function recordFallback(ref: string, root: string, dir: string): void {
  const pointer = fallbackPointer(ref, root);
  const tmp = `${pointer}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${basename(dir)}\n`);
    renameSync(tmp, pointer);
  } catch {
    removeOwn(tmp);
  }
}

/** The recorded fallback clone of `ref`, when it is still there and a clone of the MDK repo. */
function cachedFallback(ref: string, root: string): Extract<CloneResult, { ok: true }> | undefined {
  let name: string;
  try {
    name = readFileSync(fallbackPointer(ref, root), 'utf8').trim();
  } catch {
    return undefined;
  }
  // Only a fallback folder directly under `root`, whatever the file says.
  if (!/^mdk-main-[0-9a-f]{12}$/.test(name)) return undefined;
  const dir = join(root, name);
  if (!existsSync(dir)) return undefined;
  const result = reuse(dir, MDK_FALLBACK_REF);
  return result.ok ? result : undefined;
}

function offlineWarning(ref: string, commit: string | undefined, why: string): string {
  return (
    `${ref} could not be fetched from ${MDK_REPO_URL} (${why}), so the workers come from the ` +
    `${MDK_FALLBACK_REF} clone cached earlier${commit ? ` @ ${commit}` : ''} and may not match this CLI.`
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Uses a clone already at `dir`, as it is, after checking that it is one of the MDK repo. */
function reuse(dir: string, ref: string): CloneResult {
  // The URL as configured, not as `url.*.insteadOf` rewrites it for fetches.
  const origin = git(['config', '--get', 'remote.origin.url'], dir);
  if (origin.status !== 0 || !sameRepo(origin.stdout, MDK_REPO_URL)) {
    return { ok: false, dir, message: `${dir} exists but is not a clone of ${MDK_REPO_URL}; move it aside and re-run.` };
  }
  return { ok: true, dir, reused: true, ref, commit: headCommit(dir) };
}

type TempClone = { ok: true; tmp: string } | { ok: false; fatal: boolean; message: string };

/** Shallow-clones `ref` into a new temporary folder under `root` that only this call uses. */
function cloneToTemp(root: string, ref: string): TempClone {
  let tmp: string;
  try {
    tmp = mkdtempSync(join(root, '.mdk-clone-'));
  } catch (error) {
    return { ok: false, fatal: true, message: `could not create a folder in ${root}: ${errorText(error)}` };
  }
  const res = git(['clone', '-q', '--depth', '1', '--branch', ref, MDK_REPO_URL, tmp]);
  if (res.status === 0 && !res.error) return { ok: true, tmp };
  removeOwn(tmp);
  if (res.error) {
    const missing = (res.error as NodeJS.ErrnoException).code === 'ENOENT';
    return { ok: false, fatal: true, message: missing ? 'git was not found on PATH.' : `git clone failed to start: ${res.error.message}` };
  }
  return { ok: false, fatal: false, message: reason(res) };
}

/**
 * Moves a finished temporary clone to `dir`. The rename is atomic and fails when
 * another process got there first; its clone is then used and ours removed.
 */
function claim(tmp: string, dir: string, ref: string): CloneResult {
  try {
    renameSync(tmp, dir);
    return { ok: true, dir, reused: false, ref, commit: headCommit(dir) };
  } catch (error) {
    removeOwn(tmp);
    if (existsSync(dir)) return reuse(dir, ref);
    return { ok: false, dir, message: `could not move the clone into ${dir}: ${errorText(error)}` };
  }
}

/** Removes a temporary folder this process created; never anything else. */
function removeOwn(tmp: string): void {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    // A leftover `.mdk-clone-*` folder is harmless.
  }
}

function fallbackWarning(ref: string, commit: string | undefined, why: string): string {
  return (
    `${ref} could not be fetched from ${MDK_REPO_URL} (${why}), so the workers come from ` +
    `${MDK_FALLBACK_REF}${commit ? ` @ ${commit}` : ''} and may not match this CLI.`
  );
}

function headCommit(dir: string, short = true): string | undefined {
  const res = git(['rev-parse', ...(short ? ['--short'] : []), 'HEAD'], dir);
  return res.status === 0 ? res.stdout.trim() || undefined : undefined;
}

/**
 * Installs the dependencies of just the given worker workspaces in the clone
 * (`npm install -w <path>...` at its root), so their sibling framework packages
 * (`@tetherto/mdk-worker`, `@tetherto/mdk-worker-mock`) resolve from the clone
 * without installing the whole monorepo. Workers another project installed
 * there earlier keep their dependencies. No install scripts run, as for `mdk add`.
 */
export function installCloneWorkers(cloneDir: string, repoPaths: string[]): InstallResult {
  const workspaces = [...new Set(repoPaths)].flatMap((path) => ['-w', path]);
  return installDeps(cloneDir, true, ['--ignore-scripts', '--no-audit', '--no-fund', ...workspaces]);
}
