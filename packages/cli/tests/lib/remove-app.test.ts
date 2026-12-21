import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

// The run lock `mdk run` takes for app ops, as npm uninstall saw it.
let opsLockDuringUninstall: string | undefined;
// The project-wide edit lock, which must span the whole read-modify-write.
let editLockDuringUninstall: string | undefined;
let sigtermListenersDuringUninstall = 0;
const uninstallMock = vi.hoisted(() =>
  vi.fn((dir: string, name: string) => {
    const lock = join(dir, '.mdk', 'run', 'app-ops.pid');
    opsLockDuringUninstall = existsSync(lock) ? readFileSync(lock, 'utf8').split('\n')[0] : undefined;
    const edit = join(dir, '.mdk', 'run', 'edit.pid');
    editLockDuringUninstall = existsSync(edit) ? readFileSync(edit, 'utf8').split('\n')[0] : undefined;
    sigtermListenersDuringUninstall = process.listenerCount('SIGTERM');
    const file = join(dir, 'package.json');
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    delete pkg.dependencies[name];
    writeFileSync(file, JSON.stringify(pkg));
    return { ok: true };
  }),
);
vi.mock('../../src/lib/npm.js', () => ({ uninstallPackage: uninstallMock }));

const { removeApp } = await import('../../src/lib/remove-app.js');
const { ensureAppCredential } = await import('../../src/lib/credentials.js');

const STACK = `apiVersion: mdk/v1
kind: Stack
metadata:
  name: my-stack
spec:
  gateway:
    port: 8080
  # apps the Gateway serves
  apps:
    - name: ops
      package: "@your-org/ops-center"
      config: {}
      serviceAccount: app:ops
    - name: tuner
      package: "@your-org/tuner/apps/tuner"
      config: {}
  workers: []
  rbac:
    enforcement: deny
    roles:
      - name: admin
        rules: [{ resources: ["*"], verbs: ["*"] }]
      - name: app-ops # what ops-center requests
        rules:
          - resources: [devices]
            verbs: [read]
    bindings:
      - role: admin
        subjects: [{ kind: ServiceAccount, name: mdk-cli }]
      - role: app-ops
        subjects:
          - kind: ServiceAccount
            name: app:ops
`;

function project(stack = STACK): string {
  const dir = makeTmpDir();
  writeFileSync(join(dir, 'mdk.yaml'), stack);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'my-stack', dependencies: { '@your-org/ops-center': '1.0.0', '@your-org/tuner': '1.0.0' } }),
  );
  ensureAppCredential(dir, 'ops');
  ensureAppCredential(dir, 'tuner');
  return dir;
}

const text = (dir: string) => readFileSync(join(dir, 'mdk.yaml'), 'utf8');
const spec = (dir: string) => parse(text(dir)).spec;
const deps = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies;
const credential = (dir: string, name: string) => existsSync(join(dir, '.mdk', 'credentials', 'apps', `${name}.json`));

afterEach(() => {
  cleanupTmpDirs();
  uninstallMock.mockClear();
});

describe('removeApp', () => {
  it('removes the spec.apps entry, role, binding, credential and dependency, keeping comments', async () => {
    const dir = project();
    const sigtermListeners = process.listenerCount('SIGTERM');
    const result = await removeApp(dir, 'ops');

    expect(result).toMatchObject({
      ok: true,
      package: '@your-org/ops-center',
      rbac: { roles: ['app-ops'], bindings: ['app-ops'], unbound: [] },
      credential: true,
      dependency: { name: '@your-org/ops-center', action: 'removed' },
      applied: { ok: false, kernel: 'down' },
    });
    expect(uninstallMock).toHaveBeenCalledWith(dir, '@your-org/ops-center');
    expect(opsLockDuringUninstall, 'ops cannot start while it is being removed').toBe(String(process.pid));
    expect(sigtermListenersDuringUninstall, '`mdk stop` cannot cut the removal short').toBe(sigtermListeners + 1);
    expect(process.listenerCount('SIGTERM')).toBe(sigtermListeners);
    expect(spec(dir).apps.map((a: { name: string }) => a.name)).toEqual(['tuner']);
    expect(spec(dir).rbac.roles.map((r: { name: string }) => r.name)).toEqual(['admin']);
    expect(spec(dir).rbac.bindings.map((b: { role: string }) => b.role)).toEqual(['admin']);
    expect(credential(dir, 'ops')).toBe(false);
    expect(credential(dir, 'tuner')).toBe(true);
    expect(deps(dir)).toEqual({ '@your-org/tuner': '1.0.0' });
    expect(text(dir)).toContain('# apps the Gateway serves');
    expect(existsSync(join(dir, '.mdk', 'run', 'app-ops.pid')), 'run lock released').toBe(false);
    expect(existsSync(join(dir, '.mdk', 'run', 'edit.pid')), 'edit lock released').toBe(false);
  });

  it('holds a project-wide edit lock across the whole read-modify-write', async () => {
    // The document read at the start is written back whole at the end, so two
    // removals that overlap would each restore the app the other took out —
    // along with its grant, but not its package or credential, which are gone.
    // The app's own run lock cannot prevent that: removing `ops` and removing
    // `tuner` take different run locks and never contend. Only a lock covering
    // the project does, and it has to be held before the read, not just around
    // the write — by then the stale copy is already in hand.
    const dir = project();

    await removeApp(dir, 'ops');

    expect(editLockDuringUninstall, 'held while the package is being uninstalled').toBe(
      String(process.pid),
    );
    expect(existsSync(join(dir, '.mdk', 'run', 'edit.pid')), 'released afterwards').toBe(false);
  });

  it('uninstalls a package that ships several apps by its npm name, and skips the policy when the app had no grant', async () => {
    const dir = project();
    const result = await removeApp(dir, 'tuner');
    expect(result).toMatchObject({ ok: true, rbac: { roles: [], bindings: [], unbound: [] }, dependency: { name: '@your-org/tuner', action: 'removed' } });
    expect(result.applied).toBeUndefined();
  });

  it('keeps a package another spec.apps entry still uses', async () => {
    const dir = project(STACK.replace('  workers: []', '    - name: ops2\n      package: "@your-org/ops-center"\n      config: {}\n  workers: []'));
    const first = await removeApp(dir, 'ops2');
    expect(first.dependency).toEqual({ name: '@your-org/ops-center', action: 'shared', usedBy: ['app ops'] });
    expect(uninstallMock).not.toHaveBeenCalled();
    expect(deps(dir)['@your-org/ops-center']).toBe('1.0.0');

    expect((await removeApp(dir, 'ops')).dependency).toEqual({ name: '@your-org/ops-center', action: 'removed' });
  });

  it('keeps a package a spec.workers entry still uses', async () => {
    const dir = project(STACK.replace('  workers: []', '  workers:\n    - name: rig\n      package: "@your-org/tuner/workers/rig"'));
    expect((await removeApp(dir, 'tuner')).dependency).toEqual({ name: '@your-org/tuner', action: 'shared', usedBy: ['worker rig'] });
    expect(uninstallMock).not.toHaveBeenCalled();
  });

  it("takes the app's account out of an operator binding, dropping one left with no subjects", async () => {
    const dir = project(
      STACK.replace(
        'subjects: [{ kind: ServiceAccount, name: mdk-cli }]',
        'subjects: [{ kind: ServiceAccount, name: mdk-cli }, { kind: ServiceAccount, name: app:ops }]\n      - role: admin\n        subjects: [{ kind: ServiceAccount, name: app:ops }]',
      ),
    );
    const result = await removeApp(dir, 'ops');
    expect(result.rbac).toEqual({ roles: ['app-ops'], bindings: ['admin', 'app-ops'], unbound: ['admin'] });
    expect(spec(dir).rbac.bindings).toEqual([{ role: 'admin', subjects: [{ kind: 'ServiceAccount', name: 'mdk-cli' }] }]);
  });

  it('refuses an unknown name and a running app, changing nothing', async () => {
    const dir = project();
    const before = text(dir);

    expect(await removeApp(dir, 'nope')).toEqual({ ok: false, message: expect.stringMatching(/no app named "nope" \(it lists ops, tuner\); nothing was changed/) });

    mkdirSync(join(dir, '.mdk', 'run'), { recursive: true });
    writeFileSync(join(dir, '.mdk', 'run', 'app-ops.pid'), String(process.ppid));
    expect(await removeApp(dir, 'ops')).toEqual({ ok: false, message: expect.stringMatching(/"ops" is already running .*`mdk stop`; nothing was changed/) });
    expect(readFileSync(join(dir, '.mdk', 'run', 'app-ops.pid'), 'utf8')).toBe(String(process.ppid));

    expect(text(dir)).toBe(before);
    expect(credential(dir, 'ops')).toBe(true);
    expect(uninstallMock).not.toHaveBeenCalled();
  });

  // root ignores mode bits.
  it.skipIf(process.getuid?.() === 0)('refuses a read-only mdk.yaml', async () => {
    const dir = project();
    const before = text(dir);
    chmodSync(join(dir, 'mdk.yaml'), 0o444);
    expect(await removeApp(dir, 'tuner')).toEqual({ ok: false, message: 'mdk.yaml is not writable; nothing was changed.' });
    chmodSync(join(dir, 'mdk.yaml'), 0o644);
    expect(text(dir)).toBe(before);
  });

  it('leaves mdk.yaml and the credential alone when npm uninstall fails', async () => {
    const dir = project();
    const before = text(dir);
    uninstallMock.mockReturnValueOnce({ ok: false, message: 'npm uninstall exited with code 1.' } as never);
    expect(await removeApp(dir, 'ops')).toEqual({ ok: false, message: 'npm uninstall exited with code 1. mdk.yaml was not changed.' });
    expect(text(dir)).toBe(before);
    expect(credential(dir, 'ops')).toBe(true);
  });

  it('does not run npm for a local path package or one package.json does not list', async () => {
    const dir = project(STACK.replace('"@your-org/tuner/apps/tuner"', './apps/tuner'));
    expect((await removeApp(dir, 'tuner')).dependency).toBeNull();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'my-stack' }));
    expect((await removeApp(dir, 'ops')).dependency).toEqual({ name: '@your-org/ops-center', action: 'not-listed' });
    expect(uninstallMock).not.toHaveBeenCalled();
  });
});
