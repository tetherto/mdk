import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const listUsersMock = vi.fn();
vi.mock('../../src/lib/identity-kernel.js', () => ({ listUsers: listUsersMock }));

const { runLockFile } = await import('../../src/lib/run-lock.js');
const { dashboardStep, firstUserHint, gatewayRestartWarning, projectState, runAppStep, runWorkerStep, specChangedSinceGatewayStarted } = await import(
  '../../src/lib/next-steps.js'
);

const strip = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');
const dirs: string[] = [];
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mdk-next-steps-'));
  dirs.push(dir);
  return dir;
}
function hold(dir: string, kind: 'kernel' | 'gateway'): void {
  const file = runLockFile(dir, { kind });
  mkdirSync(dirname(file), { recursive: true });
  // The parent process is alive and is not this one, like a stack started in another terminal.
  writeFileSync(file, String(process.ppid));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  listUsersMock.mockReset();
});

describe('next steps follow the project state', () => {
  it('with nothing running: mdk run, never a lone worker that needs the Kernel', () => {
    const state = projectState(project());
    expect(state).toEqual({ kernelRunning: false, gatewayPid: null, hasDashboard: false });
    expect(strip(runWorkerStep('w1', state))).toMatch(/^Run it: mdk run/);
    expect(strip(runWorkerStep('w1', state))).not.toContain('mdk run worker');
    expect(strip(runAppStep('ops', state))).toBe('Run it: mdk run');
  });

  it('with the stack running: a worker can join the Kernel, an app needs a Gateway restart', () => {
    const dir = project();
    hold(dir, 'kernel');
    hold(dir, 'gateway');
    const state = projectState(dir);
    expect(state.kernelRunning).toBe(true);
    expect(state.gatewayPid).toBe(process.ppid);
    expect(strip(runWorkerStep('w1', state))).toContain('mdk run worker w1');
    expect(strip(runAppStep('ops', state))).toMatch(/answers 404 .* mdk stop, then mdk run/);
  });

  // `mdk run` takes the Kernel's lock, so it refuses while `mdk run kernel` holds it.
  it('with only the Kernel running: the app and the Gateway beside it, never a bare mdk run', () => {
    const dir = project();
    hold(dir, 'kernel');
    const step = strip(runAppStep('ops', projectState(dir)));
    expect(step).toMatch(/^Run it beside the running Kernel: mdk run app ops and mdk run gateway/);
    expect(step).toContain('mdk stop, then mdk run');
    expect(step).not.toMatch(/^Run it: mdk run$/);
  });

  it('suggests creating a dashboard before running one', () => {
    expect(strip(dashboardStep({ kernelRunning: false, gatewayPid: null, hasDashboard: false }))).toMatch(/^mdk create dashboard, then mdk run dashboard/);
    expect(strip(dashboardStep({ kernelRunning: false, gatewayPid: null, hasDashboard: true }))).toMatch(/^mdk run dashboard/);
  });

  it('names the mount and the restart in the Gateway warning', () => {
    expect(strip(gatewayRestartWarning('ops', '/apps/ops', 42))).toMatch(/mdk\.yaml changed after the Gateway \(pid 42\).*\/apps\/ops answers 404.*mdk stop, then mdk run/);
  });

  // The Gateway reads its apps from mdk.yaml when it takes its lock: a spec
  // unchanged since then already listed every app it serves.
  it('tells whether mdk.yaml changed after the Gateway started', () => {
    const dir = project();
    writeFileSync(join(dir, 'mdk.yaml'), 'kind: Stack\n');
    hold(dir, 'gateway');
    const lock = runLockFile(dir, { kind: 'gateway' });
    const spec = join(dir, 'mdk.yaml');
    utimesSync(spec, new Date(1_000_000), new Date(1_000_000));
    utimesSync(lock, new Date(2_000_000), new Date(2_000_000));
    expect(specChangedSinceGatewayStarted(dir), 'app declared before the Gateway started').toBe(false);
    utimesSync(spec, new Date(3_000_000), new Date(3_000_000));
    expect(specChangedSinceGatewayStarted(dir), 'mdk.yaml edited afterwards').toBe(true);
    rmSync(lock);
    expect(specChangedSinceGatewayStarted(dir), 'an unreadable time still warns').toBe(true);
  });
});

describe('firstUserHint', () => {
  it('asks for the first operator only when the Kernel holds no users', async () => {
    listUsersMock.mockResolvedValueOnce({ ok: true, value: { users: [] } });
    expect(strip(await firstUserHint('.'))).toContain('mdk user add <name> --admin');

    listUsersMock.mockResolvedValueOnce({ ok: true, value: { users: [{ name: 'alice' }] } });
    expect(await firstUserHint('.')).toBe('');

    listUsersMock.mockResolvedValueOnce({ ok: false, message: 'Kernel is down' });
    expect(await firstUserHint('.')).toBe('');

    listUsersMock.mockRejectedValueOnce(new Error('boom'));
    expect(await firstUserHint('.')).toBe('');
  });

  it('gives up quietly when the Kernel does not answer in time', async () => {
    listUsersMock.mockReturnValueOnce(new Promise(() => {}));
    const started = Date.now();
    expect(await firstUserHint('.', 50)).toBe('');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
