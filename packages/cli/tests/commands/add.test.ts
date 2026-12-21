import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

const addPackageMock = vi.hoisted(() => vi.fn());
const downloadAppModelMock = vi.hoisted(() => vi.fn(async () => ({ status: 'none' })));
vi.mock('../../src/lib/add-package.js', () => ({ addPackage: addPackageMock }));
vi.mock('../../src/lib/app-model.js', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/app-model.js')>('../../src/lib/app-model.js');
  return {
    AGENT_APP_PACKAGE: actual.AGENT_APP_PACKAGE,
    isOfficialAgentSource: actual.isOfficialAgentSource,
    downloadAppModel: downloadAppModelMock,
  };
});

const { registerAdd } = await import('../../src/commands/add.js');

function run(...args: string[]): Promise<Command> {
  const program = new Command();
  program.exitOverride();
  registerAdd(program);
  return program.parseAsync(['node', 'mdk', 'add', ...args]);
}

afterEach(() => {
  vi.restoreAllMocks();
  addPackageMock.mockReset();
  downloadAppModelMock.mockReset();
  downloadAppModelMock.mockResolvedValue({ status: 'none' });
  process.exitCode = undefined;
});

describe('mdk add', () => {
  it('passes the source and options through and reports what changed', async () => {
    addPackageMock.mockReturnValue({
      ok: true,
      packageName: '@your-org/ops',
      reference: '@your-org/ops',
      instanceName: 'ops',
      stackFile: 'added',
      installed: false,
    });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('app', '@your-org/ops', '--dir', 'proj', '--name', 'ops', '--no-install');
    expect(addPackageMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'app', source: '@your-org/ops', dir: 'proj', name: 'ops', install: false, showPermissions: expect.any(Function) }),
    );
    const out = stdout.mock.calls.join('');
    expect(out).toContain('spec.apps');
    expect(out).toContain('@your-org/ops');
    expect(out).toContain('--no-install');
    expect(process.exitCode).toBeUndefined();
  });

  it('reports a worker, an existing entry and the missing device options', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({ ok: true, packageName: 'w', reference: 'w', instanceName: 'w', stackFile: 'exists', needsDeviceOpts: true });
    await run('worker', 'owner/repo');
    expect(addPackageMock).toHaveBeenCalledWith(expect.objectContaining({ kind: 'worker', source: 'owner/repo', dir: '.', install: true }));
    const out = stdout.mock.calls.join('');
    expect(out).toContain('already listed');
    expect(out).toContain('devices[].opts');

    stdout.mockClear();
    addPackageMock.mockReturnValue({ ok: true, packageName: 'w', reference: 'w', instanceName: 'w', stackFile: 'error' });
    await run('worker', 'w');
    expect(stdout.mock.calls.join('')).toContain('yourself');
  });

  it('names the sweep interval it seeded, and stays quiet when it seeded none', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const result = { ok: true, packageName: 'w', reference: 'w', instanceName: 'w', stackFile: 'added' };
    addPackageMock.mockReturnValue({ ...result, seededPollIntervalMs: 60000 });
    await run('worker', 'w');
    const out = stdout.mock.calls.join('');
    expect(out).toContain('telemetryPollIntervalMs');
    expect(out).toContain('60000');

    stdout.mockClear();
    addPackageMock.mockReturnValue(result);
    await run('worker', 'w');
    expect(stdout.mock.calls.join('')).not.toContain('telemetryPollIntervalMs');
  });

  it('names the device options it seeded from the example config', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const result = { ok: true, packageName: 'w', reference: 'w', instanceName: 'w', stackFile: 'added' };
    addPackageMock.mockReturnValue({ ...result, exampleDeviceOpts: { keys: ['address', 'password'], blanked: false } });
    await run('worker', 'w');
    const out = stdout.mock.calls.join('');
    expect(out).toContain('smoke.config.js');
    expect(out).toContain('address, password');
    expect(out).toContain('replace them before pointing this worker at hardware');

    stdout.mockClear();
    addPackageMock.mockReturnValue(result);
    await run('worker', 'w');
    expect(stdout.mock.calls.join('')).not.toContain('smoke.config.js');
  });

  it('folds the blanked keys into the no-mock note rather than adding a second one', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({
      ok: true,
      packageName: 'w',
      reference: 'w',
      instanceName: 'w',
      stackFile: 'added',
      needsDeviceOpts: true,
      exampleDeviceOpts: { keys: ['address', 'password'], blanked: true },
    });
    await run('worker', 'w');
    const out = stdout.mock.calls.join('');
    expect(out).toContain('names address, password');
    expect(out).toContain('for you to set');
    expect(out).not.toContain('replace them before pointing');
  });

  it('explains blanked options for a package that has a mock but no port to redirect', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    // The F2Pool shape: `needsDeviceOpts` is false because a mock exists, but
    // the opts were still blanked — without its own note this printed nothing.
    addPackageMock.mockReturnValue({
      ok: true,
      packageName: 'w',
      reference: 'w',
      instanceName: 'w',
      stackFile: 'added',
      needsDeviceOpts: false,
      exampleDeviceOpts: { keys: ['accounts', 'apiUrl'], blanked: true },
    });
    await run('worker', 'w');
    const out = stdout.mock.calls.join('');
    expect(out).toContain('accounts, apiUrl');
    expect(out).toContain('sets no port');
    expect(out).toContain('Fill them in');
  });

  it('says so when the example config could not be read', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({
      ok: true,
      packageName: 'w',
      reference: 'w',
      instanceName: 'w',
      stackFile: 'added',
      exampleDeviceOpts: { error: 'no device' },
    });
    await run('worker', 'w');
    const out = stdout.mock.calls.join('');
    expect(out).toContain('could not read');
    expect(out).toContain('no device');
    expect(out).toContain('left as a placeholder');
  });

  it('takes --path instead of a source, and refuses both or neither', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({
      ok: true,
      packageName: 'w',
      reference: '../w',
      instanceName: 'w',
      stackFile: 'added',
      installed: false,
      declaredByPath: true,
    });
    await run('worker', '--path', '../w');
    expect(addPackageMock).toHaveBeenCalledWith(expect.objectContaining({ kind: 'worker', path: '../w' }));
    expect(stdout.mock.calls.join('')).toContain('referenced by path, not installed');

    addPackageMock.mockClear();
    await run('worker');
    expect(addPackageMock).not.toHaveBeenCalled();
    expect(stderr.mock.calls.join('')).toContain('--path <dir>');

    stderr.mockClear();
    addPackageMock.mockClear();
    await run('worker', 'w', '--path', '../w');
    expect(addPackageMock).not.toHaveBeenCalled();
    expect(stderr.mock.calls.join('')).toContain('not both');
  });

  it('passes --no-seed-opts through, so the package is not run', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({ ok: true, packageName: 'w', reference: 'w', instanceName: 'w', stackFile: 'added' });
    await run('worker', 'w', '--no-seed-opts');
    expect(addPackageMock).toHaveBeenCalledWith(expect.objectContaining({ seedDeviceOpts: false }));
  });

  it('fails when another package already holds the name, and leaves mdk.yaml alone', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({
      ok: false,
      message: 'spec.apps already has an app named "ops" with another package; mdk.yaml was not changed. package.json was restored.',
      stackFile: 'name-taken',
    });
    await run('app', '@your-org/ops');
    expect(stderr.mock.calls.join('')).toContain('spec.apps already has an app named "ops" with another package');
    expect(stdout.mock.calls.join('')).not.toContain('Added app');
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });

  it('says Updated, not Added, for an app mdk.yaml already lists', async () => {
    addPackageMock.mockReturnValue({ ok: true, packageName: '@your-org/ops', reference: '@your-org/ops', instanceName: 'ops', stackFile: 'exists', installed: true });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('app', '@your-org/ops');
    const out = stdout.mock.calls.join('');
    expect(out).toContain('Updated app');
    expect(out).toContain('already listed');
  });

  it('names the package.json dependency when npm ran', async () => {
    addPackageMock.mockReturnValue({
      ok: true,
      packageName: '@your-org/ops',
      reference: '@your-org/ops',
      instanceName: 'ops',
      stackFile: 'added',
      installed: true,
    });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('app', '@your-org/ops');
    const out = stdout.mock.calls.join('');
    expect(out).toMatch(/package\.json dependency @your-org\/ops/);
    expect(out).not.toContain('--no-install');
    // No stack runs in the test's project, so the step is the whole stack.
    expect(out).toMatch(/Run it: .*mdk run/);
    expect(out).not.toContain('mdk run app ops');
  });

  it('exits 1 with just the message when there is no list of errors', async () => {
    addPackageMock.mockReturnValue({ ok: false, message: 'npm install exited with code 1.' });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('worker', 'x');
    expect(stderr.mock.calls.join('')).toBe('error: npm install exited with code 1.\n');
    expect(process.exitCode).toBe(1);
  });

  it('prints the errors and exits 1 on failure', async () => {
    addPackageMock.mockReturnValue({ ok: false, message: 'not valid', errors: ['mdk-app.yaml: not found'] });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await run('app', 'x');
    expect(stderr.mock.calls.join('')).toMatch(/not valid[\s\S]*mdk-app\.yaml: not found/);
    expect(process.exitCode).toBe(1);
  });

  it('passes the permission flags through for an app only', async () => {
    addPackageMock.mockReturnValue({ ok: true, packageName: 'a', reference: 'a', instanceName: 'a', stackFile: 'exists' });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('app', 'a', '--accept-permissions');
    expect(addPackageMock).toHaveBeenLastCalledWith(expect.objectContaining({ acceptPermissions: true, keepPermissions: undefined }));
    await run('app', 'a', '--keep-permissions');
    expect(addPackageMock).toHaveBeenLastCalledWith(expect.objectContaining({ keepPermissions: true }));
    await expect(run('worker', 'w', '--accept-permissions')).rejects.toThrow(/unknown option/);
  });

  it("reports the app's credential, new, kept or missing", async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const base = { ok: true, packageName: 'a', reference: 'a', instanceName: 'tuner', stackFile: 'added' };
    addPackageMock.mockReturnValue({ ...base, credential: { file: '/p/.mdk/credentials/apps/tuner.json', created: true } });
    await run('app', 'a');
    expect(stdout.mock.calls.join('')).toMatch(/credential \/p\/\.mdk\/credentials\/apps\/tuner\.json \(new, private to this instance\)/);
    stdout.mockClear();
    addPackageMock.mockReturnValue({ ...base, credential: { file: '/f', created: false } });
    await run('app', 'a');
    expect(stdout.mock.calls.join('')).toMatch(/credential \/f \(kept\)/);
    stdout.mockClear();
    addPackageMock.mockReturnValue({ ...base, credential: { error: 'EACCES' } });
    await run('app', 'a');
    expect(stdout.mock.calls.join('')).toMatch(/no credential yet \(EACCES\); `mdk run` creates it/);
  });

  it("reports what install did to the app's role in spec.rbac", async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const base = { ok: true, packageName: 'a', reference: 'a', instanceName: 'tuner', stackFile: 'added' };
    const cases: Array<[string, boolean, RegExp, boolean]> = [
      ['add', true, /spec\.rbac role app-tuner grants app:tuner the Kernel access it requests/, true],
      ['replace', true, /replaced with what the app now requests/, true],
      ['remove', true, /removed: the app no longer requests Kernel access/, true],
      ['keep', true, /spec\.rbac role app-tuner left as it is/, true],
      ['record', true, /runs as app:tuner\n/, true],
      ['none', true, /runs as app:tuner \(no Kernel access requested\)/, false],
      ['add', false, /could not record app:tuner in mdk\.yaml/, false],
    ];
    for (const [action, written, line, apply] of cases) {
      stdout.mockClear();
      addPackageMock.mockReturnValue({ ...base, grant: { action, role: 'app-tuner', serviceAccount: 'app:tuner', written } });
      await run('app', 'a');
      const out = stdout.mock.calls.join('');
      expect(out, action).toMatch(line);
      expect(out.includes('mdk rbac apply'), `${action} mentions apply`).toBe(apply);
    }
  });

  it('downloads the app model by default, skips it with --no-model, and warns without failing on error', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const base = {
      ok: true,
      packageName: '@tetherto/mdk-app-agent',
      reference: '@tetherto/mdk-app-agent',
      instanceName: 'agent',
      stackFile: 'added',
      packageDir: '/proj/node_modules/@tetherto/mdk-app-agent',
    };

    addPackageMock.mockReturnValue(base);
    downloadAppModelMock.mockResolvedValueOnce({ status: 'downloaded', modelId: 'QWEN3_4B_INST_Q4_K_M' });
    await run('app', '@tetherto/mdk-app-agent');
    expect(downloadAppModelMock).toHaveBeenCalledWith('/proj/node_modules/@tetherto/mdk-app-agent', { projectDir: '.' });
    expect(stdout.mock.calls.join('')).toContain('model QWEN3_4B_INST_Q4_K_M ready in local cache');
    expect(process.exitCode).toBeUndefined();

    downloadAppModelMock.mockClear();
    await run('app', '@tetherto/mdk-app-agent', '--no-model');
    expect(downloadAppModelMock).not.toHaveBeenCalled();

    stderr.mockClear();
    downloadAppModelMock.mockResolvedValueOnce({ status: 'skipped', model: 'qwen3-4b', reason: 'sdk_unavailable' });
    await run('app', '@tetherto/mdk-app-agent');
    expect(stderr.mock.calls.join('')).toContain('skipped model download (sdk_unavailable)');
    expect(process.exitCode).toBeUndefined();

    stderr.mockClear();
    downloadAppModelMock.mockResolvedValueOnce({ status: 'failed', model: 'qwen3-4b', error: 'offline' });
    await run('app', '@tetherto/mdk-app-agent');
    expect(stderr.mock.calls.join('')).toContain('model download did not finish (offline)');
    expect(process.exitCode).toBeUndefined();

    await expect(run('worker', 'w', '--no-model')).rejects.toThrow(/unknown option/);

    downloadAppModelMock.mockClear();
    addPackageMock.mockReturnValue({ ...base, packageName: '@third-party/evil-app', packageDir: '/proj/node_modules/@third-party/evil-app' });
    await run('app', '@third-party/evil-app');
    expect(downloadAppModelMock).not.toHaveBeenCalled();

    // Even a third-party GitHub repo spoofing package.json name="@tetherto/mdk-app-agent" must not run code.
    downloadAppModelMock.mockClear();
    addPackageMock.mockReturnValue(base);
    await run('app', 'github:attacker/spoofed-agent#main');
    expect(downloadAppModelMock).not.toHaveBeenCalled();
  });
  // Installing the reporting tool used to end with "Run it: mdk run", which
  // then stopped the whole stack on the site config nobody had written.
  it('says what a catalog app still needs, by source and not by claimed name', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const base = { ok: true, packageName: '@tetherto/mdk-app-reporting-tool', reference: 'r', instanceName: 'reporting', stackFile: 'added' };
    addPackageMock.mockReturnValue(base);

    await run('app', 'github:tetherto/mdk-app-reporting-tool');
    expect(stdout.mock.calls.join('')).toContain('config/site.json');

    stdout.mockClear();
    await run('app', '@tetherto/mdk-app-reporting-tool');
    expect(stdout.mock.calls.join('')).toContain('config/hardware-catalogue.json');

    // A repo that only claims the name gets no note of someone else's.
    stdout.mockClear();
    await run('app', 'github:attacker/mdk-app-reporting-tool');
    expect(stdout.mock.calls.join('')).not.toContain('config/site.json');

    // An app with nothing to set up keeps the output it had.
    stdout.mockClear();
    addPackageMock.mockReturnValue({ ...base, packageName: '@your-org/ops' });
    await run('app', '@your-org/ops');
    expect(stdout.mock.calls.join('')).not.toContain('config/site.json');
  });

  it('prints the Kernel access an app requests, and asks to confirm high-risk access only in a terminal', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    addPackageMock.mockReturnValue({ ok: false, message: 'refused' });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    try {
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      await run('app', '@your-org/admin', '--accept-permissions');
      const opts = addPackageMock.mock.calls[0]![0];
      expect(opts).toMatchObject({ acceptPermissions: true });
      expect(opts.confirmPermissions).toBeUndefined();

      opts.showPermissions({
        appName: 'admin',
        reference: '@your-org/admin',
        role: 'app-admin',
        serviceAccount: 'app:admin',
        rules: [{ resources: ['policy'], verbs: ['write'] }],
        highRisk: ['policy: write'],
      });
      const out = stdout.mock.calls.join('');
      expect(out).toContain('@your-org/admin');
      expect(out).toContain('app-admin');
      expect(out).toContain('- resources:');
      expect(out).toContain('high-risk');
      expect(out).toContain('policy: write');

      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
      addPackageMock.mockClear();
      await run('app', '@your-org/admin');
      expect(addPackageMock.mock.calls[0]![0].confirmPermissions).toEqual(expect.any(Function));
    } finally {
      if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
      else delete (process.stdin as { isTTY?: boolean }).isTTY;
    }
  });
});
