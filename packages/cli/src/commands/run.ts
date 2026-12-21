import { Option, type Command } from 'commander';
import { realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { examples } from '../lib/help.js';
import { StackSpecError, loadStackSpec, useStackFile } from '../lib/spec.js';
import type { StackSpec } from '../lib/spec.js';
import {
  assertGatewayPortFree,
  declaredMockPorts,
  policyRefusal,
  releaseUnreachableReports,
  runApp,
  runGateway,
  runKernel,
  runMcp,
  runWorker,
  superviseApp,
  type GatewayHandle,
} from '../lib/runtime.js';
import { dashboardNames, findDashboardDir, runDashboard, staleDashboardWarning } from '../lib/dashboard.js';
import { isValidName } from '../lib/names.js';
import { DIRS } from '../lib/project.js';
import { describeDashboardApps } from '../lib/dashboard-apps.js';
import { installShutdown, type Stoppable } from '../lib/shutdown.js';
import { acquireRunLocks, inspectRunLocks, isAlive, lockHolder, removeStaleLock, runningComponents, type RunComponent } from '../lib/run-lock.js';
import { theme, tick } from '../lib/theme.js';
import { isPortFree } from '../lib/ports.js';
import { nodeVersionWarning } from '../lib/detect.js';
import { failureText } from '../lib/flags.js';
import { firstUserHint, gatewayRestartWarning, specChangedSinceGatewayStarted } from '../lib/next-steps.js';
import {
  PM2_INSTALL,
  findPm2,
  findProcess,
  formatUptime,
  markPm2Run,
  pm2Owners,
  logOffset,
  pm2Delete,
  pm2LogFile,
  pm2ProcessName,
  pm2Restart,
  pm2Start,
  projectProcesses,
  readLogSince,
  tail,
  waitUntilReady,
  type ReadyOutcome,
  writeEcosystem,
  type Pm2Process,
} from '../lib/pm2.js';

type RunTarget = 'all' | 'kernel' | 'gateway' | 'mcp' | 'worker' | 'app' | 'dashboard';
const TARGETS: RunTarget[] = ['all', 'kernel', 'gateway', 'mcp', 'worker', 'app', 'dashboard'];
/** Targets that take a `[name]`; the rest refuse one rather than ignore it. */
const NAMED_TARGETS: RunTarget[] = ['worker', 'app', 'dashboard'];

/** "a, b and c" — so the refusal below always names the current NAMED_TARGETS. */
function andList(items: readonly string[]): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

interface RunOptions {
  dir: string;
  file?: string;
  detach?: boolean;
  allowWrite?: boolean;
}

/** `mdk run` forces its own exit 5 s after a stop signal, so a process still up after this is not stopping. */
const STOP_TIMEOUT_MS = 10_000;

/** How the boot banner says to stop the run: Ctrl+C in a terminal, `mdk stop` under PM2. */
function stopHint(): string {
  return theme.muted(process.env.MDK_PM2_NAME ? `Under PM2 as ${process.env.MDK_PM2_NAME}; \`mdk stop\` stops it.` : 'Press Ctrl+C to stop.');
}

function die(message: string): never {
  process.stderr.write(`${theme.warn('error')}: ${message}\n`);
  process.exit(1);
}

/** Loads + validates mdk.yaml, converting a spec error into a clean exit. */
function loadSpecOrDie(dir: string): StackSpec {
  try {
    return loadStackSpec(dir);
  } catch (error) {
    if (error instanceof StackSpecError) die(error.message);
    throw error;
  }
}

/**
 * Boots Kernel + Workers + Gateway together in this process (target `all`).
 * Workers boot before the gateway so they register with the in-process Kernel
 * before the gateway resolves its client; the gateway boots last since it
 * `chdir`s into its own state root. Each app runs as a supervised child
 * process, started before the gateway.
 */
async function runAll(dir: string, spec: StackSpec): Promise<Stoppable[]> {
  // Checked up front: the gateway boots last, and booting a Kernel and every
  // worker only to die on a taken port would leave the user to clean up state
  // for a failure that was knowable in the first millisecond.
  await assertGatewayPortFree(spec.spec.gateway.port);

  // The Kernel can dial a key file left by an earlier `mdk run worker` before
  // that Worker starts below; its warnings wait until the Workers are up.
  const kernel = await runKernel(dir, spec, { holdUnreachable: true });

  // Each worker avoids the ports its not-yet-booted neighbours asked for; the
  // ones already booted are detected as bound, so this covers the whole set.
  const declared = spec.spec.workers;
  const workers: Stoppable[] = [];
  try {
    for (const [i, w] of declared.entries()) {
      const reservedPorts = new Set(declared.slice(i + 1).flatMap(declaredMockPorts));
      const handle = await runWorker(dir, w, kernel, { reservedPorts, spec });
      workers.push({ label: `worker ${w.name}`, stop: () => handle.stop() });
    }
  } finally {
    releaseUnreachableReports(kernel);
  }

  // An app that cannot start does not stop the stack: it would take the
  // Kernel, every worker and every other app with it, and installing an app
  // that wants a config file of its own is enough to cause that. Its routes
  // answer 503 until a retry gets it up.
  const apps: Stoppable[] = [];
  const notStarted: string[] = [];
  for (const a of spec.spec.apps) {
    const handle = await superviseApp(dir, a, kernel, undefined, spec, { tolerateStartFailure: true });
    apps.push({ label: `app ${a.name}`, stop: () => handle.stop() });
    if (!handle.started) notStarted.push(a.name);
  }

  // Resolved first: runGateway chdirs into the Gateway's state root, after which
  // a relative `dir` (the default '.') no longer names the project.
  const projectDir = resolve(dir);
  const gateway = await runGateway(dir, spec, kernel);
  process.stderr.write(`\n${theme.ok('Stack running.')} ${stopHint()}\n`);
  // Not awaited: runAll returns at once so the caller installs the shutdown
  // handlers, and the note prints when the Kernel answers (or is skipped). A
  // late answer after shutdown began is dropped, not printed among its lines.
  let stopping = false;
  void firstUserHint(projectDir).then((hint) => {
    if (hint && !stopping) process.stderr.write(hint);
  });
  if (notStarted.length > 0) {
    const one = notStarted.length === 1;
    const names = notStarted.map((name) => theme.value(name)).join(', ');
    process.stderr.write(
      `${theme.warn('warning')}: ${one ? 'app' : 'apps'} ${names} did not start — see the error above. ` +
        `${one ? 'Its' : 'Their'} routes answer 503; everything else is serving.\n` +
        `  Fix what ${one ? 'it' : 'each one'} reported and ${one ? 'it joins' : 'they join'} by ` +
        `${one ? 'itself' : 'themselves'}, or stop the stack and ` +
        `${theme.cmd(`mdk remove app ${notStarted[0]}`)} to drop ${one ? 'it' : 'one'}.\n`,
    );
  }

  // Reverse boot order: stop serving requests, then the apps and workers behind
  // them, then the Kernel they were registered with.
  return [
    {
      label: 'gateway',
      stop: () => {
        stopping = true;
        return stopGateway(gateway);
      },
    },
    ...apps,
    ...workers,
    { label: 'kernel', stop: () => kernel.stop() },
  ];
}

/** Promisifies the Gateway's callback-style `stop`. */
function stopGateway(gateway: GatewayHandle): Promise<void> {
  return new Promise((resolve) => {
    try {
      gateway.stop(() => resolve());
    } catch {
      resolve();
    }
  });
}

/**
 * The components a target runs in this process. Their locks refuse a second copy
 * and tell `mdk stop` which process to stop. The dashboard takes none.
 */
function lockedComponents(target: RunTarget, name: string | undefined, spec: StackSpec): RunComponent[] {
  switch (target) {
    case 'all':
      // The in-process Gateway holds the gateway lock too, so `mdk stop` knows this process serves the Gateway port.
      return [
        { kind: 'kernel' },
        { kind: 'gateway' },
        ...spec.spec.workers.map((w): RunComponent => ({ kind: 'worker', name: w.name })),
        ...spec.spec.apps.map((a): RunComponent => ({ kind: 'app', name: a.name })),
      ];
    case 'kernel':
    case 'gateway':
    case 'mcp':
      return [{ kind: target }];
    case 'worker':
    case 'app': {
      // Only a declared name: an unknown one is refused below, before it can
      // name a lock file.
      const declared = target === 'worker' ? spec.spec.workers : spec.spec.apps;
      return declared.some((c) => c.name === name) ? [{ kind: target, name }] : [];
    }
    default:
      return [];
  }
}

async function runTarget(
  target: RunTarget,
  name: string | undefined,
  dir: string,
  spec: StackSpec,
  opts: { allowWrite?: boolean } = {},
): Promise<Stoppable[]> {
  try {
    acquireRunLocks(dir, lockedComponents(target, name, spec));
    switch (target) {
      case 'all':
        return await runAll(dir, spec);

      case 'kernel': {
        const kernel = await runKernel(dir, spec);
        process.stderr.write(`\n${theme.ok('Kernel running.')} ${stopHint()}\n`);
        return [{ label: 'kernel', stop: () => kernel.stop() }];
      }

      case 'gateway': {
        const gateway = await runGateway(dir, spec);
        process.stderr.write(`\n${theme.ok('Gateway running.')} ${stopHint()}\n`);
        return [{ label: 'gateway', stop: () => stopGateway(gateway) }];
      }

      case 'mcp': {
        const mcp = await runMcp(dir, spec, undefined, { allowWrite: opts.allowWrite });
        process.stderr.write(`\n${theme.ok('MCP server running.')} ${stopHint()}\n`);
        return [{ label: 'mcp', stop: () => mcp.stop() }];
      }

      case 'worker': {
        if (!name) die('`mdk run worker` requires a worker <name> (see spec.workers in mdk.yaml).');
        const worker = spec.spec.workers.find((w) => w.name === name);
        if (!worker) {
          const known = spec.spec.workers.map((w) => w.name).join(', ') || '(none)';
          die(`No worker named "${name}" in mdk.yaml. Known workers: ${known}.`);
        }
        const handle = await runWorker(dir, worker, undefined, { spec });
        process.stderr.write(`\n${theme.ok('Worker running.')} ${stopHint()}\n`);
        return [{ label: `worker ${worker.name}`, stop: () => handle.stop() }];
      }

      case 'app': {
        if (!name) die('`mdk run app` requires an app <name> (see spec.apps in mdk.yaml).');
        const app = spec.spec.apps.find((a) => a.name === name);
        if (!app) {
          const known = spec.spec.apps.map((a) => a.name).join(', ') || '(none)';
          die(`No app named "${name}" in mdk.yaml. Known apps: ${known}.`);
        }
        const handle = await runApp(dir, app, spec);
        process.stderr.write(`\n${theme.ok('App running.')} ${stopHint()}\n`);
        // The Gateway mounts the apps mdk.yaml lists when it starts; one that
        // started before the app was added answers 404 for it. A spec unchanged
        // since then already listed the app, so there is nothing to say.
        const gatewayPid = lockHolder(dir, { kind: 'gateway' });
        if (gatewayPid !== null && gatewayPid !== process.pid && specChangedSinceGatewayStarted(dir)) {
          process.stderr.write(gatewayRestartWarning(app.name, app.mount ?? `/apps/${app.name}`, gatewayPid));
        }
        return [{ label: `app ${app.name}`, stop: () => handle.stop() }];
      }

      case 'dashboard': {
        const dashboardDir = findDashboardDir(dir, name);
        if (!dashboardDir) {
          if (name !== undefined) {
            const known = dashboardNames(dir).join(', ') || '(none)';
            die(
              `No dashboard named "${name}" under ${resolve(dir, DIRS.apps)}. Known dashboards: ${known}. ` +
                `Scaffold it with ${theme.cmd(`mdk create dashboard ${name}`)}`,
            );
          }
          die(
            `No dashboard app found under ${resolve(dir)}. Scaffold one first: ${theme.cmd('mdk create dashboard')}`,
          );
        }
        // A project can hold several dashboards, and with no name one of them
        // is picked by convention — so say which, rather than leave the user to
        // guess from the dev server's output.
        process.stderr.write(
          `${theme.muted('Dashboard:')} ${relative(resolve(dir), dashboardDir) || dashboardDir}\n`,
        );
        const stale = staleDashboardWarning(resolve(dir), dashboardDir);
        if (stale) process.stderr.write(`${theme.warn('warning')}: ${stale}\n`);
        // Installed apps are found here, from mdk.yaml, and handed to the
        // dashboard: it serves their UIs itself, so no Gateway is involved.
        const apps = describeDashboardApps(dir, spec.spec.apps ?? []);
        if (apps.length) {
          process.stderr.write(`${theme.muted('Apps:')} ${apps.map((a) => `${a.displayName} (${a.name})`).join(', ')}\n`);
        }
        const handle = await runDashboard(dashboardDir, apps);
        process.stderr.write(
          `\n${theme.ok('Dashboard running.')} ${stopHint()}\n`,
        );
        void handle.crashed.then((how) => die(`The dashboard dev server exited with ${how}.`));
        return [{ label: 'dashboard', stop: () => handle.stop() }];
      }
    }
  } catch (error) {
    die(failureText(error));
  }
}

/** `--dir x --file y` as the user passed them, for the follow-up commands a message suggests. */
function followUp(opts: { dir: string; file?: string }): (verb: string) => string {
  const flags = [opts.dir !== '.' && `--dir ${opts.dir}`, opts.file && `--file ${opts.file}`].filter(Boolean).join(' ');
  return (verb) => theme.cmd(`mdk ${verb}${flags ? ` ${flags}` : ''}`);
}

/** `pid 123, up 5m 2s, 0 restarts` */
function describeProcess(proc: Pm2Process): string {
  const parts = [proc.pid !== null ? `pid ${proc.pid}` : proc.status];
  if (proc.uptimeMs !== null) parts.push(`up ${formatUptime(proc.uptimeMs)}`);
  parts.push(`${proc.restarts} restart${proc.restarts === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/**
 * Hands this command, without `--detach`, to PM2 as one process for this project, and returns once it logs that it is
 * running. A run that dies first is removed from PM2 again, and the end of its log is printed.
 */
async function detach(target: RunTarget, name: string | undefined, opts: RunOptions, spec: StackSpec): Promise<void> {
  if (!findPm2()) die(`--detach runs the stack under PM2, which is not on the PATH. Install it: ${theme.cmd(PM2_INSTALL)}`);

  // Refused here, before the name reaches a PM2 process name and the files named after it.
  if (target === 'worker' || target === 'app') {
    const declared = target === 'worker' ? spec.spec.workers : spec.spec.apps;
    if (!name) die(`\`mdk run ${target}\` requires a ${target} <name> (see spec.${target}s in mdk.yaml).`);
    if (!declared.some((c) => c.name === name)) {
      const known = declared.map((c) => c.name).join(', ') || '(none)';
      die(`No ${target} named "${name}" in mdk.yaml. Known ${target}s: ${known}.`);
    }
  }

  for (const component of lockedComponents(target, name, spec)) {
    const pid = lockHolder(opts.dir, component);
    if (pid !== null) {
      const what = component.name ? `${component.kind} "${component.name}"` : `The ${component.kind}`;
      die(`${what} is already running for this project (pid ${pid}). Stop it first: \`mdk stop\`.`);
    }
  }

  const processName = pm2ProcessName(opts.dir, spec.metadata.name, target, name);
  const logFile = pm2LogFile(opts.dir, processName);
  try {
    const previous = findProcess(opts.dir, processName);
    if (previous?.status === 'online' || previous?.status === 'launching') {
      die(`${processName} is already running under PM2 (pid ${previous.pid}). Stop it first: \`mdk stop\`.`);
    }
    // A stopped or errored entry left from an earlier run: start afresh, with the config written below.
    if (previous) pm2Delete(processName);

    const config = writeEcosystem(opts.dir, {
      name: processName,
      // PM2 runs the script itself, so a symlinked `mdk` bin becomes the module it points at.
      script: realpathSync(process.argv[1]!),
      args: process.argv.slice(2).filter((arg) => arg !== '--detach'),
      cwd: process.cwd(),
      logFile,
    });
    const offset = logOffset(logFile);

    // From here on PM2 may hold the process, so every failure (PM2 cannot be asked while it boots, say) removes it
    // again: a `--detach` that exits 1 must not leave a stack running, or retrying, behind it.
    let ready: ReadyOutcome;
    try {
      pm2Start(config);
      ready = await waitUntilReady(opts.dir, processName, logFile, offset, 0);
    } catch (error) {
      ready = { ok: false, reason: error instanceof Error ? error.message : String(error), log: readLogSince(logFile, offset) };
    }
    if (!ready.ok) {
      let leftover = '';
      try {
        pm2Delete(processName);
      } catch (error) {
        // Gone already, or PM2 cannot be reached: say how to make sure.
        leftover = `\nIt may still be under PM2; remove it with ${theme.cmd(`pm2 delete ${processName}`)} ` +
          `(${error instanceof Error ? error.message.split('\n')[0] : String(error)}).`;
      }
      die(`The background run did not start: ${ready.reason}. ${logFile}:\n${tail(ready.log)}${leftover}`);
    }

    const cmd = followUp(opts);
    process.stderr.write(
      `${tick} Running under PM2 as ${theme.value(processName)} ${theme.muted(`(${describeProcess(ready.process)})`)}\n` +
        `  ${theme.muted('log')} ${theme.value(logFile)}\n` +
        `  Check it: ${cmd('status')}. Restart it: ${cmd('restart')}. Stop it: ${cmd('stop')}\n`,
    );
  } catch (error) {
    die(error instanceof Error ? error.message : String(error));
  }
}

// Group C — Run & manage
export function registerRun(program: Command): void {
  program
    .command('run')
    .argument('[target]', `What to start: ${TARGETS.join(' | ')} (default: all)`)
    .argument('[name]', `The worker, app or dashboard to start (${andList(NAMED_TARGETS)} targets only)`)
    .summary('Start the stack, or one component of it')
    .description(
      'Start the Kernel, workers, app runtimes and Gateway from mdk.yaml (target all), or one component. ' +
        'mcp and dashboard are never part of all; start them on their own. Runs in the foreground (Ctrl+C stops it), ' +
        'or in the background under PM2 with --detach (`mdk stop` stops it, `mdk restart` restarts it).',
    )
    .option('-d, --dir <path>', 'Project directory containing mdk.yaml', '.')
    .option('-f, --file <path>', 'Run this spec instead of <dir>/mdk.yaml, with its own state under .mdk/stacks/<name>/')
    .option('--detach', 'Run in the background under PM2 (npm install -g pm2), logging to .mdk/logs/', false)
    .option('--allow-write', 'mcp: expose write tools (hidden by default; or set spec.mcp.allowWrite)', false)
    .addHelpText(
      'after',
      examples(
        'mdk run',
        'mdk run kernel',
        'mdk run worker rig',
        'mdk run app ops-center',
        'mdk run dashboard ops-ui',
        'mdk run gateway --dir ./my-stack',
        'mdk run --detach && mdk status --wait',
        'mdk run --file mdk.mock.yaml',
      ),
    )
    .action(async (target: string | undefined, name: string | undefined, opts: RunOptions) => {
      useStackFile(opts.file);

      if (target && !TARGETS.includes(target as RunTarget)) {
        die(`Unknown target "${target}". Use one of: ${TARGETS.join(' | ')}.`);
      }

      const resolvedTarget = (target as RunTarget | undefined) ?? 'all';
      if (name !== undefined && !NAMED_TARGETS.includes(resolvedTarget)) {
        die(`\`mdk run ${resolvedTarget}\` takes no name (got "${name}"); only ${andList(NAMED_TARGETS)} do.`);
      }
      // A dashboard name becomes a path segment under apps/ (unlike a worker or
      // app name, which is looked up in mdk.yaml), so it is checked here,
      // before it can reach a join.
      if (resolvedTarget === 'dashboard' && name !== undefined && !isValidName(name)) {
        die(`Invalid dashboard name "${name}". Use lowercase letters, digits, '.', '_' or '-'.`);
      }

      // The runtime packages declare `engines.node >=24`; say so up front rather
      // than through an obscure crash in a component once it is booting.
      const nodeWarning = nodeVersionWarning('the stack may fail to start');
      if (nodeWarning) process.stderr.write(`${theme.warn('warning')}: ${nodeWarning}\n`);

      const spec = loadSpecOrDie(opts.dir);

      // A Kernel booted on a policy that binds nobody cannot be handed one in
      // place, so the first run of a fresh stack is refused here, with the fix.
      if (resolvedTarget === 'all' || resolvedTarget === 'kernel') {
        const refusal = policyRefusal(spec);
        if (refusal) die(refusal);
      }

      if (opts.detach) {
        if (resolvedTarget === 'dashboard') die('`mdk run dashboard` runs in the foreground only; drop --detach.');
        await detach(resolvedTarget, name, opts, spec);
        return;
      }

      // No explicit target: boot everything together. Components can always be
      // run separately instead — `mdk run kernel` / `gateway` / `worker <name>`
      // — that choice is just which command(s) you type, not a spec setting.
      markPm2Run(opts.dir);
      const running = await runTarget(resolvedTarget, name, opts.dir, spec, { allowWrite: opts.allowWrite });

      // Registered only once everything is up: a boot that fails exits on its
      // own, and until then the default signal behavior is the right one.
      installShutdown(running);
    });
}

/** The Gateway port mdk.yaml names, or undefined when the spec does not load. */
function gatewayPort(dir: string): number | undefined {
  try {
    return loadStackSpec(dir).spec.gateway.port;
  } catch {
    return undefined;
  }
}

export function registerStop(program: Command): void {
  program
    .command('stop')
    .summary('Stop what mdk run started for this project')
    .description(
      'Stop this project\'s stack, however it runs: a `mdk run --detach` is removed from PM2 (pm2 delete), and any ' +
        'other process holding a run lock under .mdk/run/ (a foreground `mdk run`, or one component of it) gets ' +
        'SIGTERM, once it is confirmed to be the process that took the lock (its start time matches the one the lock ' +
        'records). A lock whose pid now belongs to another process is removed, not signalled; one that cannot be confirmed ' +
        'is reported and left alone. Either way the stack shuts down in reverse boot order, and this waits until each process has exited ' +
        'and the Gateway port is free. `mdk run dashboard` holds no lock and is left running.',
    )
    .option('-d, --dir <path>', 'Project directory containing mdk.yaml', '.')
    .option('-f, --file <path>', 'Stop the stack run from this spec instead of <dir>/mdk.yaml')
    .addHelpText('after', examples('mdk stop', 'mdk stop --file mdk.mock.yaml'))
    .action(async (opts: { dir: string; file?: string }) => {
      useStackFile(opts.file);
      let detached: Pm2Process[] = [];
      let discovery: string | null = null;
      try {
        detached = projectProcesses(opts.dir);
      } catch (error) {
        discovery = error instanceof Error ? error.message : String(error);
      }
      // Only a process verified to be the one that took the lock is signalled: its
      // start time matches the lock's, or, for a lock written without one, its
      // command line is `mdk` and its working directory is this project's. A pid
      // the OS gave to a later process is a stale lock.
      const running = new Map<number, string[]>();
      const unverified = new Map<number, string[]>();
      const lockFiles = new Map<number, string[]>();
      for (const entry of inspectRunLocks(opts.dir)) {
        if (entry.state === 'live' || entry.state === 'unverified') {
          const into = entry.state === 'live' ? running : unverified;
          into.set(entry.pid, [...(into.get(entry.pid) ?? []), entry.name]);
          lockFiles.set(entry.pid, [...(lockFiles.get(entry.pid) ?? []), entry.file]);
        } else if (entry.state === 'reused') {
          // Nothing is signalled either way: the process that took the lock is gone.
          const removed = removeStaleLock(entry, opts.dir);
          process.stderr.write(
            removed
              ? `${theme.warn('!')} Removed a stale lock: ${entry.name} ${theme.muted(`(pid ${entry.pid})`)}. The process that took ` +
                  `it has exited and its pid now belongs to another process, which was left alone (${entry.file}).\n`
              : `${theme.warn('!')} Stale lock for ${entry.name} ${theme.muted(`(pid ${entry.pid})`)} was left in place: another ` +
                  `mdk command was replacing it, or a newer run took it over while this one read it (${entry.file}).\n`,
          );
        }
      }
      const owners = pm2Owners(opts.dir);
      if (discovery) {
        process.stderr.write(`${theme.warn('!')} ${discovery}\n`);
        process.exitCode = 1;
      }
      if (detached.length === 0 && running.size === 0 && unverified.size === 0) {
        if (!discovery) process.stderr.write(`${theme.muted('Nothing is running for this project.')}\n`);
        return;
      }
      // Waited for only when a process this stops served it: a port held by something else is not ours to wait for.
      let stoppedGateway = false;
      const servesGateway = (locks: string[]): boolean => locks.includes('gateway');

      // Detached: PM2 stops the process (SIGINT, or its 'shutdown' message on Windows) and returns once it exited.
      for (const proc of detached) {
        const locks = proc.pid !== null ? running.get(proc.pid) ?? unverified.get(proc.pid) ?? [] : [];
        if (proc.pid !== null) {
          running.delete(proc.pid);
          unverified.delete(proc.pid);
        }
        try {
          pm2Delete(proc.name);
          if (servesGateway(locks)) stoppedGateway = true;
          const what = locks.length ? `${locks.join(', ')} ` : '';
          process.stderr.write(
            `${tick} Stopped ${what}${theme.muted(`(PM2 ${proc.name}${proc.pid !== null ? `, pid ${proc.pid}` : `, was ${proc.status}`})`)}\n`,
          );
        } catch (error) {
          process.stderr.write(`${theme.warn('!')} ${error instanceof Error ? error.message : String(error)}\n`);
          process.exitCode = 1;
        }
      }

      // A run PM2 owns that PM2 did not list (PM2 not on this PATH, or it could not be asked) is left alone: a signal
      // from anyone but PM2 is a crash to PM2, which starts it again.
      for (const [pid, locks] of [...running, ...unverified]) {
        const name = owners.get(pid);
        if (name === undefined) continue;
        running.delete(pid);
        unverified.delete(pid);
        const why = discovery ?? (findPm2() ? 'PM2 does not list it' : 'pm2 is not on this PATH');
        process.stderr.write(
          `${theme.warn('!')} Not stopped: ${locks.join(', ')} ${theme.muted(`(pid ${pid})`)} runs under PM2 as ${name}, ` +
            `and ${why}. Stop it through PM2: ${theme.cmd(`pm2 delete ${name}`)}\n`,
        );
        process.exitCode = 1;
      }

      // A live pid that cannot be shown to be the lock's process is left alone.
      for (const [pid, locks] of unverified) {
        process.stderr.write(
          `${theme.warn('!')} Not stopped: ${locks.join(', ')} ${theme.muted(`(pid ${pid})`)}. mdk cannot confirm pid ${pid} is the ` +
            'process that took the lock (the lock records no start time and the process cannot be shown to be an mdk command ' +
            'for this project, or the live start time cannot be read), and the pid may ' +
            'have been reused. If it is your mdk run, stop it yourself (Ctrl+C, or end that process); if not, remove ' +
            `${(lockFiles.get(pid) ?? []).map((f) => theme.value(f)).join(', ')}.\n`,
        );
        process.exitCode = 1;
      }

      // Foreground: SIGTERM to each process verified to hold a lock.
      for (const pid of running.keys()) {
        try {
          process.kill(pid, 'SIGTERM');
        } catch {
          /* exited meanwhile */
        }
      }
      const deadline = Date.now() + STOP_TIMEOUT_MS;
      while ([...running.keys()].some(isAlive) && Date.now() < deadline) await sleep(100);

      for (const [pid, locks] of running) {
        const what = `${locks.join(', ')} ${theme.muted(`(pid ${pid})`)}`;
        if (isAlive(pid)) {
          process.stderr.write(`${theme.warn('!')} Still running: ${what}\n`);
          process.exitCode = 1;
        } else {
          process.stderr.write(`${tick} Stopped ${what}\n`);
          if (servesGateway(locks)) stoppedGateway = true;
        }
      }

      // The run has exited, but a listener it left (or a child still closing) can hold the port a little longer.
      const port = stoppedGateway ? gatewayPort(opts.dir) : undefined;
      if (port !== undefined) {
        const portDeadline = Date.now() + STOP_TIMEOUT_MS;
        while (!(await isPortFree(port)) && Date.now() < portDeadline) await sleep(100);
        if (!(await isPortFree(port))) {
          process.stderr.write(`${theme.warn('!')} The Gateway port ${port} is still in use.\n`);
          process.exitCode = 1;
        }
      }
    });
}

export function registerRestart(program: Command): void {
  program
    .command('restart')
    .summary('Restart a stack started with mdk run --detach')
    .description(
      'Restart this project\'s `mdk run --detach` processes with pm2 restart: each stops in reverse boot order and ' +
        'boots again from mdk.yaml, with the same workers and apps. Returns once each logs that it is running. A ' +
        'foreground `mdk run` is not restarted: stop it and start it again.',
    )
    .option('-d, --dir <path>', 'Project directory containing mdk.yaml', '.')
    .option('-f, --file <path>', 'Restart the stack run from this spec instead of <dir>/mdk.yaml')
    .addHelpText('after', examples('mdk restart', 'mdk restart --file mdk.mock.yaml'))
    .action(async (opts: { dir: string; file?: string }) => {
      useStackFile(opts.file);
      const cmd = followUp(opts);
      if (!findPm2()) die(`mdk restart restarts a stack PM2 runs, and PM2 is not on the PATH. Install it: ${theme.cmd(PM2_INSTALL)}`);
      let detached: Pm2Process[] = [];
      try {
        detached = projectProcesses(opts.dir);
      } catch (error) {
        die(error instanceof Error ? error.message : String(error));
      }
      if (detached.length === 0) {
        const owned = [...pm2Owners(opts.dir)];
        if (owned.length) {
          die(
            `${owned.map(([pid, n]) => `${n} (pid ${pid})`).join(', ')} runs under PM2, which does not list it. ` +
              `Restart it through PM2: ${theme.cmd(`pm2 restart ${owned[0]![1]}`)}`,
          );
        }
        const running = [...runningComponents(opts.dir).keys()];
        if (running.length) {
          die(
            `This project's stack runs in the foreground (pid ${running.join(', ')}), and \`mdk restart\` restarts ` +
              `only one started with \`mdk run --detach\`. Stop it (Ctrl+C or ${cmd('stop')}) and start it again.`,
          );
        }
        die(`Nothing is running in the background for this project. Start it: ${cmd('run --detach')}`);
      }

      for (const proc of detached) {
        const logFile = proc.logFile ?? pm2LogFile(opts.dir, proc.name);
        try {
          const offset = logOffset(logFile);
          pm2Restart(proc.name);
          const restarts = findProcess(opts.dir, proc.name)?.restarts ?? proc.restarts + 1;
          const ready = await waitUntilReady(opts.dir, proc.name, logFile, offset, restarts);
          if (!ready.ok) die(`${proc.name} did not come back: ${ready.reason}. ${logFile}:\n${tail(ready.log)}`);
          process.stderr.write(`${tick} Restarted ${theme.value(proc.name)} ${theme.muted(`(${describeProcess(ready.process)})`)}\n`);
        } catch (error) {
          die(error instanceof Error ? error.message : String(error));
        }
      }
    });
}
