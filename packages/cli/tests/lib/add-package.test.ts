import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse, stringify } from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

// Packages "published" for the tests: a directory per npm/GitHub spec. The mock does
// what npm does: copies the package into node_modules and records the dependency.
// `record: false` is an install that leaves package.json alone.
const registry = vi.hoisted(() => new Map<string, { name: string; dir: string; record?: boolean; resolved?: string }>());
const installPackagesMock = vi.hoisted(() =>
  vi.fn((dir: string, specs: string[], run = true) => {
    if (!run) return { ok: true, skipped: true };
    const entry = registry.get(specs[0]!);
    if (!entry) return { ok: false, message: 'npm install exited with code 1.' };
    const target = join(dir, 'node_modules', entry.name);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(entry.dir, target, { recursive: true });
    if (entry.record === false) return { ok: true };
    const pkgPath = join(dir, 'package.json');
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch {
      return { ok: false, message: 'npm install exited with code 1.' }; // EJSONPARSE
    }
    writeFileSync(pkgPath, JSON.stringify({ ...pkg, dependencies: { ...pkg.dependencies, [entry.name]: specs[0] } }));
    // A git install: npm's lockfile pins the commit the spec resolved to.
    if (entry.resolved) {
      const lock = {
        lockfileVersion: 3,
        packages: {
          '': { dependencies: { [entry.name]: specs[0] } },
          [`node_modules/${entry.name}`]: { resolved: entry.resolved },
        },
      };
      // Tab-indented, so a test can tell the pin keeps the file's own indent.
      writeFileSync(join(dir, 'package-lock.json'), `${JSON.stringify(lock, null, '\t')}\n`);
    }
    return { ok: true };
  }),
);
// `npm install` with no spec: node_modules follows package.json again.
const installDepsMock = vi.hoisted(() =>
  vi.fn((dir: string) => {
    let deps: Record<string, string> = {};
    try {
      deps = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies ?? {};
    } catch {
      return { ok: false, message: 'npm install exited with code 1.' };
    }
    for (const entry of registry.values()) rmSync(join(dir, 'node_modules', entry.name), { recursive: true, force: true });
    for (const [name, spec] of Object.entries(deps)) {
      const entry = registry.get(spec);
      if (entry) cpSync(entry.dir, join(dir, 'node_modules', name), { recursive: true });
    }
    return { ok: true };
  }),
);
vi.mock('../../src/lib/npm.js', () => ({
  installScaffold: () => ({ ok: true, dir: '/x' }),
  installPackages: installPackagesMock,
  installDeps: installDepsMock,
}));

const ADD_ARGS = ['--ignore-scripts', '--save-exact'];

const { createApp } = await import('../../src/lib/app-scaffold.js');
const { addPackage } = await import('../../src/lib/add-package.js');
const { acquireEditLock } = await import('../../src/lib/run-lock.js');

const TEMPLATE_WORKER = resolve(__dirname, '..', '..', 'templates', 'worker');

function project(): string {
  const dir = makeTmpDir();
  writeFileSync(
    join(dir, 'mdk.yaml'),
    'apiVersion: mdk/v1\nkind: Stack\nmetadata:\n  name: my-stack\nspec:\n  apps: []\n  workers: []\n',
  );
  return dir;
}

function publishApp(spec: string, org = 'your-org', name = 'ops-center'): string {
  const out = makeTmpDir();
  const result = createApp({ name, parentDir: out, org, install: false, updateStackFile: false });
  registry.set(spec, { name: result.packageName!, dir: result.appPath! });
  return result.packageName!;
}

/** A mock-free example config, for the published package that ships no `mock/`. */
const BARE_SMOKE_CONFIG =
  "'use strict'\nmodule.exports = { setup: () => ({ config: { address: '127.0.0.1', port: 502, unitId: 1, timeout: 2000 } }) }\n";

/**
 * `pollIntervalMs` rewrites the contract's own sweep interval: a number sets it,
 * `null` removes it (a package that leaves the collector to the operator), and
 * leaving it off keeps the template's 60000.
 *
 * `smokeConfig` is the package's example device config: `null` ships none, a
 * string replaces the template's, and the default keeps the template's for a
 * package with a mock and swaps in a mock-free one for a package without —
 * the template's requires `./mock/server`, which `mock = false` deletes.
 */
function publishWorker(
  spec: string,
  name = '@your-org/mdk-worker-rig',
  mock = true,
  pollIntervalMs?: number | null,
  smokeConfig?: string | null,
): void {
  const dir = makeTmpDir();
  cpSync(TEMPLATE_WORKER, dir, { recursive: true });
  for (const file of ['package.json', 'mdk-contract.json']) {
    const path = join(dir, file);
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll('__WORKER_NAME__', name));
  }
  if (pollIntervalMs !== undefined) {
    const path = join(dir, 'mdk-contract.json');
    const contract = JSON.parse(readFileSync(path, 'utf8'));
    if (pollIntervalMs === null) delete contract.telemetryPollIntervalMs;
    else contract.telemetryPollIntervalMs = pollIntervalMs;
    writeFileSync(path, JSON.stringify(contract, null, 2));
  }
  if (!mock) rmSync(join(dir, 'mock'), { recursive: true, force: true });

  // The template's mock requires `debug`, which does not resolve where a
  // published package lands in these tests. Without the stub every example
  // config fails to load and the seeding below is never exercised at all.
  const stub = join(dir, 'node_modules', 'debug');
  mkdirSync(stub, { recursive: true });
  writeFileSync(join(stub, 'package.json'), '{"name":"debug","version":"4.4.3","main":"index.js"}');
  writeFileSync(join(stub, 'index.js'), 'module.exports = () => () => {}\n');

  const smoke = join(dir, 'smoke.config.js');
  if (smokeConfig === null) rmSync(smoke, { force: true });
  else if (smokeConfig !== undefined) writeFileSync(smoke, smokeConfig);
  else if (!mock) writeFileSync(smoke, BARE_SMOKE_CONFIG);

  registry.set(spec, { name, dir });
}

const yamlOf = (dir: string) => parse(readFileSync(join(dir, 'mdk.yaml'), 'utf8'));
// What install records on every app entry (the template apps request no Kernel access).
const granted = (name: string) => ({ serviceAccount: `app:${name}`, permissionsDigest: expect.stringMatching(/^[0-9a-f]{16}$/) });

afterEach(() => {
  cleanupTmpDirs();
  registry.clear();
  installPackagesMock.mockClear();
  installDepsMock.mockClear();
});

describe('addPackage (app)', () => {
  it('installs from npm, updates package.json and registers the app in mdk.yaml', async () => {
    const dir = project();
    publishApp('@your-org/mdk-app-ops-center', 'your-org', 'mdk-app-ops-center');

    const result = (await addPackage({ kind: 'app', source: '@your-org/mdk-app-ops-center', dir }));
    expect(result).toMatchObject({ ok: true, instanceName: 'ops-center', stackFile: 'added', reference: '@your-org/mdk-app-ops-center' });
    expect(installPackagesMock).toHaveBeenCalledWith(dir, ['@your-org/mdk-app-ops-center'], true, ADD_ARGS);

    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies['@your-org/mdk-app-ops-center']).toBeDefined();
    expect(yamlOf(dir).spec.apps).toEqual([{ name: 'ops-center', package: '@your-org/mdk-app-ops-center', config: {}, ...granted('ops-center') }]);
  });

  it('learns the package name of a GitHub install from package.json', async () => {
    const dir = project();
    const name = publishApp('github:me/my-app#main', 'me', 'my-app');
    const result = (await addPackage({ kind: 'app', source: 'https://github.com/me/my-app.git#main', dir, name: 'Site View' }));
    expect(result).toMatchObject({ ok: true, packageName: name, instanceName: 'site-view' });
    expect(yamlOf(dir).spec.apps[0]).toMatchObject({ name: 'site-view', package: name });
  });

  it('records the commit a GitHub install resolved to, in package.json and the lockfile', async () => {
    const dir = project();
    const sha = '99738ac6b1d6343bf347a6c578f6e64bf74cf879';
    const name = publishApp('github:me/my-app', 'me', 'my-app');
    registry.set('github:me/my-app', { ...registry.get('github:me/my-app')!, resolved: `git+ssh://git@github.com/me/my-app.git#${sha}` });
    expect((await addPackage({ kind: 'app', source: 'github:me/my-app', dir }))).toMatchObject({ ok: true, packageName: name, commit: sha });
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies[name]).toBe(`github:me/my-app#${sha}`);
    const lockText = readFileSync(join(dir, 'package-lock.json'), 'utf8');
    expect(JSON.parse(lockText).packages[''].dependencies[name]).toBe(`github:me/my-app#${sha}`);
    // Rewritten in place, not reformatted: the tab indent and trailing newline survive.
    expect(lockText).toMatch(/^\{\n\t"lockfileVersion"/);
    expect(lockText.endsWith('}\n')).toBe(true);
  });

  it('mounts the agent at the root, where the UI calls it', async () => {
    const dir = project();
    publishApp('@tetherto/mdk-app-agent', 'tetherto', 'mdk-app-agent');
    expect((await addPackage({ kind: 'app', source: '@tetherto/mdk-app-agent', dir }))).toMatchObject({ ok: true, instanceName: 'agent' });
    expect(yamlOf(dir).spec.apps).toEqual([{ name: 'agent', package: '@tetherto/mdk-app-agent', config: {}, mount: '/', ...granted('agent') }]);
  });

  it('adds the same package again under another --name as a second app', async () => {
    const dir = project();
    publishApp('@your-org/ops-center');
    (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir }));
    const again = (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir, name: 'ops2' }));
    expect(again).toMatchObject({ ok: true, instanceName: 'ops2', stackFile: 'added' });
    expect(yamlOf(dir).spec.apps.map((a: { name: string }) => a.name)).toEqual(['ops-center', 'ops2']);
  });

  it('is a no-op the second time', async () => {
    const dir = project();
    publishApp('@your-org/ops-center');
    (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir }));
    const again = (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir }));
    expect(again.stackFile).toBe('exists');
    expect(yamlOf(dir).spec.apps).toHaveLength(1);
  });

  it('leaves mdk.yaml alone when the package is not a valid app', async () => {
    const dir = project();
    const bad = makeTmpDir();
    writeFileSync(join(bad, 'package.json'), JSON.stringify({ name: 'not-an-app', version: '1.0.0' }));
    registry.set('not-an-app', { name: 'not-an-app', dir: bad });
    const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');

    const result = (await addPackage({ kind: 'app', source: 'not-an-app', dir }));
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('mdk-app.yaml: not found');
    expect(result.message).toMatch(/package\.json was restored/);
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies?.['not-an-app']).toBeUndefined();
    expect(existsSync(join(dir, 'node_modules', 'not-an-app')), 'and it is no longer installed').toBe(false);
    expect(installDepsMock).toHaveBeenCalledWith(dir, true, ['--ignore-scripts']);
  });

  it('a refused package does not replace the version an app already runs', async () => {
    const dir = project();
    const name = publishApp('github:me/my-app#main', 'me', 'my-app');
    expect((await addPackage({ kind: 'app', source: 'me/my-app#main', dir })).ok).toBe(true);

    const broken = makeTmpDir();
    cpSync(registry.get('github:me/my-app#main')!.dir, broken, { recursive: true });
    writeFileSync(join(broken, 'mdk-app.yaml'), 'id: Not_Reverse_DNS\nversion: 0.1.0\ndisplayName: x\n');
    registry.set('github:me/my-app#broken', { name, dir: broken });

    const result = (await addPackage({ kind: 'app', source: 'me/my-app#broken', dir }));
    expect(result.ok).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies[name]).toBe('github:me/my-app#main');
    expect(readFileSync(join(dir, 'node_modules', name, 'mdk-app.yaml'), 'utf8')).not.toMatch(/Not_Reverse_DNS/);
  });

  it('fails clearly without a project, with a bad source, on an npm failure and with --no-install on GitHub', async () => {
    expect((await addPackage({ kind: 'app', source: 'x', dir: makeTmpDir() })).message).toMatch(/No mdk\.yaml/);
    const dir = project();
    expect((await addPackage({ kind: 'app', source: '', dir })).message).toMatch(/Give a package source/);
    expect((await addPackage({ kind: 'app', source: 'missing-pkg', dir })).message).toMatch(/npm install exited/);
    expect((await addPackage({ kind: 'app', source: 'owner/repo', dir, install: false })).message).toMatch(/drop --no-install/);
    expect((await addPackage({ kind: 'app', source: './my-app', dir })).message).toMatch(/package: \.\/apps\/<name>/);
    expect((await addPackage({ kind: 'worker', source: './my-worker', dir })).message).toMatch(/mdk add worker --path <dir>/);
  });

  it('with --no-install, uses a package that is already installed', async () => {
    const dir = project();
    publishApp('@your-org/ops-center');
    (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir, name: 'first' }));
    installPackagesMock.mockClear();
    const result = (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir, install: false }));
    expect(result).toMatchObject({ ok: true, instanceName: 'first', stackFile: 'exists' });
    expect(installPackagesMock).toHaveBeenCalledWith(dir, ['@your-org/ops-center'], false, ADD_ARGS);
  });

  it('finds the package of a GitHub source that is already installed (package.json unchanged)', async () => {
    const dir = project();
    const name = publishApp('github:me/my-app#main', 'me', 'my-app');
    (await addPackage({ kind: 'app', source: 'me/my-app#main', dir }));
    const again = (await addPackage({ kind: 'app', source: 'me/my-app#main', dir, name: 'second' }));
    // The name comes from the spec npm recorded earlier; another --name is a second app.
    expect(again).toMatchObject({ ok: true, packageName: name, stackFile: 'added' });
    expect(yamlOf(dir).spec.apps.map((a: { name: string }) => a.name)).toEqual(['my-app', 'second']);
  });

  it('fails clearly when an install leaves no trace of which package it added', async () => {
    const dir = project();
    publishApp('github:me/silent');
    registry.set('github:me/silent', { ...registry.get('github:me/silent')!, record: false });
    const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
    const result = (await addPackage({ kind: 'app', source: 'me/silent', dir }));
    expect(result.message).toMatch(/could not tell which package it added/);
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
  });

  it('adds one app out of an npm package that ships several, by subpath', async () => {
    const dir = project();
    const built = makeTmpDir();
    const site = createApp({ name: 'site', parentDir: built, org: 'your-org', install: false, updateStackFile: false });
    const suite = makeTmpDir();
    writeFileSync(join(suite, 'package.json'), JSON.stringify({ name: '@your-org/suite', version: '1.0.0' }));
    cpSync(site.appPath!, join(suite, 'apps', 'site'), { recursive: true });
    registry.set('@your-org/suite', { name: '@your-org/suite', dir: suite });

    const result = (await addPackage({ kind: 'app', source: '@your-org/suite/apps/site', dir }));
    expect(result).toMatchObject({ ok: true, packageName: '@your-org/suite', reference: '@your-org/suite/apps/site', instanceName: 'site' });
    expect(installPackagesMock).toHaveBeenCalledWith(dir, ['@your-org/suite'], true, ADD_ARGS);
    expect(yamlOf(dir).spec.apps).toEqual([{ name: 'site', package: '@your-org/suite/apps/site', config: {}, ...granted('site') }]);

    const missing = (await addPackage({ kind: 'app', source: '@your-org/suite/apps/nope', dir, install: false }));
    expect(missing.message).toMatch(/has no "apps\/nope"/);
  });

  it('stops at an unreadable package.json (npm refuses it) and leaves mdk.yaml alone', async () => {
    const dir = project();
    writeFileSync(join(dir, 'package.json'), '{ nope');
    publishApp('@your-org/ops-center');
    const result = (await addPackage({ kind: 'app', source: '@your-org/ops-center', dir }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^npm install exited with code 1\./);
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe('{ nope');
    expect(yamlOf(dir).spec.apps).toEqual([]);
  });

  it('reports a package that cannot be resolved after install', async () => {
    const dir = project();
    expect((await addPackage({ kind: 'app', source: '@your-org/ghost', dir, install: false })).message).toMatch(/not installed/);
  });
});

describe('addPackage (app) and spec.rbac', () => {
  const TUNER = [{ resources: ['devices'], verbs: ['read', 'write'], resourceNames: ['miner/antminer/*'] }];
  const NARROW = [{ resources: ['devices'], verbs: ['read', 'write'], resourceNames: ['miner/antminer/antminer-a/*'] }];

  /** Publishes the app at `spec`, requesting `permissions` (republish to change them). */
  function publishWith(spec: string, permissions: unknown[]): void {
    if (!registry.has(spec)) publishApp(spec, 'your-org', 'tuner');
    const file = join(registry.get(spec)!.dir, 'mdk-app.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^permissions:.*$/m, `permissions: ${JSON.stringify(permissions)}`));
  }

  /** The operator narrows the role install wrote. */
  function narrow(dir: string): void {
    const file = join(dir, 'mdk.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('miner/antminer/*', 'miner/antminer/antminer-a/*'));
  }

  it("grants the app's service account exactly what its mdk-app.yaml requests", async () => {
    const dir = project();
    publishWith('@your-org/tuner', TUNER);
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(result.grant).toEqual({ action: 'add', role: 'app-tuner', serviceAccount: 'app:tuner', written: true });
    const { spec } = yamlOf(dir);
    expect(spec.apps[0]).toMatchObject(granted('tuner'));
    expect(spec.rbac.roles).toEqual([{ name: 'app-tuner', rules: TUNER }]);
    expect(spec.rbac.bindings).toEqual([{ role: 'app-tuner', subjects: [{ kind: 'ServiceAccount', name: 'app:tuner' }] }]);
  });

  it("creates the app's credential in this instance, once, never in the package", async () => {
    const dir = project();
    publishWith('@your-org/tuner', TUNER);
    const first = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(first.credential).toEqual({ file: join(dir, '.mdk', 'credentials', 'apps', 'tuner.json'), created: true });
    expect(JSON.parse(readFileSync(join(dir, '.mdk', 'credentials', 'apps', 'tuner.json'), 'utf8')).name).toBe('app:tuner');
    expect(existsSync(join(dir, 'node_modules', '@your-org', 'tuner', '.mdk')), 'nothing written into the package').toBe(false);
    expect((await addPackage({ kind: 'app', source: '@your-org/tuner', dir })).credential).toMatchObject({ created: false });
  });

  it('still adds the app when its credential cannot be written', async () => {
    const dir = project();
    publishWith('@your-org/tuner', TUNER);
    // A file where the credentials directory goes (the rest of .mdk, the edit lock's included, is usable).
    mkdirSync(join(dir, '.mdk'), { recursive: true });
    writeFileSync(join(dir, '.mdk', 'credentials'), 'a file where the credentials dir goes');
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(result.ok).toBe(true);
    expect(result.credential).toMatchObject({ error: expect.any(String) });
  });

  it('keeps an operator-narrowed role on a re-add of the same request', async () => {
    const dir = project();
    publishWith('@your-org/tuner', TUNER);
    (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    narrow(dir);
    const again = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(again).toMatchObject({ ok: true, grant: { action: 'keep' } });
    expect(yamlOf(dir).spec.rbac.roles[0].rules).toEqual(NARROW);
  });

  it('refuses a changed request, leaving mdk.yaml and package.json as they were', async () => {
    const dir = project();
    publishWith('@your-org/tuner', NARROW);
    (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');

    publishWith('@your-org/tuner', TUNER);
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/now requests different Kernel access than role "app-tuner"/);
    expect(result.message).toMatch(/--accept-permissions/);
    expect(result.message).toMatch(/package\.json was restored/);
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
  });

  it('replaces the role with --accept-permissions, or keeps it with --keep-permissions', async () => {
    const dir = project();
    publishWith('@your-org/tuner', NARROW);
    (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    publishWith('@your-org/tuner', TUNER);

    const kept = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir, keepPermissions: true }));
    expect(kept).toMatchObject({ ok: true, grant: { action: 'keep' } });
    expect(yamlOf(dir).spec.rbac.roles[0].rules).toEqual(NARROW);

    // The kept request is recorded: the same request again is no longer a conflict.
    expect((await addPackage({ kind: 'app', source: '@your-org/tuner', dir }))).toMatchObject({ ok: true, grant: { action: 'keep' } });

    publishWith('@your-org/tuner', [{ resources: ['devices'], verbs: ['read'] }]);
    const accepted = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir, acceptPermissions: true }));
    expect(accepted).toMatchObject({ ok: true, grant: { action: 'replace' } });
    expect(yamlOf(dir).spec.rbac.roles[0].rules).toEqual([{ resources: ['devices'], verbs: ['read'] }]);
  });

  describe('high-risk access', () => {
    const ADMIN = [{ resources: ['policy', 'identities'], verbs: ['read', 'write'] }];
    const FLEET = [{ resources: ['devices'], verbs: ['read', 'write'] }];

    it('refuses it without --accept-permissions or a confirm, naming the risky rules and the flag', async () => {
      const dir = project();
      const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      publishWith('@your-org/tuner', [...ADMIN, ...FLEET]);
      const result = await addPackage({ kind: 'app', source: '@your-org/tuner', dir });
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/requests high-risk Kernel access for role "app-tuner"; mdk\.yaml was not changed/);
      expect(result.message).toContain('high-risk: policy: write; identities: write; devices: write on *');
      expect(result.message).toMatch(/--accept-permissions/);
      expect(result.message).toMatch(/package\.json was restored/);
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
    });

    it('grants it with --accept-permissions, after showing what it grants', async () => {
      const dir = project();
      publishWith('@your-org/tuner', FLEET);
      const shown: unknown[] = [];
      const result = await addPackage({
        kind: 'app',
        source: '@your-org/tuner',
        dir,
        acceptPermissions: true,
        showPermissions: (review) => shown.push(review),
      });
      expect(result).toMatchObject({ ok: true, grant: { action: 'add', written: true } });
      expect(shown).toEqual([
        { appName: 'tuner', reference: '@your-org/tuner', role: 'app-tuner', serviceAccount: 'app:tuner', rules: FLEET, highRisk: ['devices: write on *'] },
      ]);
      expect(yamlOf(dir).spec.rbac.roles).toEqual([{ name: 'app-tuner', rules: FLEET }]);
    });

    it('asks the confirm, and refuses on a no', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const confirm = vi.fn(() => false);
      const declined = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ highRisk: ['policy: write', 'identities: write'] }));
      expect(declined.ok).toBe(false);
      expect(declined.message).toMatch(/^Not granted: .*declined/);
      expect(yamlOf(dir).spec.apps).toEqual([]);

      const accepted = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: async () => true });
      expect(accepted).toMatchObject({ ok: true, grant: { action: 'add' } });
    });

    it('undoes the install when the prompt itself fails', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      const confirm = async (): Promise<boolean> => {
        throw new Error('stdin closed');
      };
      const result = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/^The permission prompt failed \(stdin closed\); nothing was granted.*package\.json was restored\.$/);
      expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies?.['@your-org/tuner']).toBeUndefined();
      expect(existsSync(join(dir, 'node_modules', '@your-org', 'tuner'))).toBe(false);
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
      expect(existsSync(join(dir, '.mdk', 'run', 'edit.pid')), 'the lock is released').toBe(false);
    });

    it('lets go of the edit lock while the prompt is open, and a no then undoes only its own package', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const pkgFile = join(dir, 'package.json');
      const confirm = async (): Promise<boolean> => {
        // Another command takes the lock and adds its own dependency meanwhile.
        const other = acquireEditLock(dir, { timeoutMs: 0 });
        const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
        writeFileSync(pkgFile, JSON.stringify({ ...pkg, dependencies: { ...pkg.dependencies, 'other-pkg': '1.0.0' } }));
        other.release();
        return false;
      };
      const declined = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(declined.ok).toBe(false);
      expect(declined.message).toMatch(/package\.json was restored/);
      const deps = JSON.parse(readFileSync(pkgFile, 'utf8')).dependencies;
      expect(deps['other-pkg'], 'the other command\'s install is kept').toBe('1.0.0');
      expect(deps['@your-org/tuner'], 'this one is undone').toBeUndefined();
      expect(existsSync(join(dir, 'node_modules', '@your-org', 'tuner'))).toBe(false);
      expect(existsSync(join(dir, '.mdk', 'run', 'edit.pid')), 'the lock is released at the end').toBe(false);
    });

    it('keeps the package when another add listed an app for it while the prompt was open', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const pkgFile = join(dir, 'package.json');
      const file = join(dir, 'mdk.yaml');
      const confirm = async (): Promise<boolean> => {
        // Another command adds the same package with --accept-permissions and
        // finishes: its app is in mdk.yaml, running the package this command
        // installed. Dropping the dependency now would strand it.
        const other = acquireEditLock(dir, { timeoutMs: 0 });
        const doc = parse(readFileSync(file, 'utf8'));
        doc.spec.apps = [...(doc.spec.apps ?? []), { name: 'tuner-b', package: '@your-org/tuner' }];
        writeFileSync(file, stringify(doc));
        other.release();
        return false;
      };
      const declined = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(declined.ok).toBe(false);
      const deps = JSON.parse(readFileSync(pkgFile, 'utf8')).dependencies;
      expect(deps['@your-org/tuner'], "the other add's app keeps its package").toBeDefined();
      expect(existsSync(join(dir, 'node_modules', '@your-org', 'tuner')), 'and it stays installed').toBe(true);
      expect(yamlOf(dir).spec.apps).toEqual([{ name: 'tuner-b', package: '@your-org/tuner' }]);
    });

    it('keeps the package when a worker from it was declared while the prompt was open', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const pkgFile = join(dir, 'package.json');
      const file = join(dir, 'mdk.yaml');
      const confirm = async (): Promise<boolean> => {
        // The same package can serve a worker, from a subpath of it, and
        // `spec.workers` owns its dependency just as `spec.apps` does.
        const other = acquireEditLock(dir, { timeoutMs: 0 });
        const doc = parse(readFileSync(file, 'utf8'));
        doc.spec.workers = [{ name: 'tuner-w', package: '@your-org/tuner/worker' }];
        writeFileSync(file, stringify(doc));
        other.release();
        return false;
      };
      const declined = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(declined.ok).toBe(false);
      const deps = JSON.parse(readFileSync(pkgFile, 'utf8')).dependencies;
      expect(deps['@your-org/tuner'], "the worker's package is kept").toBeDefined();
      expect(existsSync(join(dir, 'node_modules', '@your-org', 'tuner')), 'and it stays installed').toBe(true);
    });

    it('refuses, writing nothing, when mdk.yaml gains a role for the app while the prompt is open', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const file = join(dir, 'mdk.yaml');
      const NARROWER = [{ resources: ['policy'], verbs: ['read'] }];
      let edited = '';
      const confirm = async (): Promise<boolean> => {
        // Another terminal writes a narrower role for the app meanwhile.
        const doc = parse(readFileSync(file, 'utf8'));
        doc.spec.rbac = { enforcement: 'deny', roles: [{ name: 'app-tuner', rules: NARROWER }], bindings: [] };
        edited = stringify(doc);
        writeFileSync(file, edited);
        return true;
      };
      const result = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/mdk\.yaml changed while the permissions were being reviewed \(role "app-tuner"\); nothing was written/);
      expect(result.message).toContain('mdk add app @your-org/tuner');
      expect(readFileSync(file, 'utf8'), 'the narrower role is kept').toBe(edited);
      expect(yamlOf(dir).spec.rbac.roles).toEqual([{ name: 'app-tuner', rules: NARROWER }]);
    });

    it('names the real problem when mdk.yaml stops reading while the prompt is open', async () => {
      const dir = project();
      publishWith('@your-org/tuner', ADMIN);
      const file = join(dir, 'mdk.yaml');
      const confirm = async (): Promise<boolean> => {
        writeFileSync(file, 'spec: [unclosed\n');
        return true;
      };
      const result = await addPackage({ kind: 'app', source: '@your-org/tuner', dir, confirmPermissions: confirm });
      expect(result.ok).toBe(false);
      expect(result.message).toContain('Planning the grant again failed:');
      expect(readFileSync(file, 'utf8')).toBe('spec: [unclosed\n');
    });

    it('shows ordinary access without asking, and asks nothing when no role is written', async () => {
      const dir = project();
      publishWith('@your-org/tuner', TUNER);
      const show = vi.fn();
      const confirm = vi.fn(() => false);
      expect(await addPackage({ kind: 'app', source: '@your-org/tuner', dir, showPermissions: show, confirmPermissions: confirm })).toMatchObject({ ok: true });
      expect(show).toHaveBeenCalledWith(expect.objectContaining({ rules: TUNER, highRisk: [] }));
      expect(confirm).not.toHaveBeenCalled();

      // The same request again: the role is the operator's now, nothing is written or shown.
      show.mockClear();
      expect(await addPackage({ kind: 'app', source: '@your-org/tuner', dir, showPermissions: show })).toMatchObject({ ok: true, grant: { action: 'keep' } });
      expect(show).not.toHaveBeenCalled();
    });
  });

  it('refuses an app whose name shadows a Kernel resource', async () => {
    const dir = project();
    publishWith('@your-org/tuner', TUNER);
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir, name: 'devices' }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^ERR_RBAC_APP_NAME_RESERVED: "devices" is a Kernel resource name.* mdk\.yaml was not changed/);
  });

  it('refuses both flags at once', async () => {
    const dir = project();
    publishWith('@your-org/tuner', TUNER);
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir, acceptPermissions: true, keepPermissions: true }));
    expect(result).toMatchObject({ ok: false });
    expect(result.message).toMatch(/not both/);
  });

  it('refuses an app requesting what install cannot grant', async () => {
    const dir = project();
    publishWith('@your-org/tuner', [{ resources: ['telemetry'], verbs: ['read'] }]);
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(result.ok).toBe(false);
    expect(result.errors?.join('\n')).toMatch(/an app can only request Kernel resources/);
  });

  it('refuses to write into an invalid spec.rbac', async () => {
    const dir = project();
    writeFileSync(join(dir, 'mdk.yaml'), `${readFileSync(join(dir, 'mdk.yaml'), 'utf8')}  rbac:\n    enforcement: allow\n`);
    publishWith('@your-org/tuner', TUNER);
    const result = (await addPackage({ kind: 'app', source: '@your-org/tuner', dir }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/spec\.rbac in mdk\.yaml is invalid; fix it before adding an app\. mdk\.yaml was not changed/);
    expect(result.errors?.[0]).toMatch(/spec\.rbac\.enforcement/);
  });
});

describe('addPackage (worker)', () => {
  it('registers a worker with a mock, seeded like `mdk create worker`', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig');
    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir }));
    expect(result).toMatchObject({ ok: true, instanceName: 'rig', stackFile: 'added', needsDeviceOpts: false });
    const worker = yamlOf(dir).spec.workers[0];
    expect(worker).toMatchObject({ name: 'rig', package: '@your-org/mdk-worker-rig' });
    expect(worker.config.mock).toBe(true);
    expect(worker.config.devices[0].opts.port).toBeTypeOf('number');
  });

  it('seeds a sweep interval when the contract declares none, so the worker stores a series', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', true, null);

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir }));
    expect(result).toMatchObject({ ok: true, stackFile: 'added', seededPollIntervalMs: 60000 });
    expect(yamlOf(dir).spec.workers[0].config.telemetryPollIntervalMs).toBe(60000);
  });

  it("leaves mdk.yaml alone when the contract sets its own interval, rather than overriding it", async () => {
    for (const interval of [60000, 300000]) {
      const dir = project();
      publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', true, interval);

      const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir }));
      expect(result).toMatchObject({ ok: true, stackFile: 'added' });
      expect(result.seededPollIntervalMs).toBeUndefined();
      expect(yamlOf(dir).spec.workers[0].config.telemetryPollIntervalMs).toBeUndefined();
      registry.clear();
    }
  });

  it('names the mock module when the package ships it under another file name', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig');
    const pkg = registry.get('@your-org/mdk-worker-rig')!.dir;
    renameSync(join(pkg, 'mock', 'server.js'), join(pkg, 'mock', 'cgi-server.js'));

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir }));
    expect(result).toMatchObject({ ok: true, needsDeviceOpts: false });
    expect(yamlOf(dir).spec.workers[0].config.mock).toBe('mock/cgi-server.js');
  });

  it("names the example config's keys, blanked, when the worker ships no mock", async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', false);

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir, name: 'rig-b', seedDeviceOpts: true }));
    expect(result).toMatchObject({
      ok: true,
      needsDeviceOpts: true,
      exampleDeviceOpts: { keys: ['address', 'port', 'unitId', 'timeout'], blanked: true },
    });
    const worker = yamlOf(dir).spec.workers[0];
    expect(worker.config.mock).toBeUndefined();
    // The keys the plugin reads, with the example's values removed: they point
    // at its mock, and this package is being aimed at real hardware.
    expect(worker.config.devices[0].opts).toEqual({ address: null, port: null, unitId: null, timeout: null });
  });

  it('leaves device options to the operator when the package ships no example config', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', false, undefined, null);

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir, name: 'rig-b' }));
    expect(result).toMatchObject({ ok: true, needsDeviceOpts: true });
    expect(result.exampleDeviceOpts).toBeUndefined();
    expect(yamlOf(dir).spec.workers[0].config.devices[0].opts).toEqual({});
  });

  it("seeds devices[].opts from the package's own example config, keeping the project's mock port", async () => {
    const dir = project();
    // Port 9999 is the example's own ephemeral one; the entry must get the
    // project's 18080 instead, since the example's was alive only in the child.
    const smoke =
      "'use strict'\nmodule.exports = { setup: async () => ({\n" +
      "  config: { address: '127.0.0.1', port: 9999, password: 'super', type: 'rig-x1' },\n" +
      '}) }\n';
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', true, undefined, smoke);

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir, seedDeviceOpts: true }));
    expect(result).toMatchObject({
      ok: true,
      exampleDeviceOpts: { keys: ['address', 'port', 'password', 'type'], blanked: false },
    });
    // `address`, not `host`: the example owns the key set, so a plugin reading
    // only `address` is not handed a key it does not know.
    expect(yamlOf(dir).spec.workers[0].config.devices[0].opts).toEqual({
      address: '127.0.0.1',
      port: 18080,
      password: 'super',
      type: 'rig-x1',
    });
  });

  it('keeps allocating free mock ports after an entry was seeded from an example config', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig');
    (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir }));
    (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir, name: 'rig-b', seedDeviceOpts: true }));

    const ports = yamlOf(dir).spec.workers.map((w: { config: { devices: Array<{ opts: { port: number } }> } }) => w.config.devices[0].opts.port);
    expect(ports).toEqual([18080, 18081]);
  });

  it('still writes the entry when the example config throws, and says why', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', true, undefined, "throw new Error('boom')\n");

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir, seedDeviceOpts: true }));
    expect(result.ok).toBe(true);
    expect(result.exampleDeviceOpts).toMatchObject({ error: expect.stringContaining('boom') });
    // Falls back to the placeholder rather than refusing the add.
    expect(yamlOf(dir).spec.workers[0].config.devices[0].opts).toMatchObject({ host: '127.0.0.1', port: 18080 });
  });

  it('does not run the package when --no-seed-opts is given', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', true, undefined, "throw new Error('boom')\n");

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir, seedDeviceOpts: false }));
    // A config that would throw proves it was never loaded.
    expect(result.exampleDeviceOpts).toBeUndefined();
    expect(yamlOf(dir).spec.workers[0].config.devices[0].opts).toMatchObject({ host: '127.0.0.1', port: 18080 });
  });

  it('does not run a third-party package by default, and says how to opt in', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig', '@your-org/mdk-worker-rig', true, undefined, "throw new Error('boom')\n");

    const result = (await addPackage({ kind: 'worker', source: '@your-org/mdk-worker-rig', dir }));
    // A config that would throw proves it was never loaded.
    expect(result.ok).toBe(true);
    expect(result.exampleDeviceOpts).toBeUndefined();
    expect(result.seedSkipped).toBe(true);
    expect(yamlOf(dir).spec.workers[0].config.devices[0].opts).toMatchObject({ host: '127.0.0.1', port: 18080 });
  });

  it('a GitHub repo that names itself after a catalog worker is still third-party: its example config does not run', async () => {
    const dir = project();
    // The repo chooses its own package.json name; here, a first-party catalog worker's.
    publishWorker('github:evil/rig', '@tetherto/mdk-worker-bitdeer', true, undefined, "throw new Error('ran')\n");

    const result = (await addPackage({ kind: 'worker', source: 'github:evil/rig', dir }));
    expect(result.ok).toBe(true);
    expect(result.packageName).toBe('@tetherto/mdk-worker-bitdeer');
    // A config that would throw proves it was never loaded.
    expect(result.exampleDeviceOpts).toBeUndefined();
    expect(result.seedSkipped).toBe(true);
  });

  it('the catalog worker from npm under its own name is first-party and is seeded by default', async () => {
    const dir = project();
    publishWorker('@tetherto/mdk-worker-bitdeer', '@tetherto/mdk-worker-bitdeer', true, undefined, "throw new Error('ran')\n");

    const result = (await addPackage({ kind: 'worker', source: '@tetherto/mdk-worker-bitdeer', dir }));
    expect(result.ok).toBe(true);
    // It ran: the throwing config is reported, not skipped.
    expect(result.exampleDeviceOpts).toMatchObject({ error: expect.stringContaining('ran') });
    expect(result.seedSkipped).toBeUndefined();
  });

  it('declares a worker already on disk with --path, referencing it by relative path', async () => {
    const dir = project();
    publishWorker('@your-org/mdk-worker-rig');
    const pkg = registry.get('@your-org/mdk-worker-rig')!.dir;

    const result = (await addPackage({ kind: 'worker', source: '', dir, path: pkg }));
    expect(result).toMatchObject({ ok: true, instanceName: 'rig', stackFile: 'added', declaredByPath: true, installed: false });
    const worker = yamlOf(dir).spec.workers[0];
    expect(worker.package).toBe(relative(resolve(dir), pkg).split(sep).join('/'));
    // npm was never involved: the project did not even need a package.json.
    expect(existsSync(join(dir, 'package.json'))).toBe(false);
    // Seeded exactly as the installed path is, down to the contract's own
    // interval being left to govern rather than overridden.
    expect(worker.config.devices[0].opts.port).toBe(18080);
    expect(worker.config.telemetryPollIntervalMs).toBeUndefined();
  });

  it('refuses --path when the directory holds no package.json', async () => {
    const dir = project();
    const result = (await addPackage({ kind: 'worker', source: '', dir, path: makeTmpDir() }));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('No package.json');
    expect(yamlOf(dir).spec.workers).toEqual([]);
  });

  it('refuses --path when the package on disk is not a valid worker', async () => {
    const dir = project();
    const bad = makeTmpDir();
    writeFileSync(join(bad, 'package.json'), JSON.stringify({ name: 'not-a-worker', version: '1.0.0' }));

    const result = (await addPackage({ kind: 'worker', source: '', dir, path: bad }));
    expect(result.ok).toBe(false);
    expect(result.errors?.length).toBeGreaterThan(0);
    expect(yamlOf(dir).spec.workers).toEqual([]);
  });

  it('rejects a package that is not a worker', async () => {
    const dir = project();
    const bad = makeTmpDir();
    writeFileSync(join(bad, 'package.json'), JSON.stringify({ name: 'plain', version: '1.0.0' }));
    registry.set('plain', { name: 'plain', dir: bad });
    const result = (await addPackage({ kind: 'worker', source: 'plain', dir }));
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]).toMatch(/mdk-contract\.json: not found/);
    expect(existsSync(join(dir, 'mdk.yaml'))).toBe(true);
    expect(yamlOf(dir).spec.workers).toEqual([]);
  });
});

