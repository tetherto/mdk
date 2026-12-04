import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as sleep } from 'node:timers/promises';
import { NAME_RE } from './names.js';
import { isAlive } from './run-lock.js';
import { stackStateDir } from './spec.js';

/**
 * `mdk run --detach` hands the run to PM2, the way `startServices({ runtime: 'pm2' })` in mdk-core does: the `pm2`
 * binary on the PATH, not a package dependency. PM2 keeps one daemon for every project on the machine, so each
 * project's process carries a hash of its state directory in its name, and `mdk stop|restart|status` find their own
 * processes by that hash alone (renaming the stack in mdk.yaml does not hide a running one).
 */

export const PM2_INSTALL = 'npm install -g pm2';

/**
 * How long PM2 waits for a stop before it kills the process. `mdk run` stops its components in reverse boot order and
 * forces its own exit 5 s after a stop request (shutdown.ts), so this only has to outlast that.
 */
export const PM2_KILL_TIMEOUT_MS = 15_000;

/** How long `mdk run --detach` and `mdk restart` wait for the run to log that it is up. */
export const READY_TIMEOUT_MS = 180_000;

/** The line each `mdk run` target logs once it is up (`Stack running.`, `Kernel running.`, …). */
const READY_LINE = /\b(?:Stack|Kernel|Gateway|MCP server|Worker|App) running\./;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export interface Pm2Process {
  name: string;
  /** Null while PM2 has it stopped or errored. */
  pid: number | null;
  /** PM2's status: `online`, `launching`, `stopping`, `stopped`, `errored`. */
  status: string;
  /** Milliseconds since PM2 last started it; null when it is not online. */
  uptimeMs: number | null;
  restarts: number;
  logFile: string | null;
}

/** The `pm2` executable on the PATH (`pm2.cmd` on Windows), or null. Never runs it. */
export function findPm2(): string | null {
  const names = process.platform === 'win32' ? ['pm2.cmd', 'pm2.exe', 'pm2'] : ['pm2'];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const file = join(dir, name);
      try {
        if (statSync(file).isFile()) return file;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/** The installed PM2's version, read from its package.json next to the binary; null when it cannot be found. */
export function pm2Version(bin: string | null = findPm2()): string | null {
  if (!bin) return null;
  const candidates: string[] = [];
  try {
    // A symlinked bin: <prefix>/lib/node_modules/pm2/bin/pm2.
    candidates.push(join(dirname(realpathSync(bin)), '..', 'package.json'));
  } catch {
    /* unreadable */
  }
  // An npm shim (Windows, or a copied bin): <prefix>/node_modules/pm2 beside it.
  candidates.push(join(dirname(bin), 'node_modules', 'pm2', 'package.json'));
  for (const file of candidates) {
    try {
      const manifest = JSON.parse(readFileSync(file, 'utf8')) as { name?: unknown; version?: unknown };
      if (manifest.name === 'pm2' && typeof manifest.version === 'string') return manifest.version;
    } catch {
      /* try the next */
    }
  }
  return null;
}

/** PM2's home: `$PM2_HOME`, else `~/.pm2`. */
function pm2Home(): string {
  return process.env.PM2_HOME || join(homedir(), '.pm2');
}

/**
 * True when the PM2 daemon is up. Any `pm2` command starts the daemon, so read-only callers (`mdk status`, a `mdk stop`
 * with nothing detached) check this first instead of listing processes.
 */
export function pm2DaemonRunning(): boolean {
  try {
    return isAlive(Number(readFileSync(join(pm2Home(), 'pm2.pid'), 'utf8').trim()));
  } catch {
    return false;
  }
}

/** Runs `pm2 <args>` and returns its output. Throws when pm2 is not on the PATH. */
export function runPm2(args: string[]): SpawnSyncReturns<string> {
  const bin = findPm2();
  if (!bin) throw new Error(`PM2 is not on the PATH. Install it: ${PM2_INSTALL}`);
  if (process.platform === 'win32') {
    // A .cmd shim only runs through the shell. Our args are process names and paths, and a Windows path cannot hold
    // a double quote, so quoting each one is enough.
    const line = [bin, ...args].map((arg) => `"${arg}"`).join(' ');
    return spawnSync(line, { shell: true, encoding: 'utf8', windowsHide: true });
  }
  return spawnSync(bin, args, { encoding: 'utf8' });
}

/** Runs `pm2 <args>`, throwing with its output when it fails. */
function pm2OrThrow(args: string[]): string {
  const result = runPm2(args);
  if (result.error) throw new Error(`Could not run pm2 ${args[0]}: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.replace(ANSI, '').trim();
    throw new Error(`pm2 ${args.join(' ')} failed (exit ${result.status})${output ? `:\n${output}` : ''}`);
  }
  return result.stdout ?? '';
}

/** A short, stable hash of the stack's state directory: the part of a process name that ties it to this project. */
export function projectHash(projectDir: string): string {
  return createHash('sha256').update(stackStateDir(projectDir)).digest('hex').slice(0, 8);
}

/** Lowercase, `[a-z0-9-]` only: PM2 takes almost anything, but the name also ends up in file names and shells. */
function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'stack';
}

/**
 * The PM2 process name for a detached run: `mdk-<stack>-<hash>` for the whole stack, with `-<target>[-<name>]` after it
 * for one component (`mdk run --detach kernel`). A Worker or app name goes in as written: its characters are already
 * safe in a file name, and folding `rig_1` and `rig.1` together would give two Workers one process.
 */
export function pm2ProcessName(projectDir: string, stackName: string, target = 'all', name?: string): string {
  if (name !== undefined && !NAME_RE.test(name)) throw new Error(`Invalid ${target} name "${name}".`);
  const base = `mdk-${slug(stackName)}-${projectHash(projectDir)}`;
  return target === 'all' ? base : `${base}-${slug(target)}${name ? `-${name}` : ''}`;
}

interface JlistEntry {
  name?: string;
  pid?: number;
  pm2_env?: { status?: string; pm_uptime?: number; restart_time?: number; pm_out_log_path?: string };
}

/**
 * Parses `pm2 jlist`, skipping any notice PM2 prints before the JSON (an in-memory update warning, say). Throws on
 * output without a readable list: an unreadable answer is not an empty one.
 */
export function parseJlist(stdout: string): Pm2Process[] {
  const line = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .reverse()
    .find((l) => l.startsWith('['));
  let entries: JlistEntry[] | undefined;
  try {
    entries = line ? (JSON.parse(line) as JlistEntry[]) : undefined;
  } catch {
    /* reported below */
  }
  if (!Array.isArray(entries)) throw new Error('pm2 jlist printed no process list.');
  const now = Date.now();
  return entries
    .filter((e) => typeof e.name === 'string')
    .map((e) => {
      const status = e.pm2_env?.status ?? 'unknown';
      const online = status === 'online';
      return {
        name: e.name!,
        pid: online && e.pid ? e.pid : null,
        status,
        uptimeMs: online && e.pm2_env?.pm_uptime ? Math.max(0, now - e.pm2_env.pm_uptime) : null,
        restarts: e.pm2_env?.restart_time ?? 0,
        logFile: e.pm2_env?.pm_out_log_path ?? null,
      };
    });
}

/**
 * This project's PM2 processes (`mdk-<any stack name>-<hash>[-…]`). Empty when PM2 is not installed or its daemon is
 * not running, so calling this never starts the daemon. Throws when PM2 runs but cannot be asked: the caller must not
 * mistake that for "nothing runs under PM2" (see pm2Owners()).
 */
export function projectProcesses(projectDir: string): Pm2Process[] {
  if (!findPm2() || !pm2DaemonRunning()) return [];
  const result = runPm2(['jlist']);
  if (result.error) throw new Error(`Could not ask PM2 for its processes: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.replace(ANSI, '').trim();
    throw new Error(`Could not ask PM2 for its processes: pm2 jlist exited ${result.status}${output ? `: ${output}` : ''}`);
  }
  const mine = new RegExp(`^mdk-.+-${projectHash(projectDir)}(?:-.+)?$`);
  return parseJlist(result.stdout ?? '').filter((p) => mine.test(p.name));
}

/** `.mdk/run/<pid>.pm2`: names the PM2 process a run lock holder is, beside its locks. */
function ownerFile(projectDir: string, pid: number): string {
  return join(stackStateDir(projectDir), 'run', `${pid}.pm2`);
}

/**
 * Records that this process runs under PM2 (`MDK_PM2_NAME`, set by writeEcosystem()), so `mdk stop` can tell it from a
 * foreground run without asking PM2: a run PM2 owns must be stopped through PM2, since a signal from anyone else is a
 * crash to PM2, and `autorestart` brings it back. Removed when the process exits. A no-op outside PM2.
 */
export function markPm2Run(projectDir: string): void {
  const name = process.env.MDK_PM2_NAME;
  if (!name) return;
  const file = ownerFile(projectDir, process.pid);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, name);
  process.once('exit', () => {
    try {
      unlinkSync(file);
    } catch {
      /* already gone */
    }
  });
}

/** The live processes of this project that run under PM2, by pid, with their PM2 process names. */
export function pm2Owners(projectDir: string): Map<number, string> {
  const dir = join(stackStateDir(projectDir), 'run');
  const owners = new Map<number, string>();
  let files: string[];
  try {
    files = readdirSync(dir).filter((file) => /^\d+\.pm2$/.test(file));
  } catch {
    return owners;
  }
  for (const file of files) {
    const pid = Number(file.slice(0, -'.pm2'.length));
    if (!isAlive(pid)) continue;
    try {
      owners.set(pid, readFileSync(join(dir, file), 'utf8').trim());
    } catch {
      /* removed meanwhile */
    }
  }
  return owners;
}

/** One process by name, or undefined. */
export function findProcess(projectDir: string, name: string): Pm2Process | undefined {
  return projectProcesses(projectDir).find((p) => p.name === name);
}

/** Where a detached run of `name` logs: `.mdk/logs/<name>.log`. */
export function pm2LogFile(projectDir: string, name: string): string {
  return join(stackStateDir(projectDir), 'logs', `${name}.log`);
}

export interface Pm2AppConfig {
  name: string;
  /** The `mdk` entry script and the arguments to run it with (the original command minus `--detach`). */
  script: string;
  args: string[];
  cwd: string;
  logFile: string;
}

/**
 * Writes `.mdk/pm2/<name>.json`, the ecosystem file `pm2 start` reads, and returns its path.
 *
 * - `kill_timeout` outlasts the run's own reverse-order shutdown.
 * - `treekill: false`: the run stops its app runtimes itself, after the Gateway, as Ctrl+C does; signalling them at
 *   the same moment would race that order.
 * - `shutdown_with_message` on Windows, which has no signal one process can send another to stop it gracefully: PM2
 *   sends `'shutdown'` over IPC instead, and installShutdown() handles it.
 * - The interpreter and its flags are this process's, so PM2 runs the same Node (and loader, under tsx) as the caller.
 */
export function writeEcosystem(projectDir: string, app: Pm2AppConfig): string {
  const file = join(stackStateDir(projectDir), 'pm2', `${app.name}.json`);
  mkdirSync(dirname(file), { recursive: true });
  mkdirSync(dirname(app.logFile), { recursive: true });
  const config = {
    apps: [
      {
        name: app.name,
        script: app.script,
        args: app.args,
        cwd: app.cwd,
        interpreter: process.execPath,
        node_args: process.execArgv,
        exec_mode: 'fork',
        instances: 1,
        autorestart: true,
        min_uptime: 10_000,
        max_restarts: 10,
        restart_delay: 2_000,
        kill_timeout: PM2_KILL_TIMEOUT_MS,
        treekill: false,
        shutdown_with_message: process.platform === 'win32',
        out_file: app.logFile,
        error_file: app.logFile,
        merge_logs: true,
        time: true,
        env: { NO_COLOR: '1', MDK_PM2_NAME: app.name },
      },
    ],
  };
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return file;
}

export function pm2Start(configFile: string): void {
  pm2OrThrow(['start', configFile]);
}

export function pm2Restart(name: string): void {
  pm2OrThrow(['restart', name]);
}

/** Stops and forgets a process. PM2 returns once the process exited, or after `kill_timeout` killed it. */
export function pm2Delete(name: string): void {
  pm2OrThrow(['delete', name]);
}

/** The log file's size: where this start's lines begin. */
export function logOffset(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/** The most a single log read takes: a failure's tail is near the end, and `LogScanner` reads in chunks this size. */
const LOG_READ_LIMIT = 64 * 1024;

/**
 * The log written since `offset`, without color codes; only its last `LOG_READ_LIMIT` bytes. For a failure's tail;
 * finding a line anywhere in it is `LogScanner`'s job.
 */
export function readLogSince(file: string, offset: number, limit = LOG_READ_LIMIT): string {
  if (!existsSync(file)) return '';
  const size = logOffset(file);
  // A log rotated or truncated meanwhile restarts at 0.
  const from = Math.max(size < offset ? 0 : offset, size - limit);
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(size - from);
    readSync(fd, buffer, 0, buffer.length, from);
    return buffer.toString('utf8').replace(ANSI, '');
  } finally {
    closeSync(fd);
  }
}

/** The last `lines` lines of `text`. */
export function tail(text: string, lines = 15): string {
  return text.trimEnd().split(/\r?\n/).slice(-lines).join('\n');
}

/**
 * Follows a log from `offset` and remembers whether the ready line appeared. Each poll reads only the bytes new since
 * the last one, in chunks of at most `LOG_READ_LIMIT`, so every byte is scanned once and a ready line followed by a
 * burst of output is never skipped. Keeps only the last `LOG_READ_LIMIT` characters for a failure's tail.
 */
export class LogScanner {
  ready = false;
  private cursor: number;
  private decoder = new StringDecoder('utf8');
  /** The unfinished last line (it may hold a ready line or color code still being written), raw. */
  private partial = '';
  private recent = '';

  constructor(
    private readonly file: string,
    offset: number,
    private readonly chunk = LOG_READ_LIMIT,
  ) {
    this.cursor = offset;
  }

  /** The log seen so far, without color codes: its last `LOG_READ_LIMIT` characters. */
  get log(): string {
    return (this.recent + this.partial.replace(ANSI, '')).slice(-LOG_READ_LIMIT);
  }

  /** Reads what was written since the last poll; true once the ready line was seen. */
  poll(): boolean {
    if (!existsSync(this.file)) return this.ready;
    const size = logOffset(this.file);
    // A log rotated or truncated meanwhile restarts at 0.
    if (size < this.cursor) {
      this.cursor = 0;
      this.decoder = new StringDecoder('utf8');
      this.partial = '';
    }
    if (size === this.cursor) return this.ready;
    const fd = openSync(this.file, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(this.chunk, size - this.cursor));
      while (this.cursor < size) {
        const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - this.cursor), this.cursor);
        if (n === 0) break;
        this.cursor += n;
        this.consume(this.partial + this.decoder.write(buffer.subarray(0, n)));
      }
    } finally {
      closeSync(fd);
    }
    return this.ready;
  }

  private consume(text: string): void {
    const end = text.lastIndexOf('\n') + 1;
    const lines = text.slice(0, end).replace(ANSI, '');
    if (!this.ready && READY_LINE.test(lines)) this.ready = true;
    this.recent = (this.recent + lines).slice(-LOG_READ_LIMIT);
    // A line with no newline yet stays for the next chunk, bounded: a line that long is not a ready line.
    this.partial = text.slice(end).slice(-LOG_READ_LIMIT);
    if (!this.ready && READY_LINE.test(this.partial.replace(ANSI, ''))) this.ready = true;
  }
}

export type ReadyOutcome =
  | { ok: true; process: Pm2Process }
  | { ok: false; reason: string; log: string };

/**
 * Waits until `name` logs its ready line after `offset`. Fails when PM2 reports the process stopped or errored, when it
 * restarted (the run died and PM2 brought it back: a boot error that would only repeat), or after `timeoutMs`.
 */
export async function waitUntilReady(
  projectDir: string,
  name: string,
  logFile: string,
  offset: number,
  restartsBefore: number,
  timeoutMs = READY_TIMEOUT_MS,
): Promise<ReadyOutcome> {
  const deadline = Date.now() + timeoutMs;
  const scanner = new LogScanner(logFile, offset);
  for (let round = 0; ; round++) {
    const ready = scanner.poll();
    const log = scanner.log;
    // PM2 is asked every second; the log every quarter second.
    const proc = round % 4 === 0 || ready ? findProcess(projectDir, name) : undefined;
    if (ready && proc?.status === 'online') return { ok: true, process: proc };
    if (round % 4 === 0) {
      if (!proc) return { ok: false, reason: 'PM2 no longer lists it', log };
      if (proc.status === 'errored' || proc.status === 'stopped') return { ok: false, reason: `PM2 reports it ${proc.status}`, log };
      if (proc.restarts > restartsBefore) return { ok: false, reason: 'it exited before it was up', log };
    }
    if (Date.now() > deadline) return { ok: false, reason: `it did not report ready within ${Math.round(timeoutMs / 1000)} s`, log };
    await sleep(250);
  }
}

/** `3d 4h`, `5m 2s`: the two largest units of a duration. */
export function formatUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const units: Array<[string, number]> = [
    ['d', Math.floor(s / 86_400)],
    ['h', Math.floor(s / 3_600) % 24],
    ['m', Math.floor(s / 60) % 60],
    ['s', s % 60],
  ];
  const first = units.findIndex(([, n]) => n > 0);
  if (first === -1) return '0s';
  return units
    .slice(first, first + 2)
    .filter(([, n]) => n > 0)
    .map(([u, n]) => `${n}${u}`)
    .join(' ');
}
