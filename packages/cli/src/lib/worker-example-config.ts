import { spawn, spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deviceSerial, placeholderDeviceOpts } from './spec.js';
import { SMOKE_CONFIG_FILE } from './worker-smoke.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Must match the literal in `worker-example-config-runner.ts` — see the note there. */
const RESULT_SENTINEL = '##MDK_EXAMPLE_CONFIG##';

/** Wall-clock budget for reading one package's example config. */
export const EXAMPLE_CONFIG_TIMEOUT_MS = 10_000;

/** Headroom subtracted for the child's own deadline, so `teardown()` still runs. */
const TEARDOWN_HEADROOM_MS = 1_500;

/** Guards against a config that would bloat or wedge `mdk.yaml`. */
const MAX_DEPTH = 4;
const MAX_KEYS = 32;
const MAX_BYTES = 8 * 1024;

/** Ceiling on what the child may write before it is cut off, on either path. */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export type ExampleConfig =
  | { ok: true; config: Record<string, unknown> }
  | { ok: false; error: string };

/** True when the package ships the example config we can seed from. No child process. */
export function hasExampleConfig(packageDir: string): boolean {
  return existsSync(join(packageDir, SMOKE_CONFIG_FILE));
}

function runnerPath(): string {
  const js = join(__dirname, 'worker-example-config-runner.js');
  return existsSync(js) ? js : join(__dirname, 'worker-example-config-runner.ts');
}

/** Rejects anything too big, too deep or not a plain object, before it reaches `mdk.yaml`. */
function validate(value: unknown): ExampleConfig {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'its setup() returned no config object' };
  }
  const config = value as Record<string, unknown>;
  if (Object.keys(config).length > MAX_KEYS) {
    return { ok: false, error: `its config has more than ${MAX_KEYS} keys` };
  }
  if (JSON.stringify(config).length > MAX_BYTES) {
    return { ok: false, error: `its config is larger than ${MAX_BYTES} bytes` };
  }
  const tooDeep = (node: unknown, depth: number): boolean => {
    if (node === null || typeof node !== 'object') return false;
    if (depth >= MAX_DEPTH) return true;
    return Object.values(node as Record<string, unknown>).some((item) => tooDeep(item, depth + 1));
  };
  if (tooDeep(config, 0)) return { ok: false, error: `its config nests deeper than ${MAX_DEPTH} levels` };
  return { ok: true, config };
}

/**
 * The device `opts` a Worker package's own `smoke.config.js` describes, read by
 * running its `setup()` in a separate, time-bounded process.
 *
 * This is the one place the CLI executes code from a package it is installing.
 * `mdk add` otherwise does not: it installs with `--ignore-scripts` and only
 * syntax-checks handlers. The isolation bounds a `setup()` that hangs or leaks
 * a listening port, and the child gets a minimal environment (exampleConfigEnv),
 * but it is not a sandbox: `mdk add` runs it for a third-party npm or GitHub
 * package only when asked (`--seed-opts`).
 *
 * Never throws: a package without the file, one whose `setup()` fails, and one
 * that overruns all come back as `{ ok: false }` and leave the caller on its
 * previous behaviour.
 */
export function readExampleConfig(
  packageDir: string,
  { timeoutMs = EXAMPLE_CONFIG_TIMEOUT_MS }: { timeoutMs?: number } = {},
): ExampleConfig {
  const file = join(packageDir, SMOKE_CONFIG_FILE);
  if (!existsSync(file)) return { ok: false, error: `no ${SMOKE_CONFIG_FILE}` };

  const res = spawnSync(process.execPath, [runnerPath()], spawnOptions(packageDir, file, timeoutMs));
  reapGroup(res.pid);
  return interpret(res.stdout || '', res.stderr || '', res.status, res.error);
}

/**
 * {@link readExampleConfig} without blocking the event loop.
 *
 * `mdk run` needs this one: it reads the example config inside a process that
 * is already serving a registered Worker, and the Kernel's `health.ping` gets
 * three seconds. A synchronous read of a `setup()` that hangs would stall past
 * that, and one missed ping is enough — `_recordFailure` marks a Worker SICK on
 * the first, and SICK drops it out of `isRoutable`. A warning must not be able
 * to take a healthy Worker out of service.
 */
export function readExampleConfigAsync(
  packageDir: string,
  { timeoutMs = EXAMPLE_CONFIG_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<ExampleConfig> {
  const file = join(packageDir, SMOKE_CONFIG_FILE);
  if (!existsSync(file)) return Promise.resolve({ ok: false, error: `no ${SMOKE_CONFIG_FILE}` });

  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [runnerPath()], spawnOptions(packageDir, file, timeoutMs));
    trackGroup(child.pid);
    let stdout = '';
    let stderr = '';
    let read = 0;
    let settled = false;

    // `maxBuffer` is a spawnSync option; plain `spawn` enforces nothing, so a
    // mock that logs heavily would grow these strings inside a process that is
    // serving a Worker. Same ceiling as the synchronous path, so a package
    // behaves the same under `mdk add` and `mdk run`.
    const collect = (append: (text: string) => void) => (chunk: Buffer) => {
      if (settled) return;
      read += chunk.length;
      if (read > MAX_OUTPUT_BYTES) {
        finish({ ok: false, error: `its setup() wrote more than ${MAX_OUTPUT_BYTES} bytes` });
        return;
      }
      append(chunk.toString());
    };
    child.stdout?.on('data', collect((text) => (stdout += text)));
    child.stderr?.on('data', collect((text) => (stderr += text)));

    const finish = (result: ExampleConfig): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      releaseGroup(child.pid);
      resolvePromise(result);
    };
    // `spawn` has no `timeout` of its own that also reaps the group, so the
    // deadline is ours to keep. Unref'd: this read is advisory, and it must
    // never be the reason the CLI stays alive.
    const timer = setTimeout(() => {
      finish({ ok: false, error: `its setup() did not settle within ${timeoutMs}ms` });
    }, timeoutMs);
    timer.unref();

    child.on('error', (error) => finish({ ok: false, error: error.message }));
    child.on('close', (status) => finish(interpret(stdout, stderr, status, undefined)));
  });
}

/**
 * Child groups still running, reaped if this process exits first.
 *
 * The child is detached, so it is in its own process group and a Ctrl+C at the
 * terminal never reaches it. Our own deadline cannot save it either: the timer
 * is unref'd, and a `setup()` stuck in *synchronous* code blocks the runner's
 * own deadline too. Without this, stopping `mdk run` mid-read would leave the
 * runner — and any simulator it started — alive indefinitely.
 */
const liveGroups = new Set<number>();
let exitHookInstalled = false;

/**
 * Signals too, not just `exit`: Node does **not** emit `exit` for a signal that
 * terminates the process by default, so the hook alone misses a Ctrl+C. That
 * matters during `mdk run`'s startup window, where the first Worker's read is
 * already in flight before `installShutdown` registers its own handlers.
 *
 * Listeners live only while a group does, so the CLI's own signal behaviour is
 * untouched the rest of the time. Each one reaps and then gets out of the way:
 * if the CLI has since installed its own handler it runs next as usual, and if
 * nothing else is listening we re-raise so the default termination still happens
 * rather than the signal being swallowed.
 */
const SIGNALS = ['SIGINT', 'SIGTERM'] as const;

function onSignal(signal: NodeJS.Signals): void {
  reapAll();
  for (const s of SIGNALS) process.removeListener(s, onSignal);
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

function reapAll(): void {
  for (const group of liveGroups) reapGroup(group);
  liveGroups.clear();
}

function trackGroup(pid: number | undefined): void {
  if (!pid) return;
  if (!liveGroups.size) for (const s of SIGNALS) process.on(s, onSignal);
  liveGroups.add(pid);
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  // `exit` handlers must be synchronous, which `process.kill` is.
  process.on('exit', reapAll);
}

function releaseGroup(pid: number | undefined): void {
  if (pid) liveGroups.delete(pid);
  reapGroup(pid);
  if (!liveGroups.size) for (const s of SIGNALS) process.removeListener(s, onSignal);
}

/**
 * `detached` puts the child in its own process group, so anything `setup()`
 * spawns can be killed with it. The group is the only handle on a simulator
 * started as a separate process, which killing the child's pid alone orphans.
 *
 * spawnSync honours it on POSIX too — verified: with it the child's pgid equals
 * its own pid, without it the parent's — but @types/node declares it only on
 * the async `spawn`, hence the widened type. Windows has no process group to
 * signal and `reapGroup` fails harmlessly there.
 */
function spawnOptions(
  packageDir: string,
  file: string,
  timeoutMs: number,
): SpawnSyncOptionsWithStringEncoding & { detached?: boolean } {
  return {
    cwd: packageDir,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: MAX_OUTPUT_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: true,
    env: {
      ...exampleConfigEnv(),
      MDK_EXAMPLE_CONFIG_FILE: file,
      MDK_EXAMPLE_CONFIG_DEADLINE_MS: String(Math.max(timeoutMs - TEARDOWN_HEADROOM_MS, 1_000)),
      MDK_EXAMPLE_CONFIG_GROUP: '1',
    },
  };
}

// The only variables the child inherits. `setup()` is the package's own code:
// handed the whole environment it could read npm tokens, cloud credentials or
// the operator's API keys. NODE_OPTIONS is left out too, so nothing preloads
// into it.
const INHERITED_ENV = ['PATH', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'LANG', 'TZ'];

export function exampleConfigEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of INHERITED_ENV) if (env[key] !== undefined) out[key] = env[key];
  return out;
}

/** A killed child cannot clean up after itself; its group is what catches the rest. */
function reapGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone, which is the normal case.
  }
}

/** The runner's one sentinel line, or why there wasn't one. */
function interpret(
  stdout: string,
  stderr: string,
  status: number | null | undefined,
  error: Error | undefined,
): ExampleConfig {
  // From the end: a mock that logs on boot must not be mistaken for the result.
  const line = stdout
    .split('\n')
    .reverse()
    .find((candidate) => candidate.startsWith(RESULT_SENTINEL));
  if (!line) {
    return { ok: false, error: error?.message ?? (stderr.trim().split('\n').pop() || `exit code ${status}`) };
  }
  try {
    const parsed = JSON.parse(line.slice(RESULT_SENTINEL.length)) as { config?: unknown; error?: string };
    if (parsed.error) return { ok: false, error: parsed.error };
    return validate(parsed.config);
  } catch {
    return { ok: false, error: 'its setup() returned something that is not JSON' };
  }
}

/**
 * Every key kept, every value emptied — the shape of a device's options without
 * any of the example's values.
 *
 * Used where the example's values would be actively wrong: they target the
 * package's bundled mock (`password: 'super'`, a loopback address), and a
 * package with no mock is being pointed at real hardware. Keeping an enum-ish
 * value like `type` would be convenient for one model and silently wrong for
 * every other, which is the failure this whole change exists to remove; `null`
 * is at least loud.
 */
export function blankConfig(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return [];
  if (value !== null && typeof value === 'object' && depth < MAX_DEPTH) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, blankConfig(item, depth + 1)]),
    );
  }
  return null;
}

/**
 * Keys that mean the same thing to a plugin, so an entry setting one is not
 * missing the other. Whatsminer reads `opts.address || opts.host`, and the
 * in-repo packages split evenly between the two spellings.
 */
const ALIASES: Record<string, string> = { host: 'address', address: 'host' };

/** One spawn per package directory: `mdk run` asks once per worker on the same package. */
const keyCache = new Map<string, string[]>();

/**
 * The `devices[].opts` keys a package's example config names, or `[]` when it
 * ships none or it could not be read. Cached per directory.
 */
export function exampleDeviceOptKeys(packageDir: string): string[] {
  const hit = keyCache.get(packageDir);
  if (hit) return hit;
  const result = hasExampleConfig(packageDir) ? readExampleConfig(packageDir) : ({ ok: false } as ExampleConfig);
  const keys = result.ok ? Object.keys(result.config) : [];
  keyCache.set(packageDir, keys);
  return keys;
}

/** {@link exampleDeviceOptKeys} for a caller that must not block — see {@link readExampleConfigAsync}. */
export async function exampleDeviceOptKeysAsync(packageDir: string): Promise<string[]> {
  const hit = keyCache.get(packageDir);
  if (hit) return hit;
  const result = hasExampleConfig(packageDir)
    ? await readExampleConfigAsync(packageDir)
    : ({ ok: false } as ExampleConfig);
  const keys = result.ok ? Object.keys(result.config) : [];
  keyCache.set(packageDir, keys);
  return keys;
}

/** Test seam: the cache is keyed by directory, and fixtures reuse temp paths. */
export function clearExampleConfigCache(): void {
  keyCache.clear();
}

/**
 * Keys the package's own example config names that no device in this worker's
 * entry sets — the hand-written equivalent of what `mdk add worker` now seeds.
 *
 * A device that sets none of them at all is skipped: that is an entry whose
 * opts were never filled in, which `mdk add` already reports its own way, and
 * listing every key for it would bury the case this is for — an entry that is
 * *nearly* right and silently fails every read for one missing credential.
 */
export function missingDeviceOptKeys(packageDir: string, config: unknown): string[] {
  return compareDeviceOpts(exampleDeviceOptKeys(packageDir), config);
}

/** {@link missingDeviceOptKeys} for a caller that must not block — see {@link readExampleConfigAsync}. */
export async function missingDeviceOptKeysAsync(packageDir: string, config: unknown): Promise<string[]> {
  return compareDeviceOpts(await exampleDeviceOptKeysAsync(packageDir), config);
}

function compareDeviceOpts(keys: string[], config: unknown): string[] {
  if (!keys.length) return [];
  const devices = (config as { devices?: Array<{ opts?: Record<string, unknown> }> } | undefined)?.devices;
  if (!Array.isArray(devices) || !devices.length) return [];

  const missing = new Set<string>();
  for (const device of devices) {
    const opts = device?.opts;
    if (!opts || typeof opts !== 'object' || !Object.keys(opts).length) continue;
    for (const key of keys) {
      if (key === 'port' || key === 'serial') continue;
      const alias = ALIASES[key];
      if (opts[key] === undefined && (alias === undefined || opts[alias] === undefined)) missing.add(key);
    }
  }
  return [...missing];
}

/**
 * The one wording for an entry missing device options, so `mdk run` and
 * `mdk validate worker` say the same thing.
 */
export function missingDeviceOptsWarning(workerName: string, keys: string[]): string {
  return (
    `worker "${workerName}" may be missing device options: its package's ${SMOKE_CONFIG_FILE} sets ` +
    `${keys.join(', ')}, which no device in its mdk.yaml entry does. A plugin that needs one of these ` +
    'fails every reading while the worker still reports READY and HEALTHY. ' +
    `Add them under \`config.devices[].opts\`, or ignore this if your hardware does not need them.`
  );
}

export interface SeededDeviceOpts {
  opts: Record<string, unknown>;
  /** Keys the example config contributed, for the command to report. */
  keys: string[];
  /** The values were emptied — the entry names what to fill in, it does not run. */
  blanked: boolean;
  /** Render inline (`{ a: 1 }`); a longer map reads better as a block. */
  flow: boolean;
}

/** Inline only while it stays short and scalar — a 6-key flow map wraps into brace soup. */
function rendersFlow(opts: Record<string, unknown>): boolean {
  const values = Object.values(opts);
  return values.length <= 3 && values.every((value) => value === null || typeof value !== 'object');
}

/**
 * The seed device's `opts`, from the package's own example config where there
 * is one.
 *
 * The rules, and why:
 *
 * - **The example owns the key set.** Packages disagree on how to name the host
 *   (`address` for the Modbus/TCP workers and Whatsminer, `host` for Bitdeer and
 *   the bundled template), so we write back whichever it used and never add the
 *   other. Inventing a key a third-party plugin may reject is the failure class
 *   this change removes.
 * - **The CLI owns `port`.** The example's is ephemeral — it was alive only
 *   while the child ran — so the mock port this project allocated wins.
 * - **`serial` only if the example asks for it**, and then derived from the
 *   worker name, since the Kernel registers device ids globally.
 * - **Everything else verbatim.** Nothing here can tell `password: 'super'`
 *   (mock-only) from `apiVersion: '3.0.3'` (a protocol fact) from `unitId: 1`
 *   (site wiring) — and against the bundled mock all three are right, because
 *   the thing answering is the package's own simulator, which `mdk run` starts
 *   from these very opts.
 * - **No example, no mock, or no `port` to own → the keys, blanked.** Without a
 *   numeric `port` the CLI cannot aim the entry at the mock it will start
 *   (`resolveMockPorts` relocates `opts.port` and nothing else), so writing the
 *   values would leave an entry that looks configured and is not — the F2Pool
 *   shape, `{ accounts, apiUrl }`, is exactly this.
 */
export function seedDeviceOpts(
  example: Record<string, unknown> | undefined,
  { name, port, mock }: { name: string; port: number; mock: boolean },
): SeededDeviceOpts {
  if (!example || !Object.keys(example).length) {
    const opts = mock ? placeholderDeviceOpts(name, port) : {};
    return { opts, keys: [], blanked: false, flow: true };
  }

  const keys = Object.keys(example);
  const seedable = mock && typeof example.port === 'number';
  const opts: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(example)) {
    if (key === 'port') opts.port = seedable ? port : null;
    else if (key === 'serial') opts.serial = seedable ? deviceSerial(name) : null;
    else opts[key] = seedable ? value : blankConfig(value);
  }

  return { opts, keys, blanked: !seedable, flow: rendersFlow(opts) };
}
