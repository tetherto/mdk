import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { stackStateDir } from './spec.js';

/**
 * One running copy per component and project. Two copies of a worker or app share
 * its identity keys and store, so the second one takes over the first one's DHT
 * key and the first goes unreachable once either stops; two Kernels fight over
 * the store lock. A `.mdk/run/<component>.pid` file names the process that owns
 * the component; a stale file (its process gone) is taken over.
 *
 * A run lock records the holder's start time with its pid (`<pid>\nstart <token>`),
 * so a pid the OS has since given to an unrelated process is recognised as stale
 * rather than signalled by `mdk stop`. A lock written before that (the pid alone)
 * is trusted only when the live process runs the MDK CLI's entry point (not just
 * an argument naming `mdk`) and its working directory and `--dir`/`-d` show it
 * runs for this project; when that cannot be shown the lock is `unverified`.
 */

// --- process identity ---------------------------------------------------------

const IDENTITY_TIMEOUT_MS = 5_000;

/**
 * Runs `command` and returns its trimmed stdout. `anyStatus` keeps the output of
 * a command that exits non-zero, as `ps -p a,b` and `Get-Process -Id a,b` do when
 * one of several pids is gone but still print the others.
 */
function run(command: string, args: string[], anyStatus = false, timeoutMs = IDENTITY_TIMEOUT_MS): string | undefined {
  try {
    const res = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      // `ps -o lstart` is locale-formatted: one locale for the writer and the reader.
      env: { ...process.env, LC_ALL: 'C' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const out = res.status === 0 || (anyStatus && typeof res.stdout === 'string') ? res.stdout.trim() : '';
    return out || undefined;
  } catch {
    return undefined;
  }
}

const validPid = (pid: number): boolean => Number.isInteger(pid) && pid > 0;

/**
 * When each of `pids` started, as an opaque token that differs between two
 * processes that had the same pid; a pid is missing from the map when its start
 * cannot be read (no such process, or no way to ask on this platform). One
 * spawn at most for any number of pids. Linux: the start time in clock ticks
 * from /proc; macOS and other Unixes: `ps -o lstart`; Windows: PowerShell's
 * StartTime (UTC, round-trip format).
 */
export function processStarts(pids: readonly number[], timeoutMs = IDENTITY_TIMEOUT_MS): Map<number, string> {
  const starts = new Map<number, string>();
  // Dead pids are dropped first: they have no start time, and one out of range makes macOS `ps` print nothing at all.
  let rest = [...new Set(pids.filter(isAlive))];
  if (rest.length === 0) return starts;
  if (process.platform === 'linux') {
    rest = rest.filter((pid) => {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        // Field 22 (starttime); fields after the `(comm)`, which may hold spaces, start at field 3.
        const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
        if (ticks && /^\d+$/.test(ticks)) {
          starts.set(pid, `linux:${ticks}`);
          return false;
        }
      } catch {
        /* no /proc entry: ask ps */
      }
      return true;
    });
    if (rest.length === 0) return starts;
  }
  if (process.platform === 'win32') {
    // The token is `win:` + exactly what a single `(Get-Process -Id <pid>).StartTime
    // .ToUniversalTime().ToString('o')` prints, so locks written that way still compare.
    const out = run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-Process -Id ${rest.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { ` +
          `try { "$($_.Id) $($_.StartTime.ToUniversalTime().ToString('o'))" } catch {} }`,
      ],
      true,
      timeoutMs,
    );
    for (const [pid, start] of parseStartLines(out, rest)) starts.set(pid, `win:${start}`);
    return starts;
  }
  const out = run('ps', ['-o', 'pid=,lstart=', '-p', rest.join(',')], true, timeoutMs);
  for (const [pid, start] of parseStartLines(out, rest)) starts.set(pid, `ps:${start.replace(/\s+/g, ' ')}`);
  return starts;
}

/** `<pid> <start>` lines, for the pids asked about only. */
function parseStartLines(out: string | undefined, asked: readonly number[]): Map<number, string> {
  const found = new Map<number, string>();
  for (const line of (out ?? '').split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\S.*?)\s*$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    if (asked.includes(pid)) found.set(pid, match[2]!);
  }
  return found;
}

/** When `pid` started (see {@link processStarts}); undefined when it cannot be read. */
export function processStart(pid: number, timeoutMs = IDENTITY_TIMEOUT_MS): string | undefined {
  return processStarts([pid], timeoutMs).get(pid);
}

/**
 * The arguments `pid` was started with, where they can be read (not on Windows).
 * `exact` when the argument boundaries are known (Linux /proc/<pid>/cmdline,
 * NUL-separated); otherwise (`ps`) the command line is split on single spaces,
 * which splits an argument that holds one, so callers must treat it as a guess.
 */
export interface ProcessArgv {
  argv: string[];
  exact: boolean;
}

export function processArgv(pid: number): ProcessArgv | undefined {
  if (!validPid(pid) || process.platform === 'win32') return undefined;
  if (process.platform === 'linux') {
    try {
      const raw = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      const argv = raw.endsWith('\0') ? raw.slice(0, -1).split('\0') : raw.split('\0');
      if (argv.length > 0 && argv[0] !== '') return { argv, exact: true };
    } catch {
      /* fall through to ps */
    }
  }
  // `ps` prints the arguments joined by single spaces (unlimited width when not on a terminal; `-ww` to be sure).
  const out = run('ps', ['-ww', '-o', 'command=', '-p', String(pid)]);
  return out ? { argv: out.split(' '), exact: false } : undefined;
}

const MDK_BIN = /^mdk(\.c?js|\.cmd)?$/i;
const NODE_BIN = /^node(js)?(\d+)?(\.exe)?$/i;
/** Node options whose value is the next argument. */
const NODE_VALUE_OPTIONS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--title', '--inspect-port', '--env-file', '--input-type']);
/** Node options after which no script file follows. */
const NODE_NO_SCRIPT = new Set(['-e', '--eval', '-p', '--print', '-i', '--interactive', '-c', '--check', '-', '--test', '--run']);

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/** A path that is the MDK CLI's entry: its `mdk` bin, or a script inside an @tetherto/mdk-cli package. */
function isMdkEntry(path: string): boolean {
  return MDK_BIN.test(baseName(path)) || (/[/\\]@tetherto[/\\]mdk-cli[/\\]/.test(path) && /\.[cm]?js$/.test(path));
}

/**
 * The arguments after the MDK CLI's entry point when `argv` runs the CLI, else
 * undefined: argv[0] is the `mdk` bin, or argv[0] is node and the script it runs
 * (the first argument that is not a node option) is. Arguments elsewhere on the
 * line (`node helper.js /work/mdk`) do not count. When the boundaries are a guess
 * (`ps`), the entry must also exist as a file, so a split argument cannot pose as it.
 */
export function mdkCliArgs({ argv, exact }: ProcessArgv, cwd?: string): string[] | undefined {
  const exists = (path: string): boolean => exact || (cwd !== undefined && existsSync(resolve(cwd, path)));
  const [first = '', ...rest] = argv;
  if (isMdkEntry(first)) return exists(first) || !/[/\\]/.test(first) ? rest : undefined;
  if (!NODE_BIN.test(baseName(first))) return undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === '') return undefined;
    if (NODE_NO_SCRIPT.has(arg) || arg.startsWith('--eval=') || arg.startsWith('--print=')) return undefined;
    if (arg === '--') {
      const script = rest[i + 1];
      return script !== undefined && isMdkEntry(script) && exists(script) ? rest.slice(i + 2) : undefined;
    }
    if (arg.startsWith('-')) {
      if (NODE_VALUE_OPTIONS.has(arg)) i++;
      continue;
    }
    return isMdkEntry(arg) && exists(arg) ? rest.slice(i + 1) : undefined;
  }
  return undefined;
}

/** Short options of `mdk run` (and the global ones) that take a value, and those that do not. */
const SHORT_WITH_VALUE = new Set(['d', 'f', 'o']);
const SHORT_FLAGS = new Set(['v', 'h']);

/**
 * The project directory an `mdk` command line names, parsed as commander does:
 * `--dir <p>`, `--dir=<p>`, `-d <p>`, `-d<p>` (so `-d=<p>` names `=<p>`), within
 * a cluster such as `-vd <p>`; the last one wins, and none after `--`.
 * `null` when it names none, `undefined` when it cannot be read reliably (an
 * option this parser does not know, or, with guessed boundaries (`ps`), a value
 * that does not name `project` and no other directory however its words are joined).
 */
export function dirFromArgs(args: readonly string[], exact: boolean, cwd: string, project: string): string | null | undefined {
  let dir: string | null = null;
  /** Where the last dir value starts: its argument, and the option text before it there (`--dir=`, `-d`). */
  let valueAt = -1;
  let prefix = 0;
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') break;
    if (arg === '' || !arg.startsWith('-') || arg === '-') continue;
    if (arg.startsWith('--')) {
      if (arg === '--dir') {
        if (i + 1 >= args.length) return undefined;
        dir = args[++i]!;
        [valueAt, prefix] = [i, 0];
      } else if (arg.startsWith('--dir=')) {
        dir = arg.slice('--dir='.length);
        [valueAt, prefix] = [i, '--dir='.length];
      }
      continue;
    }
    // A cluster of short options: `-v`, `-d <p>`, `-d<p>`, `-vd <p>`.
    for (let c = 1; c < arg.length; c++) {
      const flag = arg[c]!;
      if (SHORT_FLAGS.has(flag)) continue;
      if (!SHORT_WITH_VALUE.has(flag)) return undefined;
      let value: string;
      let at = i;
      let skip = c + 1;
      if (c + 1 < arg.length) value = arg.slice(c + 1);
      else {
        if (i + 1 >= args.length) return undefined;
        value = args[++i]!;
        [at, skip] = [i, 0];
      }
      if (flag === 'd') [dir, valueAt, prefix] = [value, at, skip];
      break;
    }
  }
  if (dir === null || exact) return dir;
  // `ps` joined the arguments with spaces: `-d /my project` reads as `-d`, `/my`, `project`,
  // and `-d /p/a b` may name `/p/a` or `/p/a b`. Rejoin the value with each of the words
  // after it; it names this project only when that is the one directory any reading names.
  const found = new Map<string, string>();
  for (let end = valueAt; end < i; end++) {
    const value = [args[valueAt]!.slice(prefix), ...args.slice(valueAt + 1, end + 1)].join(' ');
    const path = resolve(cwd, value);
    if (isDirectory(path)) found.set(realDir(path), value);
  }
  return found.size === 1 && found.has(project) ? found.get(project)! : undefined;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The working directory of `pid`: /proc on Linux, `lsof` on macOS and other
 * Unixes; undefined on Windows (no practical way to ask) or when it cannot be read.
 */
export function processCwd(pid: number): string | undefined {
  if (!validPid(pid) || process.platform === 'win32') return undefined;
  if (process.platform === 'linux') {
    try {
      return readlinkSync(`/proc/${pid}/cwd`);
    } catch {
      return undefined;
    }
  }
  const out = run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']);
  const line = out?.split('\n').find((l) => l.startsWith('n'));
  return line ? line.slice(1) : undefined;
}

function realDir(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

const within = (path: string, dir: string): boolean => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/**
 * Whether `pid` is the MDK CLI running for the project in `projectDir`. Its
 * entry point must be the CLI (see {@link mdkCliArgs}), and its working
 * directory a state directory under the project's `.mdk` (a run with a Gateway
 * chdirs there), or else the directory its `--dir`/`-d` names relative to that
 * working directory, or, without one, the working directory itself. Another
 * project's `mdk run` (even one nested inside this project) does not pass.
 * False when any of that cannot be read or shown.
 */
function runsForProject(pid: number, projectDir: string): boolean {
  const proc = processArgv(pid);
  if (!proc) return false;
  const cwd = processCwd(pid);
  if (cwd === undefined) return false;
  const args = mdkCliArgs(proc, cwd);
  if (!args) return false;
  const project = realDir(projectDir);
  const here = realDir(cwd);
  if (within(here, join(project, '.mdk'))) return true;
  const dir = dirFromArgs(args, proc.exact, here, project);
  if (dir === undefined) return false;
  return realDir(resolve(here, dir ?? '.')) === project;
}

/** How long the retry of this process's own start time may take (see {@link selfStart}). */
const SELF_START_RETRY_TIMEOUT_MS = 15_000;

let ownStart: string | undefined | null = null;
/**
 * This process's start token, read once. A failed read is retried once with
 * longer to answer: a lock written without a start time can only be verified on
 * Unix (by its command line and working directory), so on Windows, where
 * PowerShell can be slow to start on a busy machine, `mdk stop` could otherwise
 * never confirm the process and would leave it running.
 */
function selfStart(): string | undefined {
  if (ownStart === null) ownStart = processStart(process.pid) ?? processStart(process.pid, SELF_START_RETRY_TIMEOUT_MS);
  return ownStart;
}

/** What a run lock file holds: `<pid>`, then `start <token>` when the start time could be read. */
export function lockFileContent(pid: number, start: string | undefined = pid === process.pid ? selfStart() : processStart(pid)): string {
  return start ? `${pid}\nstart ${start}\n` : String(pid);
}

interface LockRecord {
  pid: number;
  /** Absent in a lock written before start times were recorded, or where none could be read. */
  start?: string;
}

function parseLock(text: string): LockRecord {
  const [first = '', ...rest] = text.split('\n');
  const start = rest.find((line) => line.startsWith('start '))?.slice('start '.length).trim();
  return { pid: Number(first.trim()), ...(start ? { start } : {}) };
}

function readLock(file: string): LockRecord | null {
  try {
    return parseLock(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Whether the process a lock names still holds it:
 *   - live        it runs, and is the process that wrote the lock (same start
 *                 time; for a lock without one, it runs the MDK CLI's entry
 *                 point for this project: see {@link runsForProject})
 *   - gone        no process has that pid
 *   - reused      the pid now belongs to a process that started later: the lock is stale
 *   - unverified  a process has the pid, and whether it wrote the lock cannot be
 *                 told (no start time recorded and the process cannot be shown
 *                 to be an `mdk` command for this project, or the live start
 *                 time cannot be read)
 */
export type LockState = 'live' | 'gone' | 'reused' | 'unverified';

/**
 * Classifies a lock in `projectDir`. `starts`, from one {@link processStarts}
 * call, saves a lookup per lock when several are classified together.
 */
export function lockState(record: LockRecord, projectDir: string, starts?: Map<number, string>): LockState {
  if (!isAlive(record.pid)) return 'gone';
  if (record.pid === process.pid) return 'live';
  if (record.start) {
    const live = starts ? starts.get(record.pid) : processStart(record.pid);
    if (live === undefined) return 'unverified';
    return live === record.start ? 'live' : 'reused';
  }
  // A lock an older mdk wrote: the pid alone. An `mdk` command line is not enough,
  // since the pid may now be another project's `mdk run`; it must run for this one.
  return runsForProject(record.pid, projectDir) ? 'live' : 'unverified';
}

/** A held state: a reused pid or a dead one frees the lock; one that cannot be verified still holds it. */
const holds = (state: LockState): boolean => state === 'live' || state === 'unverified';

export interface RunLockEntry {
  /** The lock's name: `kernel`, `worker-rig`, … */
  name: string;
  file: string;
  pid: number;
  state: LockState;
}

/**
 * The `mdk.yaml` edit lock's file name. It sits beside the run locks but names
 * no component: its holder is an `mdk add`, `mdk remove app` or `mdk rbac init`
 * part way through writing the project, never a running stack, so it is no run
 * lock (`mdk stop` must not signal it, nor `mdk status` or `mdk restart` count it).
 */
const EDIT_LOCK_FILE = 'edit.pid';

/** Every run lock in this project with a pid in it, and whether its process still holds it. */
export function inspectRunLocks(projectDir: string): RunLockEntry[] {
  const dir = join(stackStateDir(projectDir), 'run');
  let files: string[];
  try {
    files = readdirSync(dir).filter((file) => file.endsWith('.pid') && file !== EDIT_LOCK_FILE).sort();
  } catch {
    return [];
  }
  const records: Array<[string, LockRecord]> = [];
  for (const file of files) {
    const record = readLock(join(dir, file));
    if (record && validPid(record.pid)) records.push([file, record]);
  }
  // Every start time in one lookup: on Windows each is a PowerShell launch.
  const starts = processStarts(
    records.filter(([, r]) => r.start && r.pid !== process.pid && isAlive(r.pid)).map(([, r]) => r.pid),
  );
  return records.map(([file, record]) => ({
    name: file.slice(0, -'.pid'.length),
    file: join(dir, file),
    pid: record.pid,
    state: lockState(record, projectDir, starts),
  }));
}

/**
 * Removes a run lock found stale, under the same `<lock>.takeover` guard an
 * `mdk run` holds while it replaces a stale lock, so the lock is re-read and
 * re-classified at a point where no run can swap in its own: without the guard
 * a run could replace it between the check and the unlink, and the unlink would
 * remove that live run's lock. True when it is gone; false when it now names
 * another process or one that holds it, or another command holds the guard.
 */
export function removeStaleLock(entry: RunLockEntry, projectDir: string): boolean {
  try {
    return withTakeoverGuard(entry.file, projectDir, (pid) => new Error(`guard held by pid ${pid}`), () => {
      const now = readLock(entry.file);
      if (!now) return true;
      if (now.pid !== entry.pid || holds(lockState(now, projectDir))) return false;
      try {
        unlinkSync(entry.file);
      } catch {
        /* already gone */
      }
      return true;
    });
  } catch {
    return false;
  }
}

/** A component that holds a run lock: `kernel`, `gateway`, `mcp`, `worker <name>` or `app <name>`. */
export interface RunComponent {
  kind: 'kernel' | 'gateway' | 'mcp' | 'worker' | 'app';
  name?: string;
}

/** Absolute path of a component's lock file. */
export function runLockFile(projectDir: string, component: RunComponent): string {
  if (component.name !== undefined && !/^[a-z0-9][a-z0-9._-]*$/.test(component.name)) {
    throw new Error(`Invalid ${component.kind} name "${component.name}".`);
  }
  const file = component.name ? `${component.kind}-${component.name}.pid` : `${component.kind}.pid`;
  return join(stackStateDir(projectDir), 'run', file);
}

/**
 * Each live process holding a run lock in this project, with the locks it holds
 * (`kernel`, `worker-rig`, …). A lock whose pid now names another process is not listed.
 */
export function runningComponents(projectDir: string): Map<number, string[]> {
  const running = new Map<number, string[]>();
  for (const entry of inspectRunLocks(projectDir)) {
    if (holds(entry.state)) running.set(entry.pid, [...(running.get(entry.pid) ?? []), entry.name]);
  }
  return running;
}

/**
 * Where `mdk run` records `<runtime pid> <supervisor pid>` for a supervised app.
 * The run lock names the supervisor, which outlives a child that crashed and is
 * waiting to restart: the file keeps the dead runtime's pid until the restart,
 * and goes when the supervisor stops the app. Before the first runtime is ready
 * it holds {@link APP_NOT_READY_PID}, so an app that never started is not
 * mistaken for its supervisor.
 */
export function appChildFile(projectDir: string, name: string): string {
  return runLockFile(projectDir, { kind: 'app', name }).replace(/\.pid$/, '.child');
}

/** The child pid recorded while a supervised app has not answered ready yet. */
export const APP_NOT_READY_PID = 0;

/** Records that `supervisor` runs app `name`'s runtime as process `child`. */
export function writeAppChildFile(projectDir: string, name: string, child: number, supervisor = process.pid): void {
  const file = appChildFile(projectDir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${child} ${supervisor}`);
}

/**
 * The runtime pid in an app's child file, if `supervisor` wrote it: undefined
 * without one (the app runs in-process) or for one a previous run left behind.
 */
export function appChildPid(projectDir: string, name: string, supervisor: number): number | undefined {
  try {
    const [child, owner] = readFileSync(appChildFile(projectDir, name), 'utf8').trim().split(' ').map(Number);
    return owner === supervisor ? child : undefined;
  } catch {
    return undefined;
  }
}

function label(component: RunComponent): string {
  return component.name ? `${component.kind} "${component.name}"` : `The ${component.kind}`;
}

/** True when `pid` is a live process (EPERM still means it exists). */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The live pid holding a component's lock, or null when it is free or stale (its process gone, or its pid reused). */
export function lockHolder(projectDir: string, component: RunComponent): number | null {
  const record = readLock(runLockFile(projectDir, component));
  if (!record) return null;
  return holds(lockState(record, projectDir)) ? record.pid : null;
}

function capitalize(text: string): string {
  return text[0]!.toUpperCase() + text.slice(1);
}

/** Lock files this process owns; removed when it exits. */
const owned = new Set<string>();
let exitHookInstalled = false;

function releaseFile(file: string): void {
  owned.delete(file);
  try {
    if (readLock(file)?.pid === process.pid) unlinkSync(file);
  } catch {
    /* already gone */
  }
}

function releaseAll(): void {
  for (const file of [...owned]) releaseFile(file);
}

function alreadyRunning(component: RunComponent, file: string, holder: number): Error {
  return new Error(
    `${capitalize(label(component))} is already running for this project (pid ${holder}).\n` +
      `Stop it first, or remove ${file} if that process is not an MDK component.`,
  );
}

const isEexist = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'EEXIST';

/**
 * Creates `file` holding this pid in one step, so no reader sees it empty; EEXIST
 * when it exists. A run lock (`withStart`) records this process's start time too.
 */
function createPidFile(file: string, withStart = false): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, withStart ? lockFileContent(process.pid) : String(process.pid));
  try {
    linkSync(tmp, file);
  } finally {
    unlinkSync(tmp);
  }
}

/** Blocks the thread for `ms` (lock acquisition is synchronous). */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const TAKEOVER_TRIES = 100;
const TAKEOVER_WAIT_MS = 20;

/**
 * Whether a `<lock>.takeover` guard is still held. A guard records its writer's
 * start time, so one left by a crashed CLI whose pid the OS has since reused is
 * judged stale, as a run lock is ({@link lockState}); one an older CLI wrote,
 * with the pid alone, is held while that pid is alive, as it was then.
 */
function guardHeld(record: LockRecord, projectDir: string): boolean {
  if (!validPid(record.pid)) return false;
  if (!record.start) return isAlive(record.pid);
  return holds(lockState(record, projectDir));
}

/**
 * Runs `fn` holding `<file>.takeover`, so two processes that both found `file`
 * stale cannot both pass the check and one delete what the other just wrote.
 * A guard whose holder is gone, or whose pid now names a later process, is
 * cleared; a live one is waited for, then `busy(pid)` is thrown.
 */
function withTakeoverGuard<T>(file: string, projectDir: string, busy: (pid: number) => Error, fn: () => T): T {
  const guard = `${file}.takeover`;
  // The verdict on one guard's content, so a wait does not look up its start time
  // (a PowerShell launch on Windows) on every poll.
  let judged: { text: string; held: boolean } | undefined;
  for (let tries = 0; ; tries++) {
    try {
      createPidFile(guard, true);
      break;
    } catch (error) {
      if (!isEexist(error)) throw error;
      const text = readText(guard);
      if (text === undefined) continue; // released meanwhile
      const record = parseLock(text);
      if (judged?.text !== text || !isAlive(record.pid)) judged = { text, held: guardHeld(record, projectDir) };
      if (!judged.held) {
        // Cleared only while it still reads as judged: another process may have replaced it meanwhile.
        if (readText(guard) === text) {
          try {
            unlinkSync(guard);
          } catch {
            /* cleared by another process */
          }
        }
        continue;
      }
      if (tries >= TAKEOVER_TRIES) throw busy(record.pid);
      sleepSync(TAKEOVER_WAIT_MS);
    }
  }
  try {
    return fn();
  } finally {
    try {
      unlinkSync(guard);
    } catch {
      /* already gone */
    }
  }
}

/** Replaces a stale run lock under its `<lock>.takeover` guard (see {@link withTakeoverGuard}). */
function takeOver(projectDir: string, component: RunComponent, file: string): void {
  withTakeoverGuard(
    file,
    projectDir,
    (pid) => new Error(`${capitalize(label(component))} is being started by another process (pid ${pid}).`),
    () => {
      const holder = lockHolder(projectDir, component);
      if (holder !== null && holder !== process.pid) throw alreadyRunning(component, file, holder);
      try {
        unlinkSync(file);
      } catch {
        /* already gone */
      }
      try {
        createPidFile(file, true);
      } catch (error) {
        // A process that found no lock at all took it first.
        if (!isEexist(error)) throw error;
        throw alreadyRunning(component, file, lockHolder(projectDir, component) ?? 0);
      }
    },
  );
}

/* Polling interval while a live holder works. */
const EDIT_WAIT_MS = 100;

/**
 * How long a second editor waits for a live one before giving up. Generous on
 * purpose: see {@link acquireEditLock}. Overridable so tests need not sit out
 * the real budget.
 */
export const EDIT_LOCK_TIMEOUT_MS = 10 * 60_000;

/**
 * How long, within one wait, a holder's verdict is trusted while its lock file
 * reads the same and its pid is alive. Verifying the holder may spawn `ps` or
 * PowerShell (a start time) and `ps` plus `lsof` (a pid-only lock from an older
 * CLI); doing that on every poll would launch thousands of processes over a
 * long wait.
 */
export const EDIT_RECHECK_MS = 5_000;

/** The pid a lock record names, or null when it is malformed or stale (classified like a run lock). */
function holderOfRecord(record: LockRecord | null, projectDir: string): number | null {
  if (!record || !validPid(record.pid)) return null;
  return holds(lockState(record, projectDir)) ? record.pid : null;
}

/**
 * The pid holding a lock file, or null when it is free, unreadable or stale: its
 * process gone, or its pid reused by a later process (classified like a run lock).
 */
function holderOfFile(file: string, projectDir: string): number | null {
  return holderOfRecord(readLock(file), projectDir);
}

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Replaces a stale lock under a `<lock>.takeover` guard.
 *
 * Without the guard two processes that both read the same dead pid would both
 * judge the lock stale: the first replaces it and starts work, and the second
 * then unlinks that new and live lock on the strength of its earlier read. Both
 * would hold it. The holder is therefore re-checked while the guard is held,
 * which is the point at which the first process's lock becomes visible.
 */
function takeOverEditLock(file: string, projectDir: string): void {
  withTakeoverGuard(
    file,
    projectDir,
    (pid) => new Error(`mdk.yaml's edit lock is being taken over by another process (pid ${pid}).`),
    () => {
      // Re-read under the guard: another process may have taken the lock since.
      const holder = holderOfFile(file, projectDir);
      if (holder !== null && holder !== process.pid) throw editLockBusy(file, holder);
      try {
        unlinkSync(file);
      } catch {
        /* already gone */
      }
      try {
        createPidFile(file, true);
      } catch (error) {
        // A process that found no lock at all took it first.
        if (!isEexist(error)) throw error;
        throw editLockBusy(file, holderOfFile(file, projectDir) ?? 0);
      }
    },
  );
}

function editLockBusy(file: string, holder: number): Error {
  return new Error(
    `Another mdk command is editing mdk.yaml (pid ${holder}).\n` +
      `Wait for it to finish, or remove ${file} if that process is not an MDK command.`,
  );
}

/**
 * Takes the project-wide lock for a read-modify-write of `mdk.yaml`.
 *
 * Run locks are per component, so two commands editing *different* components
 * never contend — and each writes back the whole document it read before the
 * other's edit landed, restoring an entry the other had just removed along with
 * the package and credential that are already gone. This is the mutex that makes
 * those edits serialise, and it has to be held from before the read until after
 * the write for that to hold.
 *
 * Waits for a live holder rather than refusing: an edit is short next to the
 * work it guards, and there is nothing useful a caller does with "try again".
 * A lock whose process is gone is taken over under a guard, like a run lock.
 */
export function acquireEditLock(
  projectDir: string,
  { timeoutMs = EDIT_LOCK_TIMEOUT_MS, recheckMs = EDIT_RECHECK_MS }: { timeoutMs?: number; recheckMs?: number } = {},
): { release(): void } {
  const file = join(stackStateDir(projectDir), 'run', EDIT_LOCK_FILE);
  mkdirSync(dirname(file), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  // The last holder verified in this wait, and the lock content it was verified for.
  let verified: { content: string; holder: number; at: number } | null = null;

  for (;;) {
    try {
      createPidFile(file, true);
      break;
    } catch (error) {
      if (!isEexist(error)) throw error;
      // Each poll costs a read and a signal-0 probe; the holder is verified again
      // (which may spawn) only when the lock changed, its pid died, the verdict
      // is older than recheckMs, or the wait is about to give up. A pid reused
      // while the content stays the same is so caught within recheckMs, and is
      // never taken over on a cached verdict: takeOverEditLock verifies afresh.
      const content = readText(file);
      const now = Date.now();
      const atDeadline = now >= deadline;
      let holder: number | null;
      if (
        content !== undefined &&
        verified !== null &&
        verified.content === content &&
        now - verified.at < recheckMs &&
        !atDeadline &&
        isAlive(verified.holder)
      ) {
        holder = verified.holder;
      } else {
        // Unreadable (most likely just released) reads as free: the takeover re-checks under its guard.
        holder = content === undefined ? null : holderOfRecord(parseLock(content), projectDir);
        verified = content !== undefined && holder !== null ? { content, holder, at: now } : null;
      }
      if (holder === null) {
        takeOverEditLock(file, projectDir);
        break;
      }
      if (atDeadline) throw editLockBusy(file, holder);
      sleepSync(EDIT_WAIT_MS);
    }
  }

  owned.add(file);
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once('exit', releaseAll);
  }
  return { release: () => releaseFile(file) };
}

/**
 * Takes the run locks for every component this process is about to start, or
 * throws naming the one already running. All or nothing: on a conflict the
 * locks taken so far are released. The locks are dropped when the process exits.
 */
export function acquireRunLocks(projectDir: string, components: RunComponent[]): { release(): void } {
  const taken: string[] = [];
  const release = (): void => {
    for (const file of taken.splice(0)) releaseFile(file);
  };

  try {
    for (const component of components) {
      const file = runLockFile(projectDir, component);
      mkdirSync(dirname(file), { recursive: true });
      try {
        createPidFile(file, true);
      } catch (error) {
        if (!isEexist(error)) throw error;
        takeOver(projectDir, component, file);
      }
      taken.push(file);
      owned.add(file);
    }
  } catch (error) {
    release();
    throw error;
  }

  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once('exit', releaseAll);
  }
  return { release };
}
