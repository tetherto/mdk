import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseDocument } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLI, cliRunner, env, freePort, grantE2eAccess, projectDir } from './helpers.js';
import { findPm2 } from '../../src/lib/pm2.js';

// What a site and a CI job run: `mdk run --detach` under PM2, `mdk status`, `mdk restart` and `mdk stop`, for the
// project's mdk.yaml, a second spec beside it with --file, and a second project whose stack has the same name.
// A foreground `mdk run` is stopped the same way. Needs `pm2` on the PATH (npm install -g pm2).

const PROJECT = projectDir('detach');
const OTHER = projectDir('detach-other');
const run = cliRunner(PROJECT);
const mdk = (...args: string[]) => run(args);
const other = cliRunner(OTHER);
const MOCK = join(PROJECT, 'mdk.mock.yaml');
const WAIT_MS = 180_000;
let gatewayPort = 0;
let mockGatewayPort = 0;
let otherGatewayPort = 0;

const refused = (port: number): Promise<boolean> =>
  fetch(`http://127.0.0.1:${port}/`).then(
    () => false,
    () => true,
  );

/** The PM2 log of a run, from the path `mdk run --detach` printed. */
const logOf = (stderr: string): string => readFileSync(/log (\S+\.log)/.exec(stderr)![1]!, 'utf8');

describe.skipIf(!findPm2())('a stack run under PM2', () => {
  let started = '';

  beforeAll(async () => {
    for (const dir of [PROJECT, OTHER]) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
    }
    const ports = await Promise.all(Array.from({ length: 6 }, () => freePort()));
    [gatewayPort, mockGatewayPort, otherGatewayPort] = [ports[1]!, ports[3]!, ports[5]!];
    const spec = (name: string, kernel: number, gw: number): string =>
      ['apiVersion: mdk/v1', 'kind: Stack', 'metadata:', `  name: ${name}`, 'spec:', `  kernel: { port: ${kernel} }`, `  gateway: { port: ${gw} }`, '  workers: []', '  apps: []', ''].join('\n');

    writeFileSync(join(PROJECT, 'mdk.yaml'), spec('e2e', ports[0]!, gatewayPort));
    expect(mdk('create', 'worker', 'rig', '--no-install').status).toBe(0);
    expect(mdk('create', 'app', 'ops', '--no-install').status).toBe(0);
    mkdirSync(join(PROJECT, 'node_modules'), { recursive: true });
    symlinkSync(join(PROJECT, 'workers', 'rig'), join(PROJECT, 'node_modules', 'rig'));
    symlinkSync(join(PROJECT, 'apps', 'ops'), join(PROJECT, 'node_modules', 'ops'));
    grantE2eAccess(PROJECT, 'ops');
    const rbac = parseDocument(readFileSync(join(PROJECT, 'mdk.yaml'), 'utf8')).getIn(['spec', 'rbac']);

    // The second stack: no workers or apps, the same policy, its own ports.
    const mock = parseDocument(spec('e2e-mock', ports[2]!, mockGatewayPort));
    mock.setIn(['spec', 'rbac'], rbac);
    writeFileSync(MOCK, mock.toString());

    // Another project whose stack has the same name as the first: PM2 must keep the two apart.
    const second = parseDocument(spec('e2e', ports[4]!, otherGatewayPort));
    second.setIn(['spec', 'rbac'], rbac);
    writeFileSync(join(OTHER, 'mdk.yaml'), second.toString());
  });

  afterAll(() => {
    mdk('stop', '--file', MOCK);
    mdk('stop');
    other(['stop']);
    for (const dir of [PROJECT, OTHER]) rmSync(dir, { recursive: true, force: true });
  });

  it('starts with --detach, returning once the stack is running', () => {
    const result = run(['run', '--detach'], WAIT_MS);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toMatch(/Running under PM2 as mdk-e2e-[0-9a-f]{8} \(pid \d+/);
    started = result.stderr;
    expect(logOf(started)).toContain('Stack running.');
  });

  it('reports the PM2 process from a new process with `mdk status`', () => {
    const status = run(['status', '--wait', '100'], WAIT_MS);
    expect(status.status, `${status.stdout}${status.stderr}`).toBe(0);
    expect(status.stdout).toMatch(/Running\s+PM2 mdk-e2e-[0-9a-f]{8}\s+PID \d+, up \S+/);
    expect(status.stdout).toContain('Health: healthy');
  });

  it('refuses a second copy while the first runs', () => {
    const again = mdk('run', '--detach');
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('is already running for this project');
  });

  it('restarts with `mdk restart`, back with the same workers and apps', () => {
    const restarted = run(['restart'], WAIT_MS);
    expect(restarted.status, restarted.stderr).toBe(0);
    expect(restarted.stderr).toMatch(/Restarted mdk-e2e-[0-9a-f]{8} \(pid \d+, up \S+, 1 restart\)/);

    const status = run(['status', '--wait', '100', '-o', 'json'], WAIT_MS);
    expect(status.status, `${status.stdout}${status.stderr}`).toBe(0);
    const report = JSON.parse(status.stdout) as {
      stack: { run: { mode: string; processes: Array<{ restarts: number }> }; workers: { items: Array<{ name: string; registered: boolean }> }; apps: { items: Array<{ name: string; running: boolean }> } };
    };
    expect(report.stack.run.mode).toBe('pm2');
    expect(report.stack.run.processes[0]!.restarts).toBe(1);
    expect(report.stack.workers.items).toEqual([expect.objectContaining({ name: 'rig', registered: true })]);
    expect(report.stack.apps.items).toEqual([expect.objectContaining({ name: 'ops', running: true })]);
  });

  it('runs a second spec beside it with --file, and a second project with the same stack name', () => {
    const mock = run(['run', '--detach', '--file', MOCK], WAIT_MS);
    expect(mock.status, mock.stderr).toBe(0);
    expect(existsSync(join(PROJECT, '.mdk', 'stacks', 'mdk.mock', 'run', 'kernel.pid'))).toBe(true);

    const second = other(['run', '--detach'], WAIT_MS);
    expect(second.status, second.stderr).toBe(0);
    const name = (stderr: string): string => /Running under PM2 as (\S+)/.exec(stderr)![1]!;
    expect(name(second.stderr)).toMatch(/^mdk-e2e-/);
    expect(name(second.stderr)).not.toBe(name(started));
  });

  it('stops each stack on its own with `mdk stop`, in reverse order, leaving its port free', async () => {
    const mock = mdk('stop', '--file', MOCK);
    expect(mock.status, mock.stderr).toBe(0);
    expect(await refused(mockGatewayPort)).toBe(true);
    expect(await refused(gatewayPort)).toBe(false);
    expect(await refused(otherGatewayPort)).toBe(false);

    const second = other(['stop']);
    expect(second.status, second.stderr).toBe(0);
    expect(await refused(otherGatewayPort)).toBe(true);
    expect(await refused(gatewayPort)).toBe(false);

    // Without pm2 on the PATH, `mdk stop` cannot stop the detached stack through PM2, and must not signal it either:
    // PM2 would take that for a crash and start it again.
    const blind = spawnSync(process.execPath, [...CLI, 'stop'], { cwd: PROJECT, env: { ...env, PATH: '' }, encoding: 'utf8' });
    expect(blind.status).toBe(1);
    expect(blind.stderr).toMatch(/Not stopped: app-ops, gateway, kernel, worker-rig \(pid \d+\) runs under PM2 as mdk-e2e-[0-9a-f]{8}/);
    expect(await refused(gatewayPort)).toBe(false);
    expect(mdk('status', '-o', 'json').stdout).toContain('"restarts": 1');

    const main = mdk('stop');
    expect(main.status, main.stderr).toBe(0);
    expect(main.stderr).toMatch(/Stopped app-ops, gateway, kernel, worker-rig \(PM2 mdk-e2e-[0-9a-f]{8}, pid \d+\)/);
    expect(await refused(gatewayPort)).toBe(true);
    const log = logOf(started);
    expect(log.lastIndexOf('Stopping (')).toBeGreaterThan(log.lastIndexOf('Stack running.'));
    expect(log.lastIndexOf('Stopped.')).toBeGreaterThan(log.lastIndexOf('Stopping ('));

    expect(mdk('status').status).toBe(5);
    expect(mdk('stop').stderr).toContain('Nothing is running for this project.');
  });

  it('stops a foreground run the same way', async () => {
    // A file, not a pipe: this process blocks in each `mdk` call below, and a full pipe would stall the run's shutdown.
    const logFile = join(PROJECT, 'foreground.log');
    const out = openSync(logFile, 'w');
    const foreground = spawn(process.execPath, [...CLI, 'run'], { cwd: PROJECT, env, stdio: ['ignore', out, out] });
    closeSync(out);
    const log = (): string => readFileSync(logFile, 'utf8');
    try {
      const deadline = Date.now() + WAIT_MS;
      while (!log().includes('Stack running.') && foreground.exitCode === null && Date.now() < deadline) await sleep(250);
      expect(log()).toContain('Stack running.');

      const status = mdk('status');
      expect(status.stdout).toContain(`foreground, PID ${foreground.pid}`);

      // Asynchronously: the run is this process's child, and a blocked event loop would leave it a zombie that
      // `mdk stop` still sees alive (a shell reaps a real foreground run).
      const stopped = await new Promise<{ code: number | null; stderr: string }>((done) => {
        const child = spawn(process.execPath, [...CLI, 'stop'], { cwd: PROJECT, env, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
        child.once('close', (code) => done({ code, stderr }));
      });
      expect(stopped.code, `${stopped.stderr}\n${log()}`).toBe(0);
      expect(stopped.stderr).toContain(`Stopped app-ops, gateway, kernel, worker-rig (pid ${foreground.pid})`);
      expect(await refused(gatewayPort)).toBe(true);
      expect(log()).toContain('Stopping (SIGTERM)');
      expect(mdk('status').status).toBe(5);
    } finally {
      foreground.kill('SIGKILL');
    }
  });
});
