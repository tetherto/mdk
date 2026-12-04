import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessExitSignal, mockProcessExit } from '../helpers.js';
import type { StatusReport } from '../../src/lib/status.js';

const collectStatusMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/status.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/status.js')>()),
  collectStatus: collectStatusMock,
}));

const { registerStatus } = await import(
  '../../src/commands/inspect.js'
);

function buildProgram(): Command {
  const program = new Command();
  program.exitOverride();
  program.option('-o, --output <fmt>', '', 'table');
  registerStatus(program);
  return program;
}

afterEach(() => {
  vi.clearAllMocks();
  process.exitCode = 0;
});

const PM2_OK = { installed: true, version: '7.1.0', hint: null };
const STOPPED = { mode: 'stopped' as const, processes: [], error: null };

function healthyReport(overrides: Partial<StatusReport> = {}): StatusReport {
  return {
    project: '/proj',
    environment: {
      node: { version: '20.0.0', ok: true, required: '>=20' },
      npm: { version: '11.13.0', ok: true, required: '>=11 <12' },
      packageManager: 'npm',
      git: true,
      spec: { found: true, path: '/proj/mdk.yaml', valid: true, error: null, stack: 'my-stack' },
      dependencies: { ok: true, checked: 1, missing: [] },
      pm2: PM2_OK,
    },
    stack: {
      run: {
        mode: 'pm2',
        processes: [
          { mode: 'pm2', pid: 4141, name: 'mdk-my-stack-1a2b3c4d', status: 'online', uptimeMs: 302_000, restarts: 1, components: ['kernel'] },
        ],
        error: null,
      },
      kernel: { state: 'up', keyFile: '/proj/.mdk/kernel.key', key: 'deadbeefdeadbeef', error: null },
      gateway: { state: 'up', url: 'http://127.0.0.1:3847', error: null },
      workers: {
        checked: true,
        declared: 1,
        registered: 1,
        totalDevices: 1,
        items: [{ name: 'a', declared: true, registered: true, state: 'READY', health: 'OK', devices: 1 }],
      },
      apps: { declared: 1, running: 1, items: [{ name: 'ops', package: '@your-org/mdk-app-ops', version: '1.2.3', mount: '/apps/ops', running: true, pid: 4242 }] },
    },
    health: 'healthy',
    ok: true,
    ...overrides,
  };
}

describe('mdk status', () => {
  it('rejects an unknown --output format with exit code 2', async () => {
    const program = buildProgram();
    mockProcessExit();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(
      program.parseAsync(['node', 'mdk', '--output', 'xml', 'status']),
    ).rejects.toThrow(ProcessExitSignal);
    expect(stderr.mock.calls.join('')).toContain('unknown --output "xml"');
  });

  it('exits 1 and prints the error when collectStatus throws', async () => {
    const program = buildProgram();
    mockProcessExit();
    collectStatusMock.mockRejectedValue(new Error('boom'));
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(program.parseAsync(['node', 'mdk', 'status'])).rejects.toThrow(ProcessExitSignal);
    expect(stderr.mock.calls.join('')).toContain('boom');
  });

  it('prints a healthy table report with exit code 0', async () => {
    collectStatusMock.mockResolvedValue(healthyReport());
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toContain('MDK status');
    expect(out).toContain('my-stack');
    expect(out).toContain('1/1 running');
    expect(out).toMatch(/ops\s+yes\s+4242\s+1\.2\.3\s+\/apps\/ops\s+@your-org\/mdk-app-ops/);
    expect(out).toContain('Health: healthy');
    expect(process.exitCode).toBe(0);
  });

  it('prints JSON when -o json is given', async () => {
    collectStatusMock.mockResolvedValue(healthyReport());
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', '--output', 'json', 'status']);
    const out = stdout.mock.calls.join('');
    expect(() => JSON.parse(out)).not.toThrow();
  });

  it('prints YAML when -o yaml is given', async () => {
    collectStatusMock.mockResolvedValue(healthyReport());
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', '--output', 'yaml', 'status']);
    expect(stdout.mock.calls.join('')).toContain('health: healthy');
  });

  it('exits 4 for a bad environment (invalid spec) even if the stack looks healthy', async () => {
    collectStatusMock.mockResolvedValue(
      healthyReport({
        environment: {
          node: { version: '20.0.0', ok: true, required: '>=20' },
          npm: { version: '11.13.0', ok: true, required: '>=11 <12' },
          packageManager: 'npm',
          git: false,
          spec: { found: false, path: '/proj/mdk.yaml', valid: false, error: 'bad spec', stack: null },
          dependencies: { ok: true, checked: 0, missing: [] },
          pm2: PM2_OK,
        },
      }),
    );
    const program = buildProgram();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    expect(process.exitCode).toBe(4);
  });

  it('exits 5 for a degraded/down stack with a valid environment', async () => {
    collectStatusMock.mockResolvedValue(
      healthyReport({
        health: 'degraded',
        ok: false,
        stack: {
          run: STOPPED,
          kernel: { state: 'up', keyFile: '/proj/.mdk/kernel.key', key: 'deadbeef', error: null },
          gateway: { state: 'down', url: 'http://127.0.0.1:3847', error: 'ERR_MDK_STATUS_TIMEOUT: timed out' },
          workers: {
            checked: true,
            declared: 2,
            registered: 1,
            totalDevices: 1,
            items: [
              { name: 'a', declared: true, registered: true, state: 'READY', health: 'OK', devices: 1 },
              { name: 'b', declared: true, registered: false, state: null, health: null, devices: 0 },
            ],
          },
          apps: { declared: 1, running: 0, items: [{ name: 'ops', package: 'ops', version: null, mount: '/apps/ops', running: false, pid: null }] },
        },
      }),
    );
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    expect(process.exitCode).toBe(5);
    expect(stdout.mock.calls.join('')).toContain('unreachable (ERR_MDK_STATUS_TIMEOUT)');
    expect(stdout.mock.calls.join('')).toMatch(/ops\s+no\s+-\s+-\s+\/apps\/ops\s+ops/);
  });

  it('defaults --output to "table" when no default is configured on the option', async () => {
    collectStatusMock.mockResolvedValue(healthyReport());
    const program = new Command();
    program.exitOverride();
    program.option('-o, --output <fmt>'); // no default — optsWithGlobals().output is undefined
    registerStatus(program);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    expect(stdout.mock.calls.join('')).toContain('MDK status');
  });

  it('reports a down component with no error as "not running", and renders the plural device count and an overall "down" health', async () => {
    collectStatusMock.mockResolvedValue(
      healthyReport({
        health: 'down',
        ok: false,
        stack: {
          run: STOPPED,
          kernel: { state: 'down', keyFile: '/proj/.mdk/kernel.key', key: null, error: null },
          gateway: { state: 'down', url: null, error: 'connection refused, retry later' },
          workers: {
            checked: false,
            declared: 1,
            registered: 2,
            totalDevices: 0,
            items: [
              { name: 'a', declared: true, registered: false, state: null, health: null, devices: 0 },
              { name: 'extra', declared: false, registered: true, state: 'READY', health: 'OK', devices: 1 },
            ],
          },
          apps: { declared: 0, running: 0, items: [] },
        },
      }),
    );
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toContain('not running');
    expect(out).toContain('connection refused, retry later');
    expect(out).toContain('0 devices');
    expect(out).toMatch(/Workers\s+2\/1 registered/);
    expect(out).not.toContain('not checked');
    expect(out).toContain('not in spec');
    expect(out).toContain('Health: down');
    expect(process.exitCode).toBe(5);
  });

  it('shows a Kernel that refused the session as up, says why, and leaves the workers unchecked', async () => {
    const error = 'ERR_CLI_SESSION_EXPIRED: the session ran out. Sign in again with `mdk login`.';
    collectStatusMock.mockResolvedValue(
      healthyReport({
        health: 'degraded',
        ok: false,
        stack: {
          run: {
            mode: 'pm2',
            processes: [
              { mode: 'pm2', pid: 4141, name: 'mdk-my-stack-1a2b3c4d', status: 'online', uptimeMs: 302_000, restarts: 1, components: ['kernel'] },
            ],
            error: null,
          },
          kernel: { state: 'up', keyFile: '/proj/.mdk/kernel.key', key: 'deadbeefdeadbeef', error, refused: true },
          gateway: { state: 'up', url: 'http://127.0.0.1:3847', error: null },
          workers: {
            checked: false,
            declared: 1,
            registered: 0,
            totalDevices: 0,
            items: [{ name: 'a', declared: true, registered: false, state: null, health: null, devices: 0 }],
          },
          apps: { declared: 0, running: 0, items: [] },
        },
      }),
    );
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/Kernel\s+up\s+deadbeefdeadbeef\n\s+ERR_CLI_SESSION_EXPIRED: the session ran out\. Sign in again with `mdk login`\.\n/);
    expect(out).not.toContain('unreachable');
    expect(out).toMatch(/Workers\s+not checked/);
    expect(out).toMatch(/\n\s+a\s+-\s+-\s+-\s+0/);
    expect(out).toContain('Health: degraded');
    expect(process.exitCode).toBe(5);
  });

  it('exits 1 with a stringified message when collectStatus rejects a non-Error value', async () => {
    const program = buildProgram();
    mockProcessExit();
    collectStatusMock.mockRejectedValue('a plain string failure');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(program.parseAsync(['node', 'mdk', 'status'])).rejects.toThrow(ProcessExitSignal);
    expect(stderr.mock.calls.join('')).toContain('a plain string failure');
  });

  it('renders a spec error and missing-dependency lines in the table', async () => {
    collectStatusMock.mockResolvedValue(
      healthyReport({
        environment: {
          node: { version: '18.0.0', ok: false, required: '>=20' },
          npm: { version: '11.13.0', ok: true, required: '>=11 <12' },
          packageManager: 'npm',
          git: false,
          spec: { found: true, path: '/proj/mdk.yaml', valid: false, error: 'line1\nline2', stack: null },
          dependencies: { ok: false, checked: 2, missing: ['left-pad'] },
          pm2: PM2_OK,
        },
      }),
    );
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toContain('line1');
    expect(out).toContain('line2');
    expect(out).toContain('not installed: left-pad');
    expect(process.exitCode).toBe(4);
  });

  it('exits 4 and prints the fix for an npm outside engines', async () => {
    const report = healthyReport();
    report.environment.npm = { version: '12.0.0', ok: false, required: '>=11 <12' };
    collectStatusMock.mockResolvedValue(report);
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/npm\s+v12\.0\.0\s+need >=11 <12/);
    expect(out).toContain('fix: npm install -g "npm@>=11 <12"');
    expect(process.exitCode).toBe(4);
  });

  it('shows the PM2 process running the stack, and PM2 among the environment checks', async () => {
    collectStatusMock.mockResolvedValue(healthyReport());
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/Running\s+PM2 mdk-my-stack-1a2b3c4d\s+PID 4141, up 5m 2s, 1 restart\b/);
    expect(out).toMatch(/PM2\s+7\.1\.0\s+ok/);
    expect(process.exitCode).toBe(0);
  });

  it('shows a foreground run by its pid, and a missing PM2 as a hint that does not fail the check', async () => {
    const report = healthyReport();
    report.environment.pm2 = { installed: false, version: null, hint: 'needed for mdk run --detach: npm install -g pm2' };
    report.stack.run = {
      mode: 'foreground',
      processes: [{ mode: 'foreground', pid: 777, name: null, status: null, uptimeMs: null, restarts: null, components: ['kernel'] }],
      error: null,
    };
    collectStatusMock.mockResolvedValue(report);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toContain('foreground, PID 777');
    expect(out).toMatch(/PM2\s+not found\s+needed for mdk run --detach: npm install -g pm2/);
    expect(process.exitCode).toBe(0);
  });

  it('shows a run PM2 owns but could not be asked about, with the reason', async () => {
    const report = healthyReport();
    report.stack.run = {
      mode: 'pm2',
      processes: [{ mode: 'pm2', pid: 4141, name: 'mdk-my-stack-1a2b3c4d', status: null, uptimeMs: null, restarts: null, components: ['kernel'] }],
      error: 'Could not ask PM2 for its processes: pm2 jlist exited 1',
    };
    collectStatusMock.mockResolvedValue(report);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/Running\s+PM2 mdk-my-stack-1a2b3c4d\s+PID 4141\n/);
    expect(out).toContain('Could not ask PM2 for its processes: pm2 jlist exited 1');
  });

  it('lists a stopped PM2 entry left from an earlier run apart from the run, not as running', async () => {
    const report = healthyReport();
    report.stack.run = {
      mode: 'stopped',
      processes: [{ mode: 'pm2', pid: null, name: 'mdk-my-stack-1a2b3c4d', status: 'stopped', uptimeMs: null, restarts: 3, components: [] }],
      error: null,
    };
    collectStatusMock.mockResolvedValue(report);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'status']);
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/Running\s+not running/);
    expect(out).toMatch(/Not running\s+PM2 mdk-my-stack-1a2b3c4d\s+stopped, 3 restarts/);
    expect(out).not.toMatch(/Running\s+PM2/);
  });
});
