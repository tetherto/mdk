import { findDashboardDir } from './dashboard.js';
import { listUsers } from './identity-kernel.js';
import { statSync } from 'node:fs';
import { lockHolder, runLockFile } from './run-lock.js';
import { stackFilePath } from './spec.js';
import { theme } from './theme.js';

/**
 * What a "Next steps" hint needs to know about the project so it suggests only
 * commands that work as things stand. Read from the run locks and the project
 * folder; nothing is started or probed over the network.
 */
export interface ProjectState {
  /** A process holds the Kernel's run lock (`mdk run` or `mdk run kernel`). */
  kernelRunning: boolean;
  /** Pid of the process serving the Gateway, or null when none runs. */
  gatewayPid: number | null;
  /** The project has a dashboard under apps/. */
  hasDashboard: boolean;
}

export function projectState(dir: string): ProjectState {
  return {
    kernelRunning: lockHolder(dir, { kind: 'kernel' }) !== null,
    gatewayPid: lockHolder(dir, { kind: 'gateway' }),
    hasDashboard: findDashboardDir(dir) !== null,
  };
}

const RESTART = (): string => `${theme.cmd('mdk stop')}, then ${theme.cmd('mdk run')}`;

/** How to run a worker that was just created or added. */
export function runWorkerStep(name: string, state: ProjectState): string {
  if (state.kernelRunning) {
    return (
      `Run it against the running Kernel: ${theme.cmd(`mdk run worker ${name}`)} ${theme.muted('(in another terminal)')}, ` +
      `or restart the stack to include it: ${RESTART()}`
    );
  }
  return `Run it: ${theme.cmd('mdk run')} ${theme.muted('(boots the Kernel, the workers, the apps and the Gateway)')}`;
}

/** How to serve an app that was just created or added. */
export function runAppStep(name: string, state: ProjectState): string {
  if (state.gatewayPid !== null) {
    return (
      `The running Gateway (pid ${state.gatewayPid}) loaded its apps when it started, so it answers 404 for this one ` +
      `until it restarts: ${RESTART()}`
    );
  }
  // `mdk run` would refuse here: it takes the Kernel's lock, which the running Kernel holds.
  if (state.kernelRunning) {
    return (
      `Run it beside the running Kernel: ${theme.cmd(`mdk run app ${name}`)} and ${theme.cmd('mdk run gateway')} ` +
      `${theme.muted('(each in its own terminal)')}, or restart the whole stack: ${RESTART()}`
    );
  }
  return `Run it: ${theme.cmd('mdk run')}`;
}

/** How to see an app's UI: run the dashboard, or make one first. */
export function dashboardStep(state: ProjectState): string {
  return state.hasDashboard
    ? `${theme.cmd('mdk run dashboard')} to see its UI`
    : `${theme.cmd('mdk create dashboard')}, then ${theme.cmd('mdk run dashboard')}, to see its UI`;
}

/**
 * Whether mdk.yaml changed after the running Gateway took its run lock, i.e.
 * after it read the apps it mounts. True when either time cannot be read, so a
 * doubt still warns.
 */
export function specChangedSinceGatewayStarted(dir: string): boolean {
  try {
    return statSync(stackFilePath(dir)).mtimeMs > statSync(runLockFile(dir, { kind: 'gateway' })).mtimeMs;
  } catch {
    return true;
  }
}

/** The warning `mdk run app <name>` prints when mdk.yaml changed after the serving Gateway started. */
export function gatewayRestartWarning(appName: string, mount: string, gatewayPid: number): string {
  return (
    `${theme.warn('warning')}: mdk.yaml changed after the Gateway (pid ${gatewayPid}) started, and it mounts only the apps ` +
    `it read then, so if ${theme.value(appName)} is new, ${theme.value(mount)} answers 404 until it restarts. ` +
    `Restart the stack: ${RESTART()}\n`
  );
}

/** How long the first-user check waits for the Kernel before printing nothing. */
export const FIRST_USER_HINT_TIMEOUT_MS = 2000;

/**
 * A line telling the user to create the first operator when the Kernel holds
 * no users, or '' when it holds some, cannot be asked, or does not answer
 * within `timeoutMs`: a note is not worth holding anything up for.
 */
export async function firstUserHint(dir: string, timeoutMs = FIRST_USER_HINT_TIMEOUT_MS): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
    timer.unref();
  });
  try {
    const res = await Promise.race([listUsers(dir), timedOut]);
    if (!res || !res.ok || !res.value || res.value.users.length > 0) return '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
  return (
    `${theme.warn('note')}: no users yet, so nobody can sign in to the dashboard or call app routes. ` +
    `In another terminal: ${theme.cmd('mdk user add <name> --admin')}\n`
  );
}
