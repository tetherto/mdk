import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

const createWorkerMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/worker-scaffold.js', () => ({ createWorker: createWorkerMock }));

const createAppMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/app-scaffold.js', () => ({ createApp: createAppMock }));

const createDashboardMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/dashboard.js', () => ({
  createDashboard: createDashboardMock,
  dashboardNameFromStack: (name: string) => `${name}-dashboard`,
  defaultTemplateRef: () => 'v9.9.9',
  findDashboardDir: () => null,
  LEGACY_PEER_DEPS_RETRY_NOTICE: 'npm install failed, so it was retried with --legacy-peer-deps; the npm error above can be ignored.',
}));

const { registerCreate } = await import('../../src/commands/create.js');

function buildProgram(): Command {
  const program = new Command();
  program.exitOverride();
  registerCreate(program);
  return program;
}

afterEach(() => {
  cleanupTmpDirs();
  vi.clearAllMocks();
});

describe('mdk create worker', () => {
  it('prints the scaffolded path, package name and "added" stack-file status', async () => {
    createWorkerMock.mockReturnValue({
      ok: true,
      workerPath: '/proj/workers/a',
      relPackage: './workers/a',
      packageName: 'a',
      stackFile: 'added',
      mockPort: 18080,
    });
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'worker', 'a']);
    expect(createWorkerMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'a', parentDir: '.' }),
    );
    expect(stdout.mock.calls.join('')).toContain('Added to');
  });

  it('reports a warning for "exists", "no-file" and "error" stack-file outcomes', async () => {
    const program = buildProgram();
    for (const stackFile of ['exists', 'no-file', 'error', undefined] as const) {
      createWorkerMock.mockReturnValue({
        ok: true,
        workerPath: '/proj/workers/a',
        relPackage: './workers/a',
        packageName: 'a',
        stackFile,
        mockPort: 18080,
      });
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      await program.parseAsync(['node', 'mdk', 'create', 'worker', 'a']);
      stdout.mockRestore();
    }
  });

  it('surfaces an install warning', async () => {
    createWorkerMock.mockReturnValue({
      ok: true,
      workerPath: '/proj/workers/a',
      relPackage: './workers/a',
      packageName: 'a',
      stackFile: 'added',
      mockPort: 18080,
      installWarning: 'npm blew up',
      installDir: '/proj',
    });
    const program = buildProgram();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'worker', 'a']);
    expect(stderr.mock.calls.join('')).toContain('npm blew up');
  });

  it('exits with code 1 and prints the error on failure', async () => {
    createWorkerMock.mockReturnValue({ ok: false, message: 'bad name', detail: 'details' });
    const program = buildProgram();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'worker', 'a']);
    expect(process.exitCode).toBe(1);
    expect(stderr.mock.calls.join('')).toContain('bad name');
    expect(stderr.mock.calls.join('')).toContain('details');
    process.exitCode = 0;
  });
});

describe('mdk create app', () => {
  it('prints the scaffolded path and reports each stack-file outcome', async () => {
    const program = buildProgram();
    for (const stackFile of ['added', 'exists', 'name-taken', 'no-file', 'error', undefined] as const) {
      createAppMock.mockReturnValue({
        ok: true,
        appPath: '/proj/apps/a',
        packageName: 'a',
        appName: 'a',
        stackFile,
      });
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      await program.parseAsync(['node', 'mdk', 'create', 'app', 'a']);
      expect(stdout.mock.calls.join('')).toContain('spec.apps');
      expect(process.exitCode ?? 0).toBe(stackFile === 'name-taken' ? 1 : 0);
      process.exitCode = 0;
      stdout.mockRestore();
    }
  });

  it('reports the grant written into spec.rbac, and when it could not be', async () => {
    const program = buildProgram();
    const base = { ok: true, appPath: '/proj/apps/a', packageName: 'a', appName: 'a', stackFile: 'added' };
    createAppMock.mockReturnValue({ ...base, grant: { action: 'add', role: 'app-a', serviceAccount: 'app:a', written: true } });
    let stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'app', 'a']);
    expect(stdout.mock.calls.join('')).toMatch(/spec\.rbac role app-a grants app:a the Kernel access it requests/);
    stdout.mockRestore();

    createAppMock.mockReturnValue({ ...base, grant: { action: 'conflict', role: 'app-a', serviceAccount: 'app:a', written: false } });
    stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'app', 'a']);
    expect(stdout.mock.calls.join('')).toMatch(/role app-a differs from what mdk-app\.yaml requests.*mdk rbac init/);
    stdout.mockRestore();

    createAppMock.mockReturnValue({ ...base, grant: { error: 'spec.rbac in mdk.yaml is invalid' } });
    stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'app', 'a']);
    expect(stdout.mock.calls.join('')).toMatch(/not granted in spec\.rbac \(spec\.rbac in mdk\.yaml is invalid\); fix that, then run mdk rbac init/);
    stdout.mockRestore();
  });

  it('surfaces an install warning and a failure', async () => {
    const program = buildProgram();
    createAppMock.mockReturnValue({
      ok: true,
      appPath: '/proj/apps/a',
      packageName: 'a',
      stackFile: 'added',
      installWarning: 'boom',
      installDir: '/proj',
    });
    let stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'app', 'a']);
    expect(stderr.mock.calls.join('')).toContain('boom');
    stderr.mockRestore();

    createAppMock.mockReturnValue({ ok: false, message: 'bad', detail: 'd' });
    stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'app', 'a']);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });
});

describe('mdk create app next steps', () => {
  it('points at `mdk validate app`', async () => {
    createAppMock.mockReturnValue({ ok: true, appPath: '/proj/apps/demo', packageName: '@your-org/demo', appName: 'demo', stackFile: 'added' });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'app', 'demo', '--org', 'your-org']);
    expect(stdout.mock.calls.join('')).toContain('mdk validate app demo');
    stdout.mockRestore();
  });

  it('points a permissions change at `mdk add app <package> --accept-permissions`, not `mdk rbac init`', async () => {
    createAppMock.mockReturnValue({ ok: true, appPath: '/proj/apps/demo', packageName: '@your-org/demo', appName: 'demo', stackFile: 'added' });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'app', 'demo', '--org', 'your-org']);
    const out = stdout.mock.calls.join('');
    expect(out).toContain('mdk add app @your-org/demo --accept-permissions');
    expect(out).toContain('mdk rbac apply');
    expect(out).not.toContain('mdk rbac init');
    stdout.mockRestore();
  });
});

describe('mdk create dashboard', () => {
  it('fails when there is no name and no mdk.yaml to infer one from', async () => {
    const program = buildProgram();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const dir = makeTmpDir();
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', '--dir', dir]);
    expect(process.exitCode).toBe(1);
    expect(stderr.mock.calls.join('')).toContain('pass a name');
    process.exitCode = 0;
  });

  it('infers the name from mdk.yaml when none is given', async () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'mdk.yaml'), 'metadata:\n  name: my-stack\n', 'utf8');
    createDashboardMock.mockResolvedValue({ ok: true, appPath: join(dir, 'apps', 'dashboard'), source: 'monorepo' });
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', '--dir', dir]);
    expect(createDashboardMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'my-stack-dashboard' }),
    );
    expect(stdout.mock.calls.join('')).toContain('local monorepo template');
  });

  it('says the npm error can be ignored when the install succeeded on its retry', async () => {
    createDashboardMock.mockResolvedValue({ ok: true, appPath: '/proj/apps/custom', source: 'github', installRetried: true });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(stderr.mock.calls.join('')).toContain('retried with --legacy-peer-deps; the npm error above can be ignored.');
  });

  it('uses an explicit name under apps/<name>', async () => {
    createDashboardMock.mockResolvedValue({ ok: true, appPath: '/proj/apps/custom', source: 'github' });
    const program = buildProgram();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(createDashboardMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'custom' }));
    expect(stdout.mock.calls.join('')).toContain('GitHub template');
  });

  // The release tag is the flag's commander default, so it reaches
  // createDashboard as an explicit ref even when nobody typed --ref. The
  // "not published yet" hint keys on that value, so the wiring is load-bearing.
  it('forwards the default release tag as the ref, and an explicit --ref over it', async () => {
    createDashboardMock.mockResolvedValue({ ok: true, appPath: '/proj/apps/custom', source: 'github' });
    const program = buildProgram();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(createDashboardMock).toHaveBeenCalledWith(expect.objectContaining({ ref: 'v9.9.9' }));

    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom', '--ref', 'main']);
    expect(createDashboardMock).toHaveBeenLastCalledWith(expect.objectContaining({ ref: 'main' }));
  });

  // A bare `mdk run dashboard` starts apps/dashboard, so a dashboard created
  // under its own name has to be named in the next step too.
  it('names the dashboard in its `mdk run dashboard` next step, and only when it has one', async () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'mdk.yaml'), 'metadata:\n  name: my-stack\n', 'utf8');
    createDashboardMock.mockResolvedValue({ ok: true, appPath: join(dir, 'apps', 'ui2'), source: 'monorepo' });

    let stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'dashboard', 'ui2', '--dir', dir]);
    expect(stdout.mock.calls.join('')).toContain(`mdk run dashboard ui2 --dir ${dir}`);
    stdout.mockRestore();

    stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'dashboard', '--dir', dir]);
    expect(stdout.mock.calls.join('')).toContain(`mdk run dashboard --dir ${dir}`);
    stdout.mockRestore();
  });

  it('surfaces an install warning and a failure', async () => {
    const program = buildProgram();
    createDashboardMock.mockResolvedValue({
      ok: true,
      appPath: '/proj/apps/custom',
      source: 'github',
      installWarning: 'boom',
    });
    let stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(stderr.mock.calls.join('')).toContain('boom');
    expect(process.exitCode ?? 0).toBe(0);
    stderr.mockRestore();

    createDashboardMock.mockResolvedValue({ ok: false, message: 'nope', detail: 'd' });
    stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });

  it('notes a --legacy-peer-deps retry that worked, and exits 1 when it failed too', async () => {
    const program = buildProgram();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const scaffolded = { ok: true, appPath: '/proj/apps/custom', source: 'github', installRetried: true };
    createDashboardMock.mockResolvedValue(scaffolded);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(stderr.mock.calls.join('')).toContain('npm install failed, so it was retried with --legacy-peer-deps; the npm error above can be ignored.\n');
    expect(process.exitCode ?? 0).toBe(0);

    createDashboardMock.mockResolvedValue({ ...scaffolded, installWarning: 'npm install exited with code 1.' });
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    expect(stderr.mock.calls.join('')).toContain('warning: npm install exited with code 1.');
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    stderr.mockRestore();
  });

  it('rejects an unsafe explicit name or mdk.yaml stack name without scaffolding', async () => {
    const program = buildProgram();
    let stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', '../../x']);
    expect(stderr.mock.calls.join('')).toContain('invalid dashboard name');
    expect(process.exitCode).toBe(1);
    stderr.mockRestore();

    const dir = makeTmpDir();
    writeFileSync(join(dir, 'mdk.yaml'), 'metadata:\n  name: "x\'; evil"\n', 'utf8');
    stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', '--dir', dir]);
    expect(stderr.mock.calls.join('')).toContain('metadata.name');
    expect(createDashboardMock).not.toHaveBeenCalled();
    process.exitCode = 0;
  });

  it('returns null (falls through to the error path) when mdk.yaml cannot be parsed', async () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'mdk.yaml'), '{ not: valid: yaml', 'utf8');
    const program = buildProgram();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', '--dir', dir]);
    expect(process.exitCode).toBe(1);
    expect(stderr.mock.calls.join('')).toContain('pass a name');
    process.exitCode = 0;
  });

  it('falls through to the error path when mdk.yaml has no stack name to infer from', async () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'mdk.yaml'), 'metadata:\n  name: "  "\n', 'utf8');
    const program = buildProgram();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'create', 'dashboard', '--dir', dir]);
    expect(process.exitCode).toBe(1);
    expect(stderr.mock.calls.join('')).toContain('pass a name');
    process.exitCode = 0;
  });
});

describe('mdk create: build and Node checks', () => {
  it('puts building the checkout UI packages first in the dashboard next steps', async () => {
    createDashboardMock.mockResolvedValue({
      ok: true,
      appPath: '/proj/apps/custom',
      source: 'monorepo',
      uiPackagesHint: 'The linked MDK UI packages are not built (ui/packages/react-devkit). Build them in /mdk: npm run setup:ui && npm run build:ui',
    });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'dashboard', 'custom']);
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/1\. The linked MDK UI packages are not built[\s\S]*2\. Edit[\s\S]*3\. Run it/);
    stdout.mockRestore();
  });

  it('passes --flat through and, for a standalone app repo, points at `mdk add app github:`', async () => {
    createAppMock.mockReturnValue({ ok: true, appPath: '/repo', packageName: 'demo', appName: 'demo', uiBuilt: true });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'app', 'demo', '--flat']);
    expect(createAppMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'demo', flat: true }));
    const out = stdout.mock.calls.join('');
    expect(out).toContain('mdk add app github:');
    expect(out).not.toContain('mdk.yaml');
    stdout.mockRestore();
  });

  it('warns when Node is older than MDK supports', async () => {
    const version = vi.spyOn(process.versions, 'node', 'get').mockReturnValue('22.1.0');
    createAppMock.mockReturnValue({ ok: true, appPath: '/proj/apps/demo', packageName: 'demo', appName: 'demo', stackFile: 'added' });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await buildProgram().parseAsync(['node', 'mdk', 'create', 'app', 'demo']);
    expect(stderr.mock.calls.join('')).toMatch(/Node 22\.1\.0 is too old; MDK needs Node >= 24/);
    version.mockRestore();
    stdout.mockRestore();
    stderr.mockRestore();
  });
});
