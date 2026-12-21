import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProcessExitSignal, cleanupTmpDirs, makeTmpDir, mockProcessExit } from '../helpers.js';

const detectEnvironmentMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/detect.js', () => ({ detectEnvironment: detectEnvironmentMock, NODE_MIN_MAJOR: 24 }));

const CANCEL = Symbol('cancel');
const clack = vi.hoisted(() => ({
  intro: vi.fn(),
  outro: vi.fn(),
  note: vi.fn(),
  log: { step: vi.fn(), info: vi.fn(), warn: vi.fn(), message: vi.fn(), error: vi.fn(), success: vi.fn() },
  cancel: vi.fn(),
  spinner: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
  text: vi.fn(),
  select: vi.fn(),
  multiselect: vi.fn(),
  confirm: vi.fn(),
  password: vi.fn(),
}));
vi.mock('@clack/prompts', () => ({
  ...clack,
  isCancel: (v: unknown) => v === CANCEL,
}));

const applyToStackFileMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/plugin-setup.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/plugin-setup.js')>();
  // Default to the real implementation; individual tests may force a failure.
  applyToStackFileMock.mockImplementation(actual.applySetupAnswersToStackFile);
  return {
    ...actual,
    applySetupAnswersToStackFile: applyToStackFileMock,
  };
});

const resolveProjectPackageDirMock = vi.hoisted(() =>
  vi.fn<(dir: string, pkg: string) => string>(() => {
    throw new Error('not installed');
  }),
);
vi.mock('../../src/lib/runtime.js', () => ({
  resolveProjectPackageDir: resolveProjectPackageDirMock,
}));

const findCatalogWorkerMock = vi.hoisted(() => vi.fn());
const findCatalogAppMock = vi.hoisted(() => vi.fn());
const resolveCatalogPackageMock = vi.hoisted(() => vi.fn());
const workerCatalog = vi.hoisted(() => [{ value: 'pkg-worker-a', label: 'pkg-worker-a', hint: 'h' }]);
vi.mock('../../src/lib/catalog.js', () => ({
  WORKER_CATALOG: workerCatalog,
  APP_CATALOG: [{ value: 'pkg-gateway-a', label: 'pkg-gateway-a', hint: 'h' }],
  findCatalogWorker: findCatalogWorkerMock,
  findCatalogApp: findCatalogAppMock,
  resolveCatalogPackage: resolveCatalogPackageMock,
}));

const installSkillMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/skill.js', () => ({ installSkill: installSkillMock }));

const installDepsMock = vi.hoisted(() => vi.fn(() => ({ ok: true })));
// What onboard passes so catalog packages install like `mdk add`: no scripts, exact versions.
const INSTALL_HARDENING = ['--ignore-scripts', '--save-exact'];
const installPackagesMock = vi.hoisted(() => vi.fn(() => ({ ok: true })));
vi.mock('../../src/lib/npm.js', () => ({ installDeps: installDepsMock, installPackages: installPackagesMock }));

// Where the mocked clone lives: outside every test project, as ~/.mdk/src/mdk is.
const CLONE = '/home/u/.mdk/src/mdk'; // = fsControl.clone
const ensureMdkCloneMock = vi.hoisted(() => vi.fn());
const installCloneWorkersMock = vi.hoisted(() => vi.fn());
// The command builders (cloneCommand, cloneInstallCommand, shellArg) stay real: onboard prints their output.
vi.mock('../../src/lib/worker-clone.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/worker-clone.js')>()),
  ensureMdkClone: ensureMdkCloneMock,
  installCloneWorkers: installCloneWorkersMock,
  MDK_REPO_URL: 'https://github.com/tetherto/mdk',
}));

const createDashboardMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/dashboard.js', () => ({
  createDashboard: createDashboardMock,
  dashboardNameFromStack: (name: string) => `${name}-dashboard`,
  LEGACY_PEER_DEPS_RETRY_NOTICE: 'npm install failed, so it was retried with --legacy-peer-deps; the npm error above can be ignored.',
}));

const addFileDependencyMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/project.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/project.js')>();
  return {
    ...actual,
    addFileDependency: addFileDependencyMock,
  };
});

// `writeFileSync` is a named ESM import elsewhere too (helpers.ts, project.ts), and
// Node's ESM namespace for built-ins cannot be `vi.spyOn`-ed directly — so it is
// wrapped here behind a flag the "write failure" tests can set, real otherwise.
const fsControl = vi.hoisted(() => {
  const NO_THROW = Symbol('no-throw');
  return {
    NO_THROW,
    failWrite: NO_THROW as unknown,
    // The mocked clone (CLONE) is not on disk: every worker folder in it exists
    // unless a test lists its repoPath here, as an older clone would lack it.
    clone: '/home/u/.mdk/src/mdk',
    missingFromClone: new Set<string>(),
  };
});
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
      if (fsControl.failWrite !== fsControl.NO_THROW) throw fsControl.failWrite;
      return actual.writeFileSync(...args);
    },
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) => {
      const p = String(path);
      if (p.startsWith(`${fsControl.clone}/`) && p.endsWith('/package.json')) {
        return !fsControl.missingFromClone.has(p.slice(fsControl.clone.length + 1, -'/package.json'.length));
      }
      return actual.existsSync(path);
    },
  };
});

const { registerOnboard } = await import('../../src/commands/onboard.js');
const { Command } = await import('commander');

function buildProgram() {
  const program = new Command();
  program.exitOverride();
  registerOnboard(program);
  return program;
}

let ttyDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  // `vi.clearAllMocks()` (afterEach, below) clears call history but not a mock's
  // configured implementation — reset the ones tests give one-off throwing/custom
  // implementations to, so failures from one test cannot leak into the next.
  findCatalogWorkerMock.mockReset();
  findCatalogAppMock.mockReset();
  // As for a registry package: available, not linked. Tests about bundled or
  // unavailable workers give it their own implementation.
  resolveCatalogPackageMock.mockReset().mockImplementation((entry: { value: string }) => ({
    packageName: entry.value,
    bundled: false,
  }));
  addFileDependencyMock.mockReset();
  ensureMdkCloneMock.mockReset().mockReturnValue({ ok: true, dir: CLONE, reused: false, ref: 'v1.0.0', commit: 'abc1234' });
  installCloneWorkersMock.mockReset().mockReturnValue({ ok: true });
  installSkillMock.mockReset();
  createDashboardMock.mockReset();
  installDepsMock.mockReset().mockReturnValue({ ok: true });
  installPackagesMock.mockReset().mockReturnValue({ ok: true });

  resolveProjectPackageDirMock.mockReset().mockImplementation(() => {
    throw new Error('not installed');
  });

  fsControl.failWrite = fsControl.NO_THROW;
  fsControl.missingFromClone.clear();
  detectEnvironmentMock.mockReturnValue({
    nodeVersion: '22.0.0',
    nodeOk: true,
    packageManager: 'npm',
    git: false,
    existingSpec: false,
    agentClient: 'none',
  });
  ttyDescriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
});

afterEach(() => {
  cleanupTmpDirs();
  vi.clearAllMocks();
  if (ttyDescriptor) Object.defineProperty(process.stdin, 'isTTY', ttyDescriptor);
});

describe('mdk onboard', () => {
  it('exits 1 immediately when stdin is not a TTY', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    mockProcessExit();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
      ProcessExitSignal,
    );
    const out = stderr.mock.calls.join('');
    expect(out).toContain('is interactive only and needs a terminal');
    // The way forward for CI and agents, with commands that take flags.
    expect(out).toMatch(/mdk add worker <source>.*\n.*mdk add app <source>/s);
    expect(out).toContain('mdk rbac init');
    // The loopback DHT onboard writes, so the recipe also works where outbound UDP is blocked.
    expect(out).toContain('spec.network.dht: { host: 127.0.0.1, port: 31737 }');
  });

  it('bails cleanly when the first prompt is cancelled', async () => {
    clack.text.mockResolvedValueOnce(CANCEL);
    mockProcessExit();
    await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
      ProcessExitSignal,
    );
    expect(clack.cancel).toHaveBeenCalledWith(expect.stringContaining('cancelled'));
  });

  it('writes a minimal mdk.yaml on the happy path with every optional step declined', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false) // add UI dashboard
      .mockResolvedValueOnce(false) // install skill
      .mockResolvedValueOnce(true); // write mdk.yaml
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(existsSync(join(dir, 'mdk.yaml'))).toBe(true);
    expect(existsSync(join(dir, 'package.json'))).toBe(true);
    expect(existsSync(join(dir, '.gitignore'))).toBe(true);
    expect(existsSync(join(dir, 'README.md'))).toBe(true);
    expect(createDashboardMock).not.toHaveBeenCalled();
    expect(installSkillMock).not.toHaveBeenCalled();
    expect(clack.outro).toHaveBeenCalled();
  });

  it('skips the worker prompt when the worker catalog is empty', async () => {
    const saved = workerCatalog.splice(0);
    try {
      const dir = makeTmpDir();
      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('no-workers');
      clack.confirm
        .mockResolvedValueOnce(false) // add UI dashboard
        .mockResolvedValueOnce(false) // install skill
        .mockResolvedValueOnce(true); // write mdk.yaml
      clack.multiselect.mockResolvedValueOnce([]); // apps only

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.multiselect).toHaveBeenCalledTimes(1);
      expect(existsSync(join(dir, 'mdk.yaml'))).toBe(true);
    } finally {
      workerCatalog.push(...saved);
    }
  });

  it('grants an installed app its Kernel access in spec.rbac, and skips one that is not installed', async () => {
    const dir = makeTmpDir();
    const appDir = makeTmpDir();
    mkdirSync(join(appDir, 'plugin', 'controllers'), { recursive: true });
    writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'pkg-gateway-a', version: '0.1.0' }));
    writeFileSync(join(appDir, 'mdk-app.yaml'), 'id: com.example.a\nversion: 0.1.0\ndisplayName: A\npermissions: [{ resources: [workers], verbs: [list] }]\n');
    writeFileSync(join(appDir, 'plugin', 'mdk-plugin.json'), JSON.stringify({ name: 'a', version: '0.1.0', routes: [{ id: 'a.s', handler: './controllers/s.js', http: { method: 'GET', path: '/s' } }] }));
    writeFileSync(join(appDir, 'plugin', 'controllers', 's.js'), 'module.exports = async () => ({})\n');
    resolveProjectPackageDirMock.mockImplementation((_dir: string, pkg: string) => {
      if (pkg === 'pkg-gateway-a') return appDir;
      throw new Error('not installed');
    });

    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('granted');
    clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a', 'pkg-gateway-missing']);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    const { spec } = parseYaml(readFileSync(join(dir, 'mdk.yaml'), 'utf8')) as {
      spec: { apps: Array<{ name: string; serviceAccount?: string }>; rbac: { roles: Array<{ name: string }>; bindings: Array<{ role: string }> } };
    };
    const [granted, missing] = spec.apps;
    expect(granted.serviceAccount).toBe(`app:${granted.name}`);
    expect(missing.serviceAccount).toBeUndefined();
    expect(spec.rbac.roles.map((r) => r.name)).toEqual(['admin', 'gateway', `app-${granted.name}`]);
    expect(spec.rbac.bindings.map((b) => b.role)).toEqual(['admin', 'gateway', `app-${granted.name}`]);
  });

  it('grants a catalog app high-risk Kernel access only on an explicit yes', async () => {
    for (const yes of [false, true]) {
      vi.clearAllMocks();
      const dir = makeTmpDir();
      const appDir = makeTmpDir();
      mkdirSync(join(appDir, 'plugin', 'controllers'), { recursive: true });
      writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'pkg-gateway-a', version: '0.1.0' }));
      writeFileSync(join(appDir, 'mdk-app.yaml'), 'id: com.example.a\nversion: 0.1.0\ndisplayName: A\npermissions: [{ resources: [policy], verbs: [write] }]\n');
      writeFileSync(join(appDir, 'plugin', 'mdk-plugin.json'), JSON.stringify({ name: 'a', version: '0.1.0', routes: [{ id: 'a.s', handler: './controllers/s.js', http: { method: 'GET', path: '/s' } }] }));
      writeFileSync(join(appDir, 'plugin', 'controllers', 's.js'), 'module.exports = async () => ({})\n');
      resolveProjectPackageDirMock.mockReturnValue(appDir);

      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('risky');
      clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(yes);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.log.warn).toHaveBeenCalledWith(expect.stringMatching(/requests high-risk Kernel access for role app-[\s\S]*high-risk.*policy: write/));
      expect(clack.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/high-risk Kernel access/), initialValue: false }));
      const { spec } = parseYaml(readFileSync(join(dir, 'mdk.yaml'), 'utf8')) as { spec: { rbac: { roles: Array<{ name: string }> } } };
      expect(spec.rbac.roles.some((r) => r.name.startsWith('app-')), `granted on ${yes}`).toBe(yes);
      if (!yes) expect(clack.log.warn).toHaveBeenCalledWith(expect.stringMatching(/is not granted in spec\.rbac; review it, then run `mdk rbac init`/));
    }
  });

  it('warns instead of crashing on an app whose name is a Kernel resource', async () => {
    const dir = makeTmpDir();
    const appDir = makeTmpDir();
    mkdirSync(join(appDir, 'plugin', 'controllers'), { recursive: true });
    writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'actions', version: '0.1.0' }));
    writeFileSync(join(appDir, 'mdk-app.yaml'), 'id: com.example.a\nversion: 0.1.0\ndisplayName: A\npermissions: [{ resources: [workers], verbs: [list] }]\n');
    writeFileSync(join(appDir, 'plugin', 'mdk-plugin.json'), JSON.stringify({ name: 'a', version: '0.1.0', routes: [{ id: 'a.s', handler: './controllers/s.js', http: { method: 'GET', path: '/s' } }] }));
    writeFileSync(join(appDir, 'plugin', 'controllers', 's.js'), 'module.exports = async () => ({})\n');
    resolveProjectPackageDirMock.mockReturnValue(appDir);

    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('reserved');
    clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['actions']);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringMatching(/not granted in spec\.rbac \(ERR_RBAC_APP_NAME_RESERVED/));
    expect(existsSync(join(dir, 'mdk.yaml'))).toBe(true);
  });

  it('warns instead of granting an installed app whose manifest is not valid', async () => {
    const dir = makeTmpDir();
    const appDir = makeTmpDir();
    writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'pkg-gateway-a', version: '0.1.0' }));
    writeFileSync(join(appDir, 'mdk-app.yaml'), 'id: com.example.a\nversion: 0.1.0\ndisplayName: A\n');
    resolveProjectPackageDirMock.mockReturnValue(appDir);

    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('ungranted');
    clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringMatching(/not granted in spec\.rbac \(.*"permissions" is required.*\); fix it, then run `mdk rbac init`/));
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).not.toContain('app-');
  });

  it('walks the full path: a catalog worker, an app, dashboard and skill', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('full-stack');
    clack.select.mockResolvedValueOnce('cursor');
    clack.confirm
      .mockResolvedValueOnce(true) // add UI dashboard
      .mockResolvedValueOnce(true) // install skill
      .mockResolvedValueOnce(true); // write mdk.yaml
    clack.multiselect.mockResolvedValueOnce(['pkg-worker-a']).mockResolvedValueOnce(['pkg-gateway-a']);

    findCatalogWorkerMock.mockImplementation((pkg: string) =>
      pkg === 'pkg-worker-a' ? { value: pkg, label: pkg, hint: 'h', repoPath: 'backend/workers/a' } : undefined,
    );
    createDashboardMock.mockResolvedValue({ ok: true, appPath: join(dir, 'apps', 'full-stack-dashboard') });
    installSkillMock.mockReturnValue({ ok: true, message: 'installed' });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(addFileDependencyMock).toHaveBeenCalledWith(join(dir), 'pkg-worker-a', join(CLONE, 'backend/workers/a'));
    expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['pkg-gateway-a'], true, INSTALL_HARDENING);
    expect(createDashboardMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'full-stack-dashboard', parentDir: join(dir) }),
    );
    expect(installSkillMock).toHaveBeenCalledWith('cursor', join(dir));

    const yaml = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
    expect(yaml).toContain('port: 3847');
  });

  describe('catalog workers come from a clone of github.com/tetherto/mdk', () => {
    const catalogWorker = (pkg: string) =>
      pkg.startsWith('pkg-worker') ? { value: pkg, label: pkg, hint: 'h', repoPath: `backend/workers/${pkg}` } : undefined;

    function answer(dir: string, workers: string[], apps: string[]) {
      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('clone-stack');
      clack.confirm
        .mockResolvedValueOnce(false) // add UI dashboard
        .mockResolvedValueOnce(false) // install skill
        .mockResolvedValueOnce(true); // write mdk.yaml
      clack.multiselect.mockResolvedValueOnce(workers).mockResolvedValueOnce(apps);
      findCatalogWorkerMock.mockImplementation(catalogWorker);
    }

    it('clones the repo, installs only the selected workers there and links each from the clone', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a', 'pkg-worker-b'], ['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      const clone = CLONE;
      expect(ensureMdkCloneMock).toHaveBeenCalledTimes(1);
      expect(installCloneWorkersMock).toHaveBeenCalledWith(clone, ['backend/workers/pkg-worker-a', 'backend/workers/pkg-worker-b']);
      expect(addFileDependencyMock).toHaveBeenCalledWith(join(dir), 'pkg-worker-a', join(clone, 'backend/workers/pkg-worker-a'));
      expect(addFileDependencyMock).toHaveBeenCalledWith(join(dir), 'pkg-worker-b', join(clone, 'backend/workers/pkg-worker-b'));
      // Workers never go to npm by name: only the app does.
      expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['pkg-gateway-a'], true, INSTALL_HARDENING);
      expect(resolveCatalogPackageMock).not.toHaveBeenCalledWith(expect.objectContaining({ value: 'pkg-worker-a' }));
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toContain('package: pkg-worker-a');
    });

    it('installs a vendor-built worker from its own GitHub repo, beside one from the clone, and prints its setup note', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a', 'ext-worker'], []);
      findCatalogWorkerMock.mockImplementation((pkg: string) =>
        pkg === 'ext-worker'
          ? { value: pkg, label: pkg, hint: 'h', source: 'github:vendor/ext-worker', deviceOpts: { accounts: ['x'] }, setup: 'set your account.' }
          : catalogWorker(pkg),
      );

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(installCloneWorkersMock).toHaveBeenCalledWith(CLONE, ['backend/workers/pkg-worker-a']);
      expect(addFileDependencyMock).toHaveBeenCalledTimes(1);
      expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['github:vendor/ext-worker'], true, INSTALL_HARDENING);
      expect(clack.log.warn).toHaveBeenCalledWith('ext-worker: set your account.');
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toContain('package: ext-worker');
    });

    it('skips a worker the reused clone does not have, and still installs the rest and the apps', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a', 'pkg-worker-new'], ['pkg-gateway-a']);
      ensureMdkCloneMock.mockReturnValue({ ok: true, dir: CLONE, reused: true, ref: 'v1.0.0', commit: 'old1234' });
      fsControl.missingFromClone.add('backend/workers/pkg-worker-new');

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.log.warn).toHaveBeenCalledWith(
        expect.stringContaining(`pkg-worker-new is not in the MDK source at ${CLONE} (v1.0.0 @ old1234)`),
      );
      expect(installCloneWorkersMock).toHaveBeenCalledWith(CLONE, ['backend/workers/pkg-worker-a']);
      expect(addFileDependencyMock).toHaveBeenCalledTimes(1);
      expect(addFileDependencyMock).toHaveBeenCalledWith(join(dir), 'pkg-worker-a', join(CLONE, 'backend/workers/pkg-worker-a'));
      expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['pkg-gateway-a'], true, INSTALL_HARDENING);
    });

    it('installs nothing in the clone when it has none of the selected workers', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-new'], []);
      fsControl.missingFromClone.add('backend/workers/pkg-worker-new');

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(installCloneWorkersMock).not.toHaveBeenCalled();
      expect(addFileDependencyMock).not.toHaveBeenCalled();
    });

    it('writes the relink recipe for the linked clone workers into the README', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a'], []);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      const readme = readFileSync(join(dir, 'README.md'), 'utf8');
      expect(readme).toContain('## Catalog workers');
      expect(readme).toContain('npm install --ignore-scripts -w backend/workers/pkg-worker-a');
      // The folder onboard really cloned into, and the ref and commit the workers came from.
      expect(readme).toContain(`in \`${CLONE}\` (v1.0.0, commit abc1234)`);
      expect(readme).toContain(`git clone --depth 1 --branch v1.0.0 https://github.com/tetherto/mdk ${CLONE}`);
      expect(readme).toContain(`npm install --ignore-scripts ${join(CLONE, 'backend/workers/pkg-worker-a')}`);
    });

    it('passes on why the workers do not come from the release tag', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a'], []);
      const warning = 'v1.0.0 could not be fetched from https://github.com/tetherto/mdk (not found), so the workers come from main @ def5678 and may not match this CLI.';
      ensureMdkCloneMock.mockReturnValue({ ok: true, dir: CLONE, reused: false, ref: 'main', commit: 'def5678', warning });

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.log.warn).toHaveBeenCalledWith(warning);
      expect(readFileSync(join(dir, 'README.md'), 'utf8')).toContain('(main, commit def5678)');
    });

    it('does not clone when no catalog worker is selected', async () => {
      const dir = makeTmpDir();
      answer(dir, [], ['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(ensureMdkCloneMock).not.toHaveBeenCalled();
      expect(installCloneWorkersMock).not.toHaveBeenCalled();
    });

    it('warns and says how to clone by hand when the clone fails, and still installs the apps', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a'], ['pkg-gateway-a']);
      ensureMdkCloneMock.mockReturnValue({ ok: false, dir: CLONE, message: 'git was not found on PATH.' });

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(installCloneWorkersMock).not.toHaveBeenCalled();
      expect(addFileDependencyMock).not.toHaveBeenCalled();
      expect(clack.log.message).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`git clone --depth 1 --branch v\\S+ https://github.com/tetherto/mdk ${CLONE}`)),
      );
      expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['pkg-gateway-a'], true, INSTALL_HARDENING);
    });

    it('still links the workers when installing their dependencies in the clone fails, and says so', async () => {
      const dir = makeTmpDir();
      answer(dir, ['pkg-worker-a'], []);
      installCloneWorkersMock.mockReturnValue({ ok: false, message: 'npm install exited with code 1.' });

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('Worker dependencies not installed: npm install exited'));
      expect(addFileDependencyMock).toHaveBeenCalledWith(
        join(dir),
        'pkg-worker-a',
        join(CLONE, 'backend/workers/pkg-worker-a'),
      );
    });
  });

  it('bails after a write failure while writing project files', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    fsControl.failWrite = new Error('disk full');
    const exitSpy = mockProcessExit();

    await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
      ProcessExitSignal,
    );

    expect(clack.log.error).toHaveBeenCalledWith('disk full');
    expect(clack.cancel).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('declines to proceed at the review step, which also bails', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false); // do not write mdk.yaml
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const exitSpy = mockProcessExit();

    await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
      ProcessExitSignal,
    );

    expect(existsSync(join(dir, 'mdk.yaml'))).toBe(false);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  describe('cancelling at each individual prompt bails with no side effects', () => {
    const cases: Array<{
      name: string;
      text?: unknown[];
      select?: unknown[];
      confirm?: unknown[];
      multiselect?: unknown[];
    }> = [
      { name: 'stack name', text: ['d', CANCEL] },
      { name: 'worker plugins', text: ['d', 's'], multiselect: [CANCEL] },
      { name: 'apps', text: ['d', 's'], multiselect: [[], CANCEL] },
      { name: 'add UI dashboard', text: ['d', 's'], confirm: [CANCEL], multiselect: [[], []] },
      {
        name: 'install skill',
        text: ['d', 's'],
        confirm: [true, CANCEL],
        multiselect: [[], []],
      },
      {
        name: 'coding-agent client',
        text: ['d', 's'],
        select: [CANCEL],
        confirm: [true, true],
        multiselect: [[], []],
      },
      {
        name: 'final review (write mdk.yaml)',
        text: ['d', 's'],
        confirm: [true, false, CANCEL],
        multiselect: [[], []],
      },
    ];

    for (const c of cases) {
      it(`bails when the "${c.name}" prompt is cancelled`, async () => {
        (c.text ?? []).forEach((v) => clack.text.mockResolvedValueOnce(v));
        (c.select ?? []).forEach((v) => clack.select.mockResolvedValueOnce(v));
        (c.confirm ?? []).forEach((v) => clack.confirm.mockResolvedValueOnce(v));
        (c.multiselect ?? []).forEach((v) => clack.multiselect.mockResolvedValueOnce(v));
        mockProcessExit();

        await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
          ProcessExitSignal,
        );
        expect(clack.cancel).toHaveBeenCalledWith(expect.stringContaining('cancelled'));
      });
    }
  });

  it('re-running against an existing project hits the present-manifest/gitignore branches, seeds a device for every worker and surfaces install/skill/dashboard failures', async () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'mdk.yaml'), 'kind: Stack\n', 'utf8');
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'x', workspaces: ['workers/*', 'plugins/*'] }),
      'utf8',
    );
    writeFileSync(join(dir, '.gitignore'), '.mdk/\n', 'utf8');

    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('seed-stack');
    clack.select.mockResolvedValueOnce('claude');
    clack.confirm
      .mockResolvedValueOnce(true) // add UI dashboard
      .mockResolvedValueOnce(true) // install skill
      .mockResolvedValueOnce(true); // overwrite mdk.yaml
    clack.multiselect.mockResolvedValueOnce(['pkg-worker-seeded']).mockResolvedValueOnce(['pkg-gateway-a']);

    findCatalogWorkerMock.mockImplementation((pkg: string) =>
      pkg === 'pkg-worker-seeded' ? { value: pkg, label: pkg, hint: 'h', mock: true } : undefined,
    );
    resolveCatalogPackageMock.mockReturnValue({ packageName: 'pkg-worker-seeded', bundled: false });
    installPackagesMock.mockReturnValue({ ok: false, message: 'network down' });
    installSkillMock.mockReturnValue({ ok: false, message: 'no client', detail: 'try again later' });
    createDashboardMock.mockResolvedValue({ ok: false, message: 'fetch failed', detail: 'timeout' });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['pkg-worker-seeded', 'pkg-gateway-a'], true, INSTALL_HARDENING);
    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('network down'));
    expect(clack.log.message).toHaveBeenCalledWith(expect.stringContaining('npm install pkg-worker-seeded'));
    expect(installSkillMock).toHaveBeenCalledWith('claude', join(dir));
    expect(clack.log.message).toHaveBeenCalledWith(expect.stringContaining('try again later'));
    expect(createDashboardMock).toHaveBeenCalled();
    expect(clack.log.message).toHaveBeenCalledWith(expect.stringContaining('timeout'));

    const yaml = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
    expect(yaml).toContain('devices');
  });

  it('defaults to keeping an existing mdk.yaml, and backs it up when told to overwrite it', async () => {
    const dir = makeTmpDir();
    const previous = 'kind: Stack\nspec:\n  workers:\n    - name: rig\n';
    writeFileSync(join(dir, 'mdk.yaml'), previous, 'utf8');
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ initialValue: false }));
    const backups = readdirSync(dir).filter((f) => /^mdk\.yaml\..+\.bak$/.test(f));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(dir, backups[0]), 'utf8')).toBe(previous);
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).not.toBe(previous);
    expect(clack.log.message).toHaveBeenCalledWith(expect.stringContaining(backups[0]));
  });

  describe('when mdk.yaml is overwritten', () => {
    const previous = 'kind: Stack\n';
    const backup = 'mdk.yaml.2026-01-02T03-04-05.678.bak';

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-01-02T03:04:05.678Z'));
      clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    });
    afterEach(() => vi.useRealTimers());

    function projectWithSpec(): string {
      const dir = makeTmpDir();
      writeFileSync(join(dir, 'mdk.yaml'), previous, 'utf8');
      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
      return dir;
    }

    it('names the backup when a later write fails', async () => {
      const dir = projectWithSpec();
      fsControl.failWrite = new Error('disk full');
      mockProcessExit();

      await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(ProcessExitSignal);

      expect(readFileSync(join(dir, backup), 'utf8')).toBe(previous);
      expect(clack.log.message).toHaveBeenCalledWith(
        expect.stringContaining(`mdk.yaml may be incomplete — the previous one is at ${backup}`),
      );
    });

    it('never replaces an earlier backup with the same name', async () => {
      const dir = projectWithSpec();
      writeFileSync(join(dir, backup), 'earlier backup\n', 'utf8');
      mockProcessExit();

      await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(ProcessExitSignal);

      expect(readFileSync(join(dir, backup), 'utf8')).toBe('earlier backup\n');
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(previous);
      expect(clack.log.error).toHaveBeenCalledWith(expect.stringContaining('EEXIST'));
    });
  });

  it('logs a warning and skips the worker when linking a catalog worker fails', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce(['pkg-worker-fail-link']).mockResolvedValueOnce([]);

    findCatalogWorkerMock.mockReturnValue({ value: 'pkg-worker-fail-link', label: 'fail', hint: 'h', repoPath: 'backend/workers/x' });
    addFileDependencyMock.mockImplementation(() => {
      throw new Error('no package.json');
    });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('Could not link'));
    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('no package.json'));
    expect(installPackagesMock).not.toHaveBeenCalled();
    // Only the CLI the new package.json lists is left to install.
    expect(clack.log.step).toHaveBeenCalledWith(expect.stringContaining('Installing 1 package'));
    expect(installDepsMock).toHaveBeenCalledWith(join(dir));
  });

  it('reflects a hit environment (old Node, existing git/spec, a detected agent client) in the review panel and default client', async () => {
    detectEnvironmentMock.mockReturnValue({
      nodeVersion: '18.0.0',
      nodeOk: false,
      packageManager: 'pnpm',
      git: true,
      existingSpec: true,
      agentClient: 'cursor',
    });
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    // A package with no catalog entry at all — exercises the "unknown package" paths.
    clack.multiselect.mockResolvedValueOnce(['unknown-pkg']).mockResolvedValueOnce([]);
    findCatalogWorkerMock.mockReturnValue(undefined);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    const yaml = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
    expect(yaml).toContain('port: 3847');
    expect(yaml).toContain('port: 3848');
    expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['unknown-pkg'], true, INSTALL_HARDENING);
  });

  it('installs a catalog app from its source and keeps its package name in mdk.yaml', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('src-stack');
    clack.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);
    findCatalogAppMock.mockReturnValue({ value: 'pkg-gateway-a', label: 'pkg-gateway-a', hint: 'h', source: 'github:org/pkg-gateway-a' });
    resolveCatalogPackageMock.mockReturnValue({ packageName: 'pkg-gateway-a', bundled: false });
    // What npm leaves behind for a GitHub dependency: the bare spec in package.json,
    // the resolved commit only in the lockfile.
    const sha = 'a'.repeat(40);
    installPackagesMock.mockImplementation(((target: string) => {
      const pkgFile = join(target, 'package.json');
      const pkgJson = JSON.parse(readFileSync(pkgFile, 'utf8'));
      pkgJson.dependencies = { ...(pkgJson.dependencies ?? {}), 'pkg-gateway-a': 'github:org/pkg-gateway-a' };
      writeFileSync(pkgFile, JSON.stringify(pkgJson, null, 2) + '\n');
      writeFileSync(join(target, 'package-lock.json'), JSON.stringify({
        packages: {
          '': { dependencies: { 'pkg-gateway-a': 'github:org/pkg-gateway-a' } },
          'node_modules/pkg-gateway-a': { resolved: `git+ssh://git@github.com/org/pkg-gateway-a.git#${sha}` },
        },
      }, null, 2) + '\n');
      return { ok: true };
    }) as never);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(installPackagesMock).toHaveBeenCalledWith(join(dir), ['github:org/pkg-gateway-a'], true, INSTALL_HARDENING);
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toContain('package: pkg-gateway-a');
    // The catalog source is pinned to the commit it resolved to, not left following the branch.
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies['pkg-gateway-a']).toBe(`github:org/pkg-gateway-a#${sha}`);
  });

  it('installs via installDeps (no registry packages) when only a catalog worker is linked, counting the CLI', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce(['pkg-worker-a']).mockResolvedValueOnce([]);

    findCatalogWorkerMock.mockReturnValue({ value: 'pkg-worker-a', label: 'pkg-worker-a', hint: 'h', repoPath: 'backend/workers/a' });
    installDepsMock.mockReturnValue({ ok: false, message: 'no net' });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.step).toHaveBeenCalledWith(expect.stringContaining('Installing 2 packages'));
    expect(installDepsMock).toHaveBeenCalledWith(join(dir));
    expect(installPackagesMock).not.toHaveBeenCalled();
    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('no net'));
    expect(clack.log.message).toHaveBeenCalledWith(expect.stringContaining('Install manually: npm install'));
  });

  it('leaves an existing package.json untouched and updates a .gitignore missing MDK content', async () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'preexisting' }), 'utf8');
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n', 'utf8');

    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.message).not.toHaveBeenCalledWith(expect.stringContaining('Updated package.json'));
    expect(clack.log.message).not.toHaveBeenCalledWith(expect.stringContaining('Created package.json'));
    expect(clack.log.message).toHaveBeenCalledWith(expect.stringContaining('Updated .gitignore'));
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))).toEqual({ name: 'preexisting' });
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toContain('.mdk/');
  });

  it('prints the first-operator step and the dashboard run target in next steps', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(true) // add UI dashboard
      .mockResolvedValueOnce(false) // skill
      .mockResolvedValueOnce(true); // write mdk.yaml
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    createDashboardMock.mockResolvedValue({ ok: true, appPath: join(dir, 'apps', 'my-stack-dashboard') });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    const [text] = clack.note.mock.calls.at(-1) as [string, unknown];
    expect(text).toContain('mdk run');
    expect(text).toContain('mdk user add <name> --admin');
    expect(text.indexOf('mdk run')).toBeLessThan(text.indexOf('mdk user add <name> --admin'));
    expect(text).toContain('mdk run dashboard');
    expect(text).not.toContain('npm run dev');
  });

  it('says the npm error can be ignored when the dashboard install succeeded on its retry', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(true) // add UI dashboard
      .mockResolvedValueOnce(false) // skill
      .mockResolvedValueOnce(true); // write mdk.yaml
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    createDashboardMock.mockResolvedValue({ ok: true, appPath: join(dir, 'apps', 'my-stack-dashboard'), installRetried: true });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.message).toHaveBeenCalledWith(
      expect.stringContaining('npm install failed, so it was retried with --legacy-peer-deps; the npm error above can be ignored.'),
    );
    expect(clack.log.warn).not.toHaveBeenCalledWith(expect.stringContaining('Dashboard dependencies not installed'));
  });

  it('reports two seed devices (plural) and an empty dashboard app path without an "at ..." suffix', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(true) // add UI dashboard
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce(['pkg-worker-one', 'pkg-worker-two']).mockResolvedValueOnce([]);

    findCatalogWorkerMock.mockImplementation((pkg: string) => ({ value: pkg, label: pkg, hint: 'h', mock: true }));
    resolveCatalogPackageMock.mockReturnValue({ packageName: 'x', bundled: false });
    createDashboardMock.mockResolvedValue({ ok: true, appPath: '' });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.note).toHaveBeenCalledWith(
      expect.stringContaining('seed devices are'),
      expect.anything(),
    );
  });

  it('logs a stringified (non-Error) failure when writing project files throws a plain value', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    fsControl.failWrite = 'disk on fire';
    mockProcessExit();

    await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
      ProcessExitSignal,
    );

    expect(clack.log.error).toHaveBeenCalledWith('disk on fire');
  });

  describe('plugin setup questions', () => {
    function writeAuthFixture(): string {
      const pluginDir = makeTmpDir();
      writeFileSync(
        join(pluginDir, 'mdk-plugin.json'),
        JSON.stringify({
          name: '@tetherto/mdk-plugin-auth',
          setup: [
            { key: 'google.clientId', prompt: 'Google OAuth client ID', type: 'string', required: true },
            { key: 'google.clientSecret', prompt: 'Google OAuth client secret', type: 'secret', required: true },
            { key: 'auth.superAdmin', prompt: 'Super admin email', type: 'string', required: true },
          ],
        }),
        'utf8',
      );
      return pluginDir;
    }

    it('links the bundled auth plugin and asks its setup questions after install', async () => {
      const dir = makeTmpDir();
      const pluginDir = writeAuthFixture();
      findCatalogAppMock.mockImplementation((pkg: string) =>
        pkg === '@tetherto/mdk-plugin-auth'
          ? { value: pkg, label: 'mdk-plugin-auth', hint: 'h', repoPath: 'backend/apps/auth' }
          : undefined,
      );
      resolveCatalogPackageMock.mockReturnValue({
        packageName: '@tetherto/mdk-plugin-auth',
        bundled: true,
        checkoutDir: pluginDir,
      });

      clack.text
        .mockResolvedValueOnce(dir)
        .mockResolvedValueOnce('auth-stack')
        .mockResolvedValueOnce('client-id-123') // google.clientId
        .mockResolvedValueOnce('root@example.com'); // auth.superAdmin
      clack.password.mockResolvedValueOnce('shhh'); // google.clientSecret
      clack.confirm
        .mockResolvedValueOnce(false) // add UI dashboard
        .mockResolvedValueOnce(false) // install skill
        .mockResolvedValueOnce(true); // write mdk.yaml
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['@tetherto/mdk-plugin-auth']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(addFileDependencyMock).toHaveBeenCalledWith(join(dir), '@tetherto/mdk-plugin-auth', pluginDir);
      expect(installDepsMock).toHaveBeenCalled();
      expect(installPackagesMock).not.toHaveBeenCalled();
      // Asked before the spec write, so the post-install pass skips it; the one
      // resolve is the grant pass, which finds it not installed and moves on.
      expect(resolveProjectPackageDirMock).toHaveBeenCalledTimes(1);

      // The answers belong to the plugin's own entry, not the gateway config.
      const spec = parseYaml(readFileSync(join(dir, 'mdk.yaml'), 'utf8')) as {
        spec: {
          gateway: { config: Record<string, unknown> };
          apps: Array<{ name: string; package: string; config: Record<string, unknown> }>;
        };
      };
      expect(spec.spec.apps[0]).toEqual({
        name: 'auth',
        package: '@tetherto/mdk-plugin-auth',
        config: {
          // The secret stays out of the committed spec: a placeholder here,
          // the value in the gitignored, owner-only .env.
          google: { clientId: 'client-id-123', clientSecret: '${MDK_AUTH_GOOGLE_CLIENTSECRET}' },
          auth: { superAdmin: 'root@example.com' },
        },
      });
      expect(spec.spec.gateway.config).toEqual({});
      expect(readFileSync(join(dir, '.env'), 'utf8')).toBe("MDK_AUTH_GOOGLE_CLIENTSECRET='shhh'\n");
      expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toMatch(/^\.env$/m);
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).not.toContain('shhh');
    });

    it('bails on a cancelled bundled setup question before mdk.yaml exists', async () => {
      const dir = makeTmpDir();
      const pluginDir = writeAuthFixture();
      findCatalogAppMock.mockReturnValue({
        value: '@tetherto/mdk-plugin-auth',
        label: 'mdk-plugin-auth',
        hint: 'h',
        repoPath: 'backend/apps/auth',
      });
      resolveCatalogPackageMock.mockReturnValue({
        packageName: '@tetherto/mdk-plugin-auth',
        bundled: true,
        checkoutDir: pluginDir,
      });

      clack.text
        .mockResolvedValueOnce(dir)
        .mockResolvedValueOnce('auth-stack')
        .mockResolvedValueOnce('client-id-123');
      clack.password.mockResolvedValueOnce(CANCEL);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['@tetherto/mdk-plugin-auth']);
      mockProcessExit();

      await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
        ProcessExitSignal,
      );
      expect(existsSync(join(dir, 'mdk.yaml'))).toBe(false);
    });

    it('asks nothing upfront for a bundled plugin without setup questions', async () => {
      const dir = makeTmpDir();
      const pluginDir = makeTmpDir();
      writeFileSync(join(pluginDir, 'mdk-plugin.json'), JSON.stringify({ name: 'pkg-gateway-a' }), 'utf8');
      findCatalogAppMock.mockReturnValue({
        value: 'pkg-gateway-a',
        label: 'pkg-gateway-a',
        hint: 'h',
        repoPath: 'backend/apps/plain',
      });
      resolveCatalogPackageMock.mockReturnValue({
        packageName: 'pkg-gateway-a',
        bundled: true,
        checkoutDir: pluginDir,
      });

      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
      clack.confirm
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(existsSync(join(dir, 'mdk.yaml'))).toBe(true);
      expect(clack.text).toHaveBeenCalledTimes(2);
    });

    it('skips the upfront questions for a bundled plugin with a malformed manifest', async () => {
      const dir = makeTmpDir();
      const pluginDir = makeTmpDir();
      writeFileSync(join(pluginDir, 'mdk-plugin.json'), 'not json', 'utf8');
      findCatalogAppMock.mockReturnValue({
        value: 'pkg-gateway-a',
        label: 'pkg-gateway-a',
        hint: 'h',
        repoPath: 'backend/apps/broken',
      });
      resolveCatalogPackageMock.mockReturnValue({
        packageName: 'pkg-gateway-a',
        bundled: true,
        checkoutDir: pluginDir,
      });

      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
      clack.confirm
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(existsSync(join(dir, 'mdk.yaml'))).toBe(true);
      expect(clack.password).not.toHaveBeenCalled();
    });

    it('warns when a bundled app is unavailable outside the checkout', async () => {
      const dir = makeTmpDir();
      findCatalogAppMock.mockReturnValue({
        value: 'pkg-gateway-a',
        label: 'pkg-gateway-a',
        hint: 'h',
        repoPath: 'backend/apps/gone',
      });
      resolveCatalogPackageMock.mockImplementation((entry: { value: string }) =>
        entry.value === 'pkg-gateway-a'
          ? { packageName: 'pkg-gateway-a', bundled: false, unavailable: true }
          : { packageName: entry.value, bundled: false },
      );

      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
      clack.confirm
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('pkg-gateway-a'));
      // Not on npm: asking npm for it would only 404.
      expect(installPackagesMock).not.toHaveBeenCalled();
    });

    it('bails when a plugin setup question is cancelled', async () => {
      const dir = makeTmpDir();
      resolveProjectPackageDirMock.mockReturnValue(writeAuthFixture());

      clack.text
        .mockResolvedValueOnce(dir)
        .mockResolvedValueOnce('my-stack')
        .mockResolvedValueOnce('client-id-123');
      clack.password.mockResolvedValueOnce(CANCEL);
      clack.confirm
        .mockResolvedValueOnce(false) // add UI dashboard
        .mockResolvedValueOnce(false) // install skill
        .mockResolvedValueOnce(true); // write mdk.yaml
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);
      mockProcessExit();

      await expect(buildProgram().parseAsync(['node', 'mdk', 'onboard'])).rejects.toThrow(
        ProcessExitSignal,
      );
      expect(clack.cancel).toHaveBeenCalled();
    });

    it('asks an installed external plugin\'s setup questions and patches mdk.yaml', async () => {
      const dir = makeTmpDir();
      const pluginDir = makeTmpDir();
      writeFileSync(
        join(pluginDir, 'mdk-plugin.json'),
        JSON.stringify({
          name: 'pkg-gateway-a',
          setup: [{ key: 'alerts.webhook', prompt: 'Webhook URL', type: 'string', required: true }],
        }),
        'utf8',
      );
      resolveProjectPackageDirMock.mockReturnValue(pluginDir);

      clack.text
        .mockResolvedValueOnce(dir)
        .mockResolvedValueOnce('ext-stack')
        .mockResolvedValueOnce('https://hooks.example.com/x'); // alerts.webhook
      clack.confirm
        .mockResolvedValueOnce(false) // add UI dashboard
        .mockResolvedValueOnce(false) // install skill
        .mockResolvedValueOnce(true); // write mdk.yaml
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(resolveProjectPackageDirMock).toHaveBeenCalledWith(join(dir), 'pkg-gateway-a');
      const yaml = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      expect(yaml).toContain('webhook: https://hooks.example.com/x');
    });

    it('writes an installed plugin\'s secret answer to .env, not mdk.yaml', async () => {
      const dir = makeTmpDir();
      const pluginDir = makeTmpDir();
      writeFileSync(
        join(pluginDir, 'mdk-plugin.json'),
        JSON.stringify({
          name: 'pkg-gateway-a',
          setup: [{ key: 'alerts.apiKey', prompt: 'API key', type: 'secret', required: true }],
        }),
        'utf8',
      );
      resolveProjectPackageDirMock.mockReturnValue(pluginDir);

      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('ext-stack');
      clack.password.mockResolvedValueOnce('k3y');
      clack.confirm
        .mockResolvedValueOnce(false) // add UI dashboard
        .mockResolvedValueOnce(false) // install skill
        .mockResolvedValueOnce(true); // write mdk.yaml
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      const yaml = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      const parsed = parseYaml(yaml) as { spec: { apps: Array<{ config: unknown }> } };
      expect(parsed.spec.apps[0].config).toEqual({
        alerts: { apiKey: '${MDK_PKG_GATEWAY_A_ALERTS_APIKEY}' },
      });
      expect(yaml).not.toContain('k3y');
      expect(readFileSync(join(dir, '.env'), 'utf8')).toContain("MDK_PKG_GATEWAY_A_ALERTS_APIKEY='k3y'");
    });

    it('warns when the setup answers cannot be written back to mdk.yaml', async () => {
      const dir = makeTmpDir();
      const pluginDir = makeTmpDir();
      writeFileSync(
        join(pluginDir, 'mdk-plugin.json'),
        JSON.stringify({
          name: 'pkg-gateway-a',
          setup: [{ key: 'alerts.webhook', prompt: 'Webhook URL', type: 'string' }],
        }),
        'utf8',
      );
      resolveProjectPackageDirMock.mockReturnValue(pluginDir);
      applyToStackFileMock.mockReturnValueOnce(false);

      clack.text
        .mockResolvedValueOnce(dir)
        .mockResolvedValueOnce('ext-stack')
        .mockResolvedValueOnce('https://hooks.example.com/x');
      clack.confirm
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      expect(clack.log.warn).toHaveBeenCalledWith(
        expect.stringContaining('add them manually under its config in spec.apps'),
      );
    });

    it('skips external plugins without questions or that failed to install', async () => {
      const dir = makeTmpDir();
      clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
      clack.confirm
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      clack.multiselect.mockResolvedValueOnce([]).mockResolvedValueOnce(['pkg-gateway-a']);

      await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

      const yaml = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      expect(yaml).toContain('pkg-gateway-a');
      expect(clack.password).not.toHaveBeenCalled();
    });
  });

  it('logs a stringified (non-Error) failure when linking a catalog worker throws a plain value', async () => {
    const dir = makeTmpDir();
    clack.text.mockResolvedValueOnce(dir).mockResolvedValueOnce('my-stack');
    clack.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clack.multiselect.mockResolvedValueOnce(['pkg-worker-fail-link']).mockResolvedValueOnce([]);

    findCatalogWorkerMock.mockReturnValue({ value: 'pkg-worker-fail-link', label: 'fail', hint: 'h', repoPath: 'backend/workers/x' });
    addFileDependencyMock.mockImplementation(() => {
      throw 'nope';
    });

    await buildProgram().parseAsync(['node', 'mdk', 'onboard']);

    expect(clack.log.warn).toHaveBeenCalledWith(expect.stringContaining('nope'));
  });
});
