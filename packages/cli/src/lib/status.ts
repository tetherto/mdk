import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { detectEnvironment, NODE_MIN_MAJOR } from './detect.js';
import { npmVersion } from './npm.js';
import { pkg as cli } from './pkg.js';
import { StackSpecError, loadStackSpec, STACK_FILE, stackFilePath, type StackSpec } from './spec.js';
import {
  cliKernelClient,
  isCallerRefusal,
  isSessionRefusal,
  pingAsService,
  pingKernel,
  type KernelStatus,
  type MdkClient,
} from './kernel-client.js';
import { gatewayProbeTokenFile, kernelKeyFile, resolvePackageDir } from './runtime.js';
import { appChildPid, isAlive, lockHolder, runningComponents } from './run-lock.js';
import { PM2_INSTALL, findPm2, pm2Owners, pm2Version, projectProcesses, type Pm2Process } from './pm2.js';

/**
 * Read-only state collection for `mdk status`. Nothing here starts, stops or
 * repairs anything: it inspects the environment, validates the spec, and probes
 * the running stack.
 *
 * The one write: the Kernel admits only known callers, so the Kernel probe dials
 * with a persistent CLI identity it publishes to the trusted-keys dir.
 *
 * An app runtime accepts calls from the Gateway's key only, so it cannot be
 * probed from here; an app counts as running while a live process holds its
 * run lock (see run-lock.ts). For an app `mdk run` supervises, its runtime must
 * also have reported ready and still be alive (see appChildPid).
 *
 * Liveness is deliberately probe-based, never file-based. Both `.mdk/kernel.key`
 * and `.mdk/keys/*.key` survive a shutdown by design (the keys are stable across
 * restarts), so their presence proves only that a component once ran. The Kernel
 * is therefore probed over HRPC and the Gateway over HTTP.
 */

// --- report shape (the `-o json|yaml` contract) ----------------------------

export type Health = 'healthy' | 'degraded' | 'down';
export type ComponentState = 'up' | 'down';

export interface EnvironmentReport {
  node: { version: string; ok: boolean; required: string };
  /** Checked against the CLI's `engines.npm`; `version` is null when npm does not start. */
  npm: { version: string | null; ok: boolean; required: string };
  packageManager: string;
  git: boolean;
  spec: {
    found: boolean;
    path: string;
    valid: boolean;
    error: string | null;
    stack: string | null;
  };
  dependencies: { ok: boolean; checked: number; missing: string[] };
  /** PM2 on the PATH, which `mdk run --detach` needs. Optional: its absence never fails the report. */
  pm2: { installed: boolean; version: string | null; hint: string | null };
}

/** One process running this project's stack, or a component of it. */
export interface RunProcess {
  /** `pm2` for a `mdk run --detach`, `foreground` for a `mdk run` in a terminal. */
  mode: 'pm2' | 'foreground';
  pid: number | null;
  /** The PM2 process name; null in the foreground. */
  name: string | null;
  /** PM2's status (`online`, `stopped`, `errored`, …); null in the foreground. */
  status: string | null;
  uptimeMs: number | null;
  restarts: number | null;
  /** The run locks it holds: `kernel`, `worker-rig`, `app-ops`, … */
  components: string[];
}

export interface RunReport {
  /**
   * `pm2` when any PM2 process runs the stack, else `foreground` when a process holds a lock, else `stopped`. PM2
   * entries that are not online and hold no lock (left from a crashed or stopped run) are listed but do not count.
   */
  mode: 'pm2' | 'foreground' | 'stopped';
  processes: RunProcess[];
  /** Why PM2 could not be asked, when it could not; its processes are then known only by their run locks. */
  error: string | null;
}

export interface WorkerReport {
  name: string;
  /** Listed in `spec.workers` (false = registered with the Kernel but not in the spec). */
  declared: boolean;
  /** Present in the Kernel's live worker registry. */
  registered: boolean;
  state: string | null;
  health: string | null;
  devices: number;
}

export interface AppReport {
  name: string;
  package: string;
  /** The installed package's version, or null when it is not installed. */
  version: string | null;
  /** Where the Gateway serves it. */
  mount: string;
  running: boolean;
  /** The app's runtime process: the child `mdk run` supervises, or the `mdk run app <name>` process. */
  pid: number | null;
}

export interface StackReport {
  /** How the stack runs: under PM2, in the foreground, or not at all. */
  run: RunReport;
  kernel: {
    state: ComponentState;
    keyFile: string;
    key: string | null;
    error: string | null;
    /** Up, but the CLI's sign-in or permission was refused (`error` says why), so its registry was not read. */
    refused?: true;
  };
  gateway: { state: ComponentState; url: string | null; error: string | null };
  workers: {
    /** The Kernel's registry was read; when false, `registered` and each item's state are unknown, not absent. */
    checked: boolean;
    declared: number;
    registered: number;
    totalDevices: number;
    items: WorkerReport[];
  };
  apps: {
    declared: number;
    running: number;
    items: AppReport[];
  };
}

export interface StatusReport {
  project: string;
  environment: EnvironmentReport;
  stack: StackReport;
  health: Health;
  ok: boolean;
}

const NODE_REQUIRED = `>=${NODE_MIN_MAJOR}`;
const GATEWAY_TIMEOUT_MS = 1500;
const require = createRequire(import.meta.url);

/**
 * The header that carries the token the running Gateway wrote to
 * `gatewayProbeTokenFile`, so it leaves this probe out of the `mdk run` log.
 * Taken from the Gateway itself so the two sides cannot drift; required only
 * when there is a token to send, since the logger module loads pino.
 */
function gatewayProbeHeader(): string {
  return (require('@tetherto/mdk-gateway/workers/lib/logger') as { STATUS_PROBE_HEADER: string }).STATUS_PROBE_HEADER;
}

/** The running Gateway's probe token, or null (not running, or a Gateway that writes none). */
function readProbeToken(projectDir: string): string | null {
  try {
    return readFileSync(gatewayProbeTokenFile(projectDir), 'utf8').trim() || null;
  } catch {
    return null;
  }
}
const KERNEL_TIMEOUT_MS = 3000;

/** Whether `version` meets every comparator of an `engines` range such as `>=11 <12`. */
// ponytail: plain comparators only; a `||`, `^` or `~` range in engines needs the semver package here.
function satisfies(version: string, range: string): boolean {
  const num = (v: string): number[] => [0, 1, 2].map((i) => parseInt(v.split('.')[i] ?? '', 10) || 0);
  const have = num(version);
  return range.split(/\s+/).filter(Boolean).every((comparator) => {
    const [, op = '=', want = ''] = /^([<>]=?|=)?v?(.*)$/.exec(comparator)!;
    const need = num(want);
    const d = have.map((n, i) => n - need[i]!).find((x) => x !== 0) ?? 0;
    const holds: Record<string, boolean> = { '>=': d >= 0, '>': d > 0, '<=': d <= 0, '<': d < 0, '=': d === 0 };
    return holds[op] ?? false;
  });
}

/** True when `pkg` resolves the way `mdk run` resolves it (subpaths and local paths included). */
function isResolvable(projectDir: string, pkg: string): boolean {
  try {
    resolvePackageDir(projectDir, pkg);
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes the Gateway over HTTP.
 *
 * A Gateway serves only the routes `mdk.yaml` declares and has no built-in route
 * (no `/echo`), so no one path is there on every stack. Any answer below 500
 * from `/`, a 404 included, means the Gateway is serving. The probe token
 * keeps that 404 out of the Gateway's log.
 */
async function probeGateway(
  projectDir: string,
  port: number,
): Promise<{ state: ComponentState; url: string; error: string | null }> {
  const url = `http://127.0.0.1:${port}`;
  const token = readProbeToken(projectDir);
  try {
    const res = await fetch(`${url}/`, {
      ...(token ? { headers: { [gatewayProbeHeader()]: token } } : {}),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
    if (res.status >= 500) return { state: 'down', url, error: `HTTP ${res.status}` };
    return { state: 'up', url, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A refused connection is the normal "not running" case, not a fault.
    return { state: 'down', url, error: /ECONNREFUSED|fetch failed/i.test(message) ? null : message };
  }
}

/**
 * Probes the Kernel over HRPC using the published key file, returning its live
 * worker registry. The client owns its own DHT node, so it is always closed.
 */
async function probeKernel(
  projectDir: string,
): Promise<{ kernel: StackReport['kernel']; status: KernelStatus | null }> {
  const keyFile = kernelKeyFile(projectDir);
  if (!existsSync(keyFile)) {
    return {
      kernel: { state: 'down', keyFile, key: null, error: null },
      status: null,
    };
  }

  let key: string;
  try {
    key = readFileSync(keyFile, 'utf8').trim();
  } catch (error) {
    return {
      kernel: {
        state: 'down',
        keyFile,
        key: null,
        error: error instanceof Error ? error.message : String(error),
      },
      status: null,
    };
  }

  const down = (error: string) => ({ kernel: { state: 'down' as const, keyFile, key, error }, status: null });
  // Up, but the CLI's session or permission was refused, so the registry was not read.
  const refused = (error: string) => ({ kernel: { state: 'up' as const, keyFile, key, error, refused: true as const }, status: null });

  let client: MdkClient;
  try {
    client = cliKernelClient(projectDir, key);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (!isSessionRefusal(text)) return down(text);
    // An unreadable session file is refused before anything is sent: only a ping tells a running Kernel from a stopped one.
    try {
      const ping = await pingAsService(projectDir, key, KERNEL_TIMEOUT_MS);
      return 'down' in ping ? down(ping.down) : refused(text);
    } catch {
      return down(text);
    }
  }
  try {
    // A newly published key is admitted once the Kernel's trusted-keys watcher sees it.
    await client.connect({ warmup: true, warmupTimeoutMs: KERNEL_TIMEOUT_MS });
    const status = await client.getStatus({ retries: 1, timeoutMs: KERNEL_TIMEOUT_MS });
    return { kernel: { state: 'up', keyFile, key, error: null }, status };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (isSessionRefusal(text)) {
      // Refused before anything was sent, as above.
      const ping = await pingKernel(client, KERNEL_TIMEOUT_MS);
      return 'down' in ping ? down(ping.down) : refused(text);
    }
    // The Kernel itself refused: it answered, so it is up.
    return isCallerRefusal(text) ? refused(text) : down(text);
  } finally {
    await client.close().catch(() => {});
  }
}

/** Merges the workers declared in the spec with the Kernel's live registry. */
function buildWorkers(spec: StackSpec | null, status: KernelStatus | null): StackReport['workers'] {
  const declared = spec ? spec.spec.workers.map((w) => w.name) : [];
  const registered = new Map((status?.workers ?? []).map((w) => [w.workerId, w]));

  const items: WorkerReport[] = declared.map((name) => {
    const live = registered.get(name);
    return {
      name,
      declared: true,
      registered: live != null,
      state: live?.state ?? null,
      health: live?.healthState ?? null,
      devices: live?.deviceCount ?? live?.deviceIds?.length ?? 0,
    };
  });

  // Workers the Kernel knows about that the spec does not — surfaced rather than
  // hidden, since they are real processes serving traffic.
  for (const [workerId, live] of registered) {
    if (declared.includes(workerId)) continue;
    items.push({
      name: workerId,
      declared: false,
      registered: true,
      state: live.state ?? null,
      health: live.healthState ?? null,
      devices: live.deviceCount ?? live.deviceIds?.length ?? 0,
    });
  }

  return {
    checked: status !== null,
    declared: declared.length,
    registered: registered.size,
    totalDevices: status?.totalDevices ?? 0,
    items,
  };
}

function installedVersion(dir: string, pkg: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(resolvePackageDir(dir, pkg), 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    return typeof manifest.version === 'string' ? manifest.version : null;
  } catch {
    return null;
  }
}

function buildApps(dir: string, spec: StackSpec | null): StackReport['apps'] {
  const items = (spec?.spec.apps ?? []).map((a): AppReport => {
    const holder = lockHolder(dir, { kind: 'app', name: a.name });
    const child = holder === null ? undefined : appChildPid(dir, a.name, holder);
    const pid = child === undefined ? holder : isAlive(child) ? child : null;
    return {
      name: a.name,
      package: a.package,
      version: installedVersion(dir, a.package),
      mount: a.mount ?? `/apps/${a.name}`,
      running: pid !== null,
      pid,
    };
  });
  return { declared: items.length, running: items.filter((a) => a.running).length, items };
}

/**
 * How the stack runs. PM2 is asked only when its daemon is already up, so this never starts it. A PM2 process holds
 * the same run locks a foreground run does; every other lock holder is a foreground `mdk run`.
 */
function buildRun(dir: string): RunReport {
  const locks = runningComponents(dir);
  let listed: Pm2Process[] = [];
  let error: string | null = null;
  try {
    listed = projectProcesses(dir);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const processes: RunProcess[] = listed.map((p) => {
    const components = p.pid !== null ? locks.get(p.pid) ?? [] : [];
    if (p.pid !== null) locks.delete(p.pid);
    return { mode: 'pm2', pid: p.pid, name: p.name, status: p.status, uptimeMs: p.uptimeMs, restarts: p.restarts, components };
  });
  // A run PM2 owns that PM2 did not list (it could not be asked, or pm2 is not on this PATH) is still a PM2 run.
  const owners = pm2Owners(dir);
  for (const [pid, components] of locks) {
    const name = owners.get(pid);
    processes.push(
      name === undefined
        ? { mode: 'foreground', pid, name: null, status: null, uptimeMs: null, restarts: null, components }
        : { mode: 'pm2', pid, name, status: null, uptimeMs: null, restarts: null, components },
    );
  }
  // A stopped or errored PM2 entry left from an earlier run is listed, but does not make the stack run.
  const live = processes.filter(isLive);
  const mode = live.some((p) => p.mode === 'pm2') ? 'pm2' : live.length ? 'foreground' : 'stopped';
  return { mode, processes, error };
}

/** Whether a process runs the stack: it holds a run lock, or PM2 reports it online. */
export function isLive(p: RunProcess): boolean {
  return p.components.length > 0 || p.status === 'online';
}

/**
 * A worker counts as serving when the Kernel has it READY and its health is not
 * UNKNOWN/DEAD/SICK. UNKNOWN means registered but not pinged yet (the Kernel
 * pings every few seconds), so the HEALTH column and the overall line agree.
 */
function workerServing(w: WorkerReport): boolean {
  if (!w.registered) return false;
  if (w.state && w.state !== 'READY') return false;
  return !(w.health === 'UNKNOWN' || w.health === 'DEAD' || w.health === 'SICK');
}

function pm2Environment(): EnvironmentReport['pm2'] {
  const bin = findPm2();
  return {
    installed: bin !== null,
    version: pm2Version(bin),
    hint: bin === null ? `needed for mdk run --detach: ${PM2_INSTALL}` : null,
  };
}

/**
 * The environment half of the report, and the spec it loaded (null when `mdk.yaml` is missing or
 * invalid). Reads the project and asks npm and PM2 for their versions; it never contacts the stack.
 */
export function collectEnvironment(projectDir: string): { environment: EnvironmentReport; spec: StackSpec | null } {
  const dir = resolve(projectDir);
  const env = detectEnvironment(dir);

  // Spec ------------------------------------------------------------------
  const specPath = stackFilePath(dir);
  let spec: StackSpec | null = null;
  let specError: string | null = null;
  try {
    spec = loadStackSpec(dir);
  } catch (error) {
    if (error instanceof StackSpecError) specError = error.message;
    else throw error;
  }

  // Declared packages must resolve the way the runtime resolves them, or
  // `mdk run` fails at boot — a precondition worth reporting up front.
  const packages = spec
    ? [
        ...spec.spec.workers.map((w) => w.package),
        ...spec.spec.apps.map((a) => a.package),
      ]
    : [];
  const missing = packages.filter((p) => !isResolvable(dir, p));
  const npm = npmVersion(dir);

  const environment: EnvironmentReport = {
    node: { version: env.nodeVersion, ok: env.nodeOk, required: NODE_REQUIRED },
    npm: { version: npm, ok: npm !== null && satisfies(npm, cli.engines.npm), required: cli.engines.npm },
    packageManager: env.packageManager,
    git: env.git,
    spec: {
      found: existsSync(specPath),
      path: specPath,
      valid: spec != null,
      error: specError,
      stack: spec?.metadata.name ?? null,
    },
    dependencies: { ok: missing.length === 0, checked: packages.length, missing },
    pm2: pm2Environment(),
  };
  return { environment, spec };
}

/** Whether every check in the environment that can stop `mdk run` passed (PM2 is optional). */
export function environmentOk(environment: EnvironmentReport): boolean {
  return environment.node.ok && environment.npm.ok && environment.spec.valid && environment.dependencies.ok;
}

/** Collects the full status report for a project directory. */
export async function collectStatus(projectDir: string): Promise<StatusReport> {
  const dir = resolve(projectDir);
  const { environment, spec } = collectEnvironment(dir);

  // Stack -----------------------------------------------------------------
  const [{ kernel, status }, gateway] = await Promise.all([
    probeKernel(dir),
    spec
      ? probeGateway(dir, spec.spec.gateway.port)
      : Promise.resolve({
          state: 'down' as ComponentState,
          url: null,
          error: `no ${STACK_FILE} — gateway port unknown`,
        }),
  ]);

  const workers = buildWorkers(spec, status);
  const apps = buildApps(dir, spec);
  const stack: StackReport = { run: buildRun(dir), kernel, gateway, workers, apps };

  // Aggregate -------------------------------------------------------------
  const envOk = environmentOk(environment);
  let health: Health;
  if (kernel.state === 'down') {
    health = 'down';
  } else if (kernel.refused || gateway.state === 'down' || !workers.items.every(workerServing) || apps.running < apps.declared) {
    health = 'degraded';
  } else {
    health = 'healthy';
  }

  return { project: dir, environment, stack, health, ok: envOk && health === 'healthy' };
}
