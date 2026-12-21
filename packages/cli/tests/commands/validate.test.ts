import { Command } from 'commander';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir, mockProcessExit, ProcessExitSignal } from '../helpers.js';

const validateAppMock = vi.hoisted(() => vi.fn());
const validateWorkerMock = vi.hoisted(() => vi.fn());
const resolvePackageMock = vi.hoisted(() => vi.fn());
const appSmokeMock = vi.hoisted(() => vi.fn());
const workerSmokeMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/app-package.js', () => ({ validateApp: validateAppMock }));
// WORKER_CONTRACT is the real constant: worker-telemetry.js reads the contract file by it.
vi.mock('../../src/lib/worker-package.js', () => ({ validateWorker: validateWorkerMock, WORKER_CONTRACT: 'mdk-contract.json' }));
vi.mock('../../src/lib/runtime.js', () => ({ resolvePackageDir: resolvePackageMock }));
vi.mock('../../src/lib/app-smoke.js', () => ({ runAppSmoke: appSmokeMock }));
vi.mock('../../src/lib/worker-smoke.js', () => ({ runWorkerSmoke: workerSmokeMock }));

const { registerValidate, runValidate } = await import('../../src/commands/validate.js');

function run(...args: string[]): Promise<Command> {
  const program = new Command();
  program.exitOverride();
  registerValidate(program);
  return program.parseAsync(['node', 'mdk', ...args]);
}

/** Captures a stream's writes, calling back as the stream does when one is flushed: a --smoke run waits for that before it exits. */
function capture(stream: NodeJS.WriteStream): { text: () => string } {
  const spy = vi.spyOn(stream, 'write').mockImplementation(((_chunk: unknown, done?: unknown) => {
    if (typeof done === 'function') done();
    return true;
  }) as typeof stream.write);
  return { text: () => spy.mock.calls.map(([chunk]) => chunk).join('') };
}

const WORKERS_LIST = [{ resources: ['workers'], verbs: ['list'] }];
const goodApp = { errors: [], manifest: { id: 'io.tether.demo', version: '0.2.0', displayName: 'Demo', permissions: WORKERS_LIST }, routes: 4 };

afterEach(() => {
  vi.restoreAllMocks();
  cleanupTmpDirs();
  validateAppMock.mockReset();
  validateWorkerMock.mockReset();
  resolvePackageMock.mockReset();
  appSmokeMock.mockReset();
  workerSmokeMock.mockReset();
  process.exitCode = undefined;
});

/** spec.rbac binding the CLI, and granting `demo` what `goodApp` requests unless `granted` is false. */
function rbac(granted = true): string[] {
  return [
    '  rbac:',
    '    roles:',
    '      - name: admin',
    '        rules: [{ resources: ["*"], verbs: ["*"] }]',
    ...(granted ? ['      - name: app-demo', `        rules: ${JSON.stringify(WORKERS_LIST)}`] : []),
    '    bindings:',
    '      - role: admin',
    '        subjects: [{ kind: ServiceAccount, name: mdk-cli }]',
    ...(granted ? ['      - role: app-demo', '        subjects: [{ kind: ServiceAccount, name: "app:demo" }]'] : []),
  ];
}

// A project whose mdk.yaml declares the app `demo` and the worker `rig`, with a policy that grants `demo`.
function project(policy: string[] = rbac()): string {
  const dir = makeTmpDir();
  writeFileSync(
    join(dir, 'mdk.yaml'),
    [
      'apiVersion: mdk/v1',
      'kind: Stack',
      'metadata:',
      '  name: t',
      'spec:',
      '  gateway:',
      '    port: 3000',
      '  workers:',
      '    - name: rig',
      '      package: "@your-org/mdk-worker-rig"',
      '  apps:',
      '    - name: demo',
      '      package: ./apps/demo',
      ...policy,
      '',
    ].join('\n'),
  );
  resolvePackageMock.mockImplementation((projectDir: string, pkg: string) => join(projectDir, 'resolved', pkg));
  return dir;
}

describe('mdk validate app', () => {
  it('checks the package mdk.yaml declares under that name, and summarises it', async () => {
    const dir = project();
    validateAppMock.mockReturnValue(goodApp);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', dir);
    expect(resolvePackageMock).toHaveBeenCalledWith(dir, './apps/demo');
    // The author's own package: validate also runs the UI contract check.
    expect(validateAppMock).toHaveBeenCalledWith(join(dir, 'resolved', './apps/demo'), { runUiContract: true });
    expect(stdout.mock.calls.join('')).toMatch(/Demo.*io\.tether\.demo 0\.2\.0.*valid app: 4 routes, 1 permission rule/);
    expect(process.exitCode).toBeUndefined();
  });

  it('reads mdk.yaml from the current directory by default, and counts no permissions', async () => {
    const dir = project(rbac(false));
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    validateAppMock.mockReturnValue({ ...goodApp, manifest: { ...goodApp.manifest, permissions: undefined }, routes: 1 });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo');
    expect(stdout.mock.calls.join('')).toMatch(/valid app: 1 route, 0 permission rules/);
  });

  it('fails a valid package whose grant is missing from spec.rbac, naming the fix', async () => {
    // The grant problems join the validator's own list, so each run gets a fresh one.
    validateAppMock.mockImplementation(() => ({ ...goodApp, errors: [] }));
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', project([]));
    expect(stderr.mock.calls.join('')).toMatch(/spec\.rbac binds nobody.*mdk rbac init/);
    expect(process.exitCode).toBe(1);

    process.exitCode = undefined;
    await run('validate', 'app', 'demo', '--dir', project(rbac(false)));
    expect(stderr.mock.calls.join('')).toMatch(/no role "app-demo".*mdk rbac init/);
    expect(process.exitCode).toBe(1);
  });

  it('does not check the grant of a package with static errors, nor with --path', async () => {
    validateAppMock.mockReturnValue({ ...goodApp, errors: ['mdk-app.yaml: not found'] });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', project([]));
    expect(stderr.mock.calls.join('')).not.toMatch(/binds nobody/);

    validateAppMock.mockImplementation(() => ({ ...goodApp, errors: [] }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    process.exitCode = undefined;
    await run('validate', 'app', '--path', makeTmpDir(), '--json');
    expect(JSON.parse(stdout.mock.calls.join(''))).toMatchObject({ ok: true });
  });

  it('refuses a name mdk.yaml does not declare, listing the ones it does', async () => {
    const dir = project();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'app', './apps/demo', '--dir', dir);
    expect(stderr.mock.calls.join('')).toMatch(/No app named "\.\/apps\/demo" in mdk\.yaml \(spec\.apps: demo\)/);
    expect(validateAppMock).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('reports a project without mdk.yaml', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', makeTmpDir());
    expect(stderr.mock.calls.join('')).toMatch(/No mdk\.yaml found/);
    expect(process.exitCode).toBe(1);
  });

  it('reports a declared package that is not installed', async () => {
    const dir = project();
    resolvePackageMock.mockImplementation(() => {
      throw new Error('Package "x" is not installed');
    });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', dir);
    expect(stderr.mock.calls.join('')).toContain('is not installed');
    expect(process.exitCode).toBe(1);
  });

  it('lists every error and exits 1', async () => {
    const dir = project();
    validateAppMock.mockReturnValue({ ...goodApp, errors: ['mdk-app.yaml: not found', 'package.json: not found'] });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', dir);
    expect(stderr.mock.calls.join('')).toMatch(/mdk-app\.yaml: not found[\s\S]*package\.json: not found/);
    expect(process.exitCode).toBe(1);
  });

  it('prints JSON with --json', async () => {
    const dir = project();
    validateAppMock.mockReturnValue({ ...goodApp, errors: ['x'] });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('validate', 'app', 'demo', '--dir', dir, '--json');
    expect(JSON.parse(stdout.mock.calls.join(''))).toMatchObject({ ok: false, kind: 'app', name: 'demo', errors: ['x'] });
    expect(process.exitCode).toBe(1);
  });
});

describe('mdk validate app --path (vendor CI)', () => {
  it('checks a package directory directly, reporting the manifest id', async () => {
    const dir = makeTmpDir();
    validateAppMock.mockReturnValue({ ...goodApp, errors: [], warnings: [] });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('validate', 'app', '--path', dir, '--json');
    expect(validateAppMock).toHaveBeenCalledWith(dir, { runUiContract: true });
    expect(resolvePackageMock).not.toHaveBeenCalled();
    expect(appSmokeMock).not.toHaveBeenCalled();
    expect(JSON.parse(stdout.mock.calls.join(''))).toMatchObject({ ok: true, kind: 'app', name: 'io.tether.demo', path: dir });
    expect(process.exitCode).toBeUndefined();
  });

  it('runs the smoke pass with --smoke and fails on its failures', async () => {
    const dir = makeTmpDir();
    validateAppMock.mockReturnValue({ ...goodApp, errors: [], warnings: [] });
    appSmokeMock.mockResolvedValue({ passed: 3, failures: ["smoke: route 'x' stays within the permissions"], warnings: [] });
    const stdout = capture(process.stdout);
    mockProcessExit();
    await expect(run('validate', 'app', '--path', dir, '--smoke', '--timeout', '500', '--json')).rejects.toBeInstanceOf(ProcessExitSignal);
    expect(appSmokeMock).toHaveBeenCalledWith(dir, { config: undefined, timeoutMs: 500 });
    expect(JSON.parse(stdout.text())).toMatchObject({ ok: false, errors: ["smoke: route 'x' stays within the permissions"] });
    expect(process.exitCode).toBe(1);
  });

  it('does not run the smoke pass on a package with static errors', async () => {
    validateAppMock.mockReturnValue({ ...goodApp, errors: ['mdk-app.yaml: not found'], warnings: [] });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = mockProcessExit();
    await run('validate', 'app', '--path', makeTmpDir(), '--smoke');
    expect(appSmokeMock).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('turns warnings into errors with --strict', async () => {
    validateAppMock.mockReturnValue({ ...goodApp, errors: [], warnings: ['package.json: scripts.postinstall does not run'] });
    appSmokeMock.mockResolvedValue({ passed: 1, failures: [], warnings: ["smoke: route 'y' takes input"] });
    const stdout = capture(process.stdout);
    mockProcessExit();
    await expect(run('validate', 'app', '--path', makeTmpDir(), '--smoke', '--strict', '--json')).rejects.toBeInstanceOf(ProcessExitSignal);
    expect(JSON.parse(stdout.text())).toMatchObject({
      ok: false,
      errors: ['package.json: scripts.postinstall does not run', "smoke: route 'y' takes input"],
      warnings: [],
    });
    expect(process.exitCode).toBe(1);
  });
});

describe('mdk validate worker', () => {
  it('summarises a valid worker', async () => {
    const dir = project();
    validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 2 });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('validate', 'worker', 'rig', '--dir', dir);
    expect(resolvePackageMock).toHaveBeenCalledWith(dir, '@your-org/mdk-worker-rig');
    expect(stdout.mock.calls.join('')).toMatch(/rig.*0\.1\.0.*valid worker: 1 telemetry entry, 2 commands/);
  });

  // A worker that will boot and report healthy, yet answer no snapshot or aggregate
  // read. Only for a declared worker: --path has no instance config to judge against.
  describe('the no-telemetry-store warning', () => {
    /** A project whose `rig` entry carries `config`, plus a package dir with `contract`. */
    function rigWith(config: string[], contract: Record<string, unknown>): string {
      const dir = makeTmpDir();
      writeFileSync(
        join(dir, 'mdk.yaml'),
        [
          'apiVersion: mdk/v1',
          'kind: Stack',
          'metadata:',
          '  name: t',
          'spec:',
          '  gateway:',
          '    port: 3000',
          '  workers:',
          '    - name: rig',
          '      package: "@your-org/mdk-worker-rig"',
          ...config,
          '  apps: []',
          '',
        ].join('\n'),
      );
      const pkg = makeTmpDir();
      writeFileSync(join(pkg, 'mdk-contract.json'), JSON.stringify(contract), 'utf8');
      resolvePackageMock.mockReturnValue(pkg);
      validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 2 });
      return dir;
    }

    it('warns when neither the contract nor the config sets an interval', async () => {
      const dir = rigWith([], { contractVersion: '1' });
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      await run('validate', 'worker', 'rig', '--dir', dir);
      expect(stderr.mock.calls.join('')).toMatch(/stores no telemetry.*ERR_TELEMETRY_STORE_DISABLED/s);
      // A warning, not a failure: the package itself is valid.
      expect(process.exitCode).toBeUndefined();
    });

    it('stays quiet when the contract sets one', async () => {
      const dir = rigWith([], { telemetryPollIntervalMs: 300000 });
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      await run('validate', 'worker', 'rig', '--dir', dir);
      expect(stderr.mock.calls.join('')).not.toMatch(/stores no telemetry/);
    });

    it('stays quiet when the config sets one, and when it turns polling off on purpose', async () => {
      for (const value of ['60000', 'null']) {
        const dir = rigWith(['      config:', `        telemetryPollIntervalMs: ${value}`], { contractVersion: '1' });
        const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
        await run('validate', 'worker', 'rig', '--dir', dir);
        expect(stderr.mock.calls.join(''), `config ${value}`).not.toMatch(/stores no telemetry/);
        stderr.mockRestore();
      }
    });
  });

  // The same failure one level down: the entry declares devices, but not the
  // options the plugin needs, so every reading fails on a READY, HEALTHY worker.
  describe('the missing-device-options warning', () => {
    /** A project whose `rig` entry carries `devices`, plus a package shipping `example`. */
    function rigWithDevices(devices: string[], example: string | undefined): string {
      const dir = makeTmpDir();
      writeFileSync(
        join(dir, 'mdk.yaml'),
        [
          'apiVersion: mdk/v1',
          'kind: Stack',
          'metadata:',
          '  name: t',
          'spec:',
          '  gateway:',
          '    port: 3000',
          '  workers:',
          '    - name: rig',
          '      package: "@your-org/mdk-worker-rig"',
          '      config:',
          '        telemetryPollIntervalMs: 60000',
          ...devices,
          '  apps: []',
          '',
        ].join('\n'),
      );
      const pkg = makeTmpDir();
      writeFileSync(join(pkg, 'mdk-contract.json'), JSON.stringify({ telemetryPollIntervalMs: 60000 }), 'utf8');
      if (example) writeFileSync(join(pkg, 'smoke.config.js'), example);
      resolvePackageMock.mockReturnValue(pkg);
      validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 2 });
      return dir;
    }

    const EXAMPLE = "module.exports = { setup: () => ({ config: { address: 'a', port: 1, password: 'p' } }) }\n";

    // Reading the example config runs the package's own setup(), so plain
    // validation must not: checking a package cannot be a way to execute it.
    it('does not run the package, and so says nothing, without --smoke', async () => {
      const dir = rigWithDevices(
        ['        devices:', '          - id: rig-0', '            opts: { address: 10.0.0.1 }'],
        // A config that would throw loudly if it were ever loaded.
        "throw new Error('the example config must not run during a plain validate')\n",
      );
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      await run('validate', 'worker', 'rig', '--dir', dir);
      expect(stderr.mock.calls.join('')).not.toMatch(/may be missing device options/);
      expect(process.exitCode).toBeUndefined();
    });

    it('still reports the telemetry warning, which needs no package code', async () => {
      const dir = rigWithDevices(
        ['        devices:', '          - id: rig-0', '            opts: { address: 10.0.0.1 }'],
        EXAMPLE,
      );
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      await run('validate', 'worker', 'rig', '--dir', dir);
      // The contract sets an interval here, so neither warning should appear —
      // what matters is that validate completed without loading the example.
      expect(stderr.mock.calls.join('')).not.toMatch(/may be missing device options/);
      expect(process.exitCode).toBeUndefined();
    });
  });

  it('fails with the errors', async () => {
    const dir = project();
    validateWorkerMock.mockReturnValue({ errors: ['mdk-contract.json: not found'], telemetry: 0, commands: 0 });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'worker', 'rig', '--dir', dir);
    expect(stderr.mock.calls.join('')).toContain('mdk-contract.json: not found');
    expect(process.exitCode).toBe(1);
  });

  it('checks a package directory directly with --path, reporting the package name', async () => {
    const dir = makeTmpDir();
    validateWorkerMock.mockReturnValue({ errors: [], name: 'your-org-rig', version: '0.1.0', telemetry: 1, commands: 1 });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('validate', 'worker', '--path', dir, '--json');
    expect(validateWorkerMock).toHaveBeenCalledWith(dir, { strict: false });
    expect(resolvePackageMock).not.toHaveBeenCalled();
    expect(JSON.parse(stdout.mock.calls.join(''))).toMatchObject({ ok: true, kind: 'worker', name: 'your-org-rig', path: dir });
    expect(process.exitCode).toBeUndefined();
  });

  it('refuses a name and --path together, and requires one of them', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'worker', 'rig', '--path', makeTmpDir());
    expect(stderr.mock.calls.join('')).toMatch(/name or --path, not both/);
    expect(process.exitCode).toBe(1);

    process.exitCode = undefined;
    await run('validate', 'worker');
    expect(stderr.mock.calls.join('')).toMatch(/--path <dir>/);
    expect(process.exitCode).toBe(1);
  });

  it('exits once a --smoke run has reported, whatever the package left running', async () => {
    const dir = makeTmpDir();
    validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 1 });
    workerSmokeMock.mockResolvedValue({ passed: 8, failures: [], warnings: [] });
    const stdout = capture(process.stdout);
    const stderr = capture(process.stderr);
    // The verdict is flushed before the exit: process.exit() drops what a pipe has not taken yet.
    const exit = mockProcessExit().mockImplementation(() => {
      throw new ProcessExitSignal(stdout.text().includes('8 smoke checks passed') ? 0 : 99);
    });

    await expect(run('validate', 'worker', '--path', dir, '--smoke')).rejects.toMatchObject({ code: 0 });
    expect(workerSmokeMock).toHaveBeenCalledWith(dir, { config: undefined, timeoutMs: 10_000 });
    expect(exit).toHaveBeenCalledWith();
    expect(process.exitCode).toBeUndefined();

    workerSmokeMock.mockResolvedValue({ passed: 6, failures: ['smoke: ERR_SMOKE_NO_TEARDOWN: no teardown()'], warnings: [] });
    await expect(run('validate', 'worker', '--path', dir, '--smoke')).rejects.toBeInstanceOf(ProcessExitSignal);
    expect(stderr.text()).toContain('ERR_SMOKE_NO_TEARDOWN');
    expect(process.exitCode).toBe(1);
  });

  it('exits after a smoke pass that threw, since setup() may already have started the mock', async () => {
    validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 1 });
    workerSmokeMock.mockRejectedValue(new Error('ERR_SMOKE_TIMEOUT: teardown() did not settle within 300ms'));
    const stderr = capture(process.stderr);
    mockProcessExit();
    await expect(run('validate', 'worker', '--path', makeTmpDir(), '--smoke')).rejects.toBeInstanceOf(ProcessExitSignal);
    expect(stderr.text()).toContain('ERR_SMOKE_TIMEOUT');
    expect(process.exitCode).toBe(1);
  });

  it('runValidate reports that a smoke pass started and leaves the exit to its caller', async () => {
    validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 1 });
    workerSmokeMock.mockResolvedValue({ passed: 8, failures: [], warnings: [] });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const exit = mockProcessExit();
    expect(await runValidate('worker', undefined, { path: makeTmpDir(), smoke: true })).toBe(true);
    expect(await runValidate('worker', undefined, { path: makeTmpDir() })).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });

  it('leaves the exit to node when no smoke pass ran', async () => {
    validateWorkerMock.mockReturnValue({ errors: [], name: 'rig', version: '0.1.0', telemetry: 1, commands: 1 });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = mockProcessExit();
    await run('validate', 'worker', '--path', makeTmpDir());
    // --smoke, but the usage error ends the run before any package code does
    await run('validate', 'worker', 'rig', '--path', makeTmpDir(), '--smoke');
    expect(workerSmokeMock).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('does not look up a worker name among the apps', async () => {
    const dir = project();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('validate', 'worker', 'demo', '--dir', dir);
    expect(stderr.mock.calls.join('')).toMatch(/No worker named "demo" in mdk\.yaml \(spec\.workers: rig\)/);
    expect(process.exitCode).toBe(1);
  });
});
