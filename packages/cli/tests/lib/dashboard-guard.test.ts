import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Real processes: the guard is preloaded into a Node process the way
// runDashboard's NODE_OPTIONS does on Windows, and must exit once the process
// named in MDK_DASHBOARD_PARENT_PID is gone. The probe it uses (signal 0) works
// the same on every platform, so this runs everywhere.
const guard = pathToFileURL(join(import.meta.dirname, '..', '..', 'src', 'lib', 'dashboard-guard.ts')).href;
const idle = ['-e', 'setInterval(() => {}, 1 << 30)'];

const started: ChildProcess[] = [];
afterEach(() => {
  for (const p of started.splice(0)) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
});

function node(args: string[], env: NodeJS.ProcessEnv = {}): ChildProcess {
  const p = spawn(process.execPath, args, { stdio: 'ignore', env: { ...process.env, ...env } });
  started.push(p);
  return p;
}

const exited = (p: ChildProcess, ms: number): Promise<boolean> =>
  Promise.race([once(p, 'exit').then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

describe('dashboard-guard', () => {
  it('exits once the CLI that started it is gone, and not before', async () => {
    const cli = node(idle);
    await once(cli, 'spawn');
    const guarded = node([`--import=${guard}`, ...idle], { MDK_DASHBOARD_PARENT_PID: String(cli.pid) });
    await once(guarded, 'spawn');

    expect(await exited(guarded, 2500), 'stays up while the CLI is alive').toBe(false);
    cli.kill('SIGKILL');
    await once(cli, 'exit');
    expect(await exited(guarded, 5000), 'exits once the CLI is gone').toBe(true);
    expect(guarded.exitCode).toBe(0);
  }, 15_000);

  it.each([['unset', undefined], ['not a pid', 'nope'], ['zero', '0']])(
    'does nothing when the parent pid is %s',
    async (_label, pid) => {
      const guarded = node([`--import=${guard}`, ...idle], { MDK_DASHBOARD_PARENT_PID: pid });
      await once(guarded, 'spawn');
      expect(await exited(guarded, 1500)).toBe(false);
    },
    10_000,
  );
});
