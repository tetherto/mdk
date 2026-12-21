import { Command } from 'commander';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessExitSignal, cleanupTmpDirs, makeTmpDir, mockProcessExit } from '../helpers.js';
import type { DependencyFinding, DependencyReport } from '../../src/lib/doctor.js';
import type { EnvironmentReport } from '../../src/lib/status.js';

const collectEnvironmentMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/status.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/status.js')>()),
  collectEnvironment: collectEnvironmentMock,
}));

const checkDependenciesMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/doctor.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/doctor.js')>()),
  checkDependencies: checkDependenciesMock,
}));

const useStackFileMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/spec.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/spec.js')>()),
  useStackFile: useStackFileMock,
}));

const { registerDoctor } = await import('../../src/commands/doctor.js');
const { verifyPublished } = await import('../../src/lib/doctor.js');

function buildProgram(): Command {
  const program = new Command();
  program.exitOverride();
  program.option('-o, --output <fmt>', '', 'table');
  registerDoctor(program);
  return program;
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  cleanupTmpDirs();
  process.exitCode = 0;
});

const SPEC = { metadata: { name: 'my-stack' } };

function environment(overrides: Partial<EnvironmentReport> = {}): EnvironmentReport {
  return {
    node: { version: '24.1.0', ok: true, required: '>=24' },
    npm: { version: '11.6.2', ok: true, required: '>=11 <12' },
    packageManager: 'npm',
    git: true,
    spec: { found: true, path: '/proj/mdk.yaml', valid: true, error: null, stack: 'my-stack' },
    dependencies: { ok: true, checked: 2, missing: [] },
    pm2: { installed: true, version: '7.1.0', hint: null },
    ...overrides,
  };
}

function dependencies(findings: DependencyFinding[] = [], overrides: Partial<DependencyReport> = {}): DependencyReport {
  return {
    major: 0,
    line: '0.14',
    cliVersion: '0.14.0',
    manifests: ['package.json', 'workers/rig/package.json'],
    checked: 3,
    skipped: [],
    findings,
    ok: !findings.some((f) => f.level === 'error'),
    ...overrides,
  };
}

function finding(level: DependencyFinding['level'], message: string): DependencyFinding {
  return { level, code: 'not-published', package: '@tetherto/mdk-client', manifest: 'apps/ops/package.json', spec: 'file:../x', installed: '0.14.0', message };
}

/** Runs `mdk <argv>` with the two collectors answering `env` and `deps`; returns what it printed. */
async function run(argv: string[], env = environment(), deps = dependencies()): Promise<string> {
  collectEnvironmentMock.mockReturnValue({ environment: env, spec: env.spec.valid ? SPEC : null });
  checkDependenciesMock.mockReturnValue(deps);
  process.exitCode = 0;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  await buildProgram().parseAsync(['node', 'mdk', ...argv]);
  return stdout.mock.calls.map(([chunk]) => String(chunk)).join('');
}

describe('mdk doctor', () => {
  it('prints every check and exits 0 on a sound project', async () => {
    const out = await run(['doctor']);
    expect(out).toContain('MDK doctor  my-stack');
    expect(out).toContain(resolve('.'));
    expect(out).toContain('✔ Node v24.1.0');
    expect(out).toContain('✔ npm v11.6.2');
    expect(out).toContain('✔ mdk.yaml is valid');
    expect(out).toContain('✔ 2 declared packages installed');
    expect(out).toContain('✔ 3 MDK dependencies in 2 package.json files, checked against MDK 0.14.x (CLI 0.14.0)');
    expect(out).not.toContain('warning');
    expect(out).not.toContain('PM2');
    expect(process.exitCode).toBe(0);
  });

  it('checks the directory it is given, with the spec the environment loaded and no registry lookup', async () => {
    const dir = makeTmpDir();
    await run(['doctor', '--dir', dir]);
    expect(useStackFileMock).toHaveBeenCalledWith(undefined);
    expect(collectEnvironmentMock).toHaveBeenCalledWith(resolve(dir));
    expect(checkDependenciesMock).toHaveBeenCalledWith(resolve(dir), SPEC, {});
  });

  it('asks the registry with --registry, and reads another spec with --file', async () => {
    await run(['doctor', '--registry', '--file', 'other.yaml']);
    expect(useStackFileMock).toHaveBeenCalledWith('other.yaml');
    expect(checkDependenciesMock).toHaveBeenCalledWith(resolve('.'), SPEC, { registry: verifyPublished });
  });

  it('lists each dependency finding with its manifest, and exits 1 on an error', async () => {
    const out = await run(
      ['doctor'],
      environment(),
      dependencies(
        [finding('warning', 'linked from the checkout.'), finding('error', 'resolves to a path.')],
        { checked: 1, manifests: ['package.json'], skipped: ['@tetherto/mdk-app-demo'] },
      ),
    );
    expect(out).toContain('✖ 1 MDK dependency in 1 package.json file, checked against MDK 0.14.x (CLI 0.14.0)');
    expect(out).toContain('  warning: linked from the checkout. (apps/ops/package.json)');
    expect(out).toContain('  error: resolves to a path. (apps/ops/package.json)');
    expect(out).toContain('Not checked, versioned on their own: @tetherto/mdk-app-demo');
    expect(process.exitCode).toBe(1);
  });

  it('exits 0 when the only findings are warnings', async () => {
    const out = await run(['doctor'], environment(), dependencies([finding('warning', 'linked from the checkout.')]));
    expect(out).toContain('✔ 3 MDK dependencies');
    expect(out).toContain('warning: linked from the checkout.');
    expect(process.exitCode).toBe(0);
  });

  it('exits 4 on a failed environment check and says what each needs', async () => {
    const out = await run(
      ['doctor'],
      environment({
        node: { version: '20.11.0', ok: false, required: '>=24' },
        npm: { version: '10.9.0', ok: false, required: '>=11 <12' },
        dependencies: { ok: false, checked: 2, missing: ['@your-org/mdk-worker-rig', 'ops'] },
        pm2: { installed: false, version: null, hint: 'needed for mdk run --detach: npm install -g pm2' },
      }),
    );
    expect(out).toContain('✖ Node v20.11.0: need >=24');
    expect(out).toContain('✖ npm v10.9.0: need >=11 <12');
    expect(out).toContain('✖ Declared packages not installed: @your-org/mdk-worker-rig, ops');
    expect(out).toContain('PM2 is not installed; needed for mdk run --detach: npm install -g pm2');
    expect(process.exitCode).toBe(4);
  });

  it.each([
    ['Node', { node: { version: '20.11.0', ok: false, required: '>=24' } }],
    ['npm', { npm: { version: '10.9.0', ok: false, required: '>=11 <12' } }],
    ['a declared package', { dependencies: { ok: false, checked: 1, missing: ['ops'] } }],
  ])('exits 4, as mdk status does, when %s is the only failed check', async (_what, overrides) => {
    const out = await run(['-o', 'json', 'doctor'], environment(overrides));
    expect(JSON.parse(out).ok).toBe(false);
    expect(process.exitCode).toBe(4);
  });

  it('exits 4 when an environment check and a dependency both fail', async () => {
    await run(
      ['doctor'],
      environment({ node: { version: '20.11.0', ok: false, required: '>=24' } }),
      dependencies([finding('error', 'resolves to a path.')]),
    );
    expect(process.exitCode).toBe(4);
  });

  it('reports npm that does not start, and one declared package in the singular', async () => {
    const out = await run(
      ['doctor'],
      environment({ npm: { version: null, ok: false, required: '>=11 <12' }, dependencies: { ok: true, checked: 1, missing: [] } }),
    );
    expect(out).toContain('✖ npm not found: need >=11 <12');
    expect(out).toContain('✔ 1 declared package installed');
  });

  it('shows why mdk.yaml is invalid, says nothing about declared packages, and passes no spec on', async () => {
    const out = await run(
      ['doctor'],
      environment({
        spec: { found: true, path: '/proj/mdk.yaml', valid: false, error: '/proj/mdk.yaml: missing `spec.gateway` mapping.\nFix it.', stack: null },
        dependencies: { ok: true, checked: 0, missing: [] },
      }),
    );
    expect(out).toContain('MDK doctor  (no stack)');
    expect(out).toContain('✖ mdk.yaml is invalid');
    expect(out).toContain('  /proj/mdk.yaml: missing `spec.gateway` mapping.\n  Fix it.');
    expect(out).not.toContain('declared package');
    expect(checkDependenciesMock).toHaveBeenCalledWith(resolve('.'), null, {});
    expect(process.exitCode).toBe(4);
  });

  it('reports a missing mdk.yaml', async () => {
    const out = await run(
      ['doctor'],
      environment({ spec: { found: false, path: '/proj/mdk.yaml', valid: false, error: null, stack: null } }),
    );
    expect(out).toContain('✖ mdk.yaml is missing');
    expect(process.exitCode).toBe(4);
  });

  it('prints the report as JSON with -o json', async () => {
    const deps = dependencies([finding('error', 'resolves to a path.')]);
    const dir = makeTmpDir();
    const out = await run(['-o', 'json', 'doctor', '-d', dir], environment(), deps);
    expect(JSON.parse(out)).toEqual({ project: resolve(dir), environment: environment(), dependencies: deps, ok: false });
    expect(process.exitCode).toBe(1);
  });

  it('prints the report as YAML with -o yaml', async () => {
    const dir = makeTmpDir();
    const out = await run(['-o', 'yaml', 'doctor', '-d', dir]);
    expect(parseYaml(out)).toEqual({ project: resolve(dir), environment: environment(), dependencies: dependencies(), ok: true });
    expect(process.exitCode).toBe(0);
  });

  it('rejects an unknown --output format with exit code 2', async () => {
    mockProcessExit();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(buildProgram().parseAsync(['node', 'mdk', '--output', 'xml', 'doctor'])).rejects.toMatchObject(
      new ProcessExitSignal(2),
    );
    expect(String(stderr.mock.calls[0]?.[0])).toContain('unknown --output "xml". Use one of: table | json | yaml.');
    expect(collectEnvironmentMock).not.toHaveBeenCalled();
  });

  it('exits 1 for a project directory that does not exist, before checking anything', async () => {
    mockProcessExit();
    const missing = resolve(makeTmpDir(), 'nope');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(buildProgram().parseAsync(['node', 'mdk', 'doctor', '-d', missing])).rejects.toMatchObject(new ProcessExitSignal(1));
    expect(String(stderr.mock.calls[0]?.[0])).toContain(`error: No such directory: ${missing}`);
    expect(collectEnvironmentMock).not.toHaveBeenCalled();
  });

  it('exits 1 with the message when the project cannot be read', async () => {
    mockProcessExit();
    collectEnvironmentMock.mockImplementation(() => {
      throw new Error('EACCES: permission denied');
    });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(buildProgram().parseAsync(['node', 'mdk', 'doctor'])).rejects.toMatchObject(new ProcessExitSignal(1));
    expect(String(stderr.mock.calls[0]?.[0])).toContain('error: EACCES: permission denied');
  });
});
