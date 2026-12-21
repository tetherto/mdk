import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';
import type { StackSpec } from '../../src/lib/spec.js';

const spawnSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: spawnSyncMock,
}));

const { checkDependencies, verifyPublished } = await import('../../src/lib/doctor.js');
const { shellArg } = await import('../../src/lib/worker-clone.js');
const { npmBin } = await import('../../src/lib/npm.js');

afterEach(() => {
  cleanupTmpDirs();
  spawnSyncMock.mockReset();
  vi.unstubAllEnvs();
});

type Deps = Record<string, string>;

/** Writes `<dir>/package.json`, creating the directory. */
function manifest(dir: string, fields: Record<string, unknown>): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(fields), 'utf8');
}

/** Installs a registry-style copy of `name` at `version` under `<dir>/node_modules`. */
function install(dir: string, name: string, version: string | undefined, fields: Record<string, unknown> = {}): string {
  const at = join(dir, 'node_modules', name);
  manifest(at, { name, ...(version === undefined ? {} : { version }), ...fields });
  return at;
}

/** A project whose root manifest declares `dependencies`; nothing is installed. */
function project(dependencies: Deps = {}, extra: Record<string, unknown> = {}): string {
  const dir = makeTmpDir('mdk-doctor-');
  manifest(dir, { name: 'stack', dependencies, ...extra });
  return dir;
}

/** The part of a stack spec the check reads: the declared packages. */
function stackSpec(workers: string[], apps: string[] = []): StackSpec {
  return {
    spec: {
      workers: workers.map((pkg, i) => ({ name: `w${i}`, package: pkg })),
      apps: apps.map((pkg, i) => ({ name: `a${i}`, package: pkg })),
    },
  } as unknown as StackSpec;
}

/** Runs the check as a `0.14.0` CLI installed from npm (no checkout) unless told otherwise. */
function check(dir: string, opts: Parameters<typeof checkDependencies>[2] = {}, spec: StackSpec | null = null) {
  return checkDependencies(dir, spec, { cliVersion: '0.14.0', checkout: null, ...opts });
}

describe('checkDependencies', () => {
  it('passes a project whose MDK dependencies are installed from the registry in the stack MAJOR', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0', lodash: '^4.0.0' });
    install(dir, '@tetherto/mdk-client', '0.14.2');

    expect(check(dir)).toEqual({
      major: 0,
      line: '0.14',
      cliVersion: '0.14.0',
      manifests: ['package.json'],
      checked: 1,
      skipped: [],
      findings: [],
      ok: true,
    });
  });

  it('defaults to the running CLI version and the checkout it runs from', () => {
    // These tests run from the MDK checkout, so a link into it is the CLI's own kind of link.
    const checkout = resolve(import.meta.dirname, '..', '..', '..', '..');
    const dir = project({
      '@tetherto/mdk-client': `file:${join(checkout, 'backend', 'core', 'client')}`,
      '@tetherto/mdk-rbac': `file:${join(makeTmpDir('mdk-doctor-elsewhere-'), 'rbac')}`,
    });

    const report = checkDependencies(dir, null);
    expect(report.cliVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(report.major).toBe(Number(report.cliVersion.split('.')[0]));
    expect(report.line).toMatch(report.major === 0 ? /^0\.\d+$/ : /^\d+$/);
    expect(report.findings.filter((f) => f.code === 'not-published').map((f) => [f.package, f.level])).toEqual([
      ['@tetherto/mdk-client', 'warning'],
      ['@tetherto/mdk-rbac', 'error'],
    ]);
  });

  it('reads the scaffolded apps, their ui-src and the Workers', () => {
    const dir = project();
    manifest(join(dir, 'workers', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    install(join(dir, 'workers', 'rig'), '@tetherto/mdk-worker', '0.14.0');
    manifest(join(dir, 'apps', 'ops'), { dependencies: { '@tetherto/mdk-client': '^0.14.0' } });
    install(join(dir, 'apps', 'ops'), '@tetherto/mdk-client', '0.14.0');
    manifest(join(dir, 'apps', 'ops', 'ui-src'), { dependencies: { '@tetherto/mdk-ui-foundation': '^0.14.0' } });
    install(join(dir, 'apps', 'ops', 'ui-src'), '@tetherto/mdk-ui-foundation', '0.14.0');
    mkdirSync(join(dir, 'apps', 'no-manifest'));

    const report = check(dir);
    expect(report.manifests).toEqual([
      'package.json',
      'workers/rig/package.json',
      'apps/ops/package.json',
      'apps/ops/ui-src/package.json',
    ]);
    expect(report).toMatchObject({ checked: 3, findings: [], ok: true });
  });

  it('counts devDependencies and optionalDependencies of the project, and each package once', () => {
    const dir = project(
      { '@tetherto/mdk-client': '^0.14.0' },
      {
        devDependencies: { '@tetherto/mdk-cli': '^0.14.0', '@tetherto/mdk-client': '^9.0.0' },
        optionalDependencies: { '@tetherto/mdk-mcp': '^0.14.0' },
        peerDependencies: { '@tetherto/mdk-rbac': '^0.14.0', '@tetherto/mdk': '*' },
      },
    );
    for (const name of ['@tetherto/mdk-client', '@tetherto/mdk-cli', '@tetherto/mdk-mcp']) install(dir, name, '0.14.0');

    expect(check(dir)).toMatchObject({ checked: 3, findings: [], ok: true });
  });

  it('resolves a dependency hoisted to a directory above the manifest', () => {
    const dir = project();
    manifest(join(dir, 'workers', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    install(dir, '@tetherto/mdk-worker', '0.14.0');

    expect(check(dir)).toMatchObject({ checked: 1, findings: [], ok: true });
  });

  it('reports a dependency that is not installed', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0' });
    manifest(join(dir, 'workers', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });

    const report = check(dir);
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([
      {
        level: 'error',
        code: 'not-installed',
        package: '@tetherto/mdk-client',
        manifest: 'package.json',
        spec: '^0.14.0',
        installed: null,
        message: '@tetherto/mdk-client (^0.14.0) is not installed. Run npm install in the project directory.',
      },
      expect.objectContaining({
        level: 'error',
        code: 'not-installed',
        manifest: 'workers/rig/package.json',
        message: '@tetherto/mdk-worker (^0.14.0) is not installed. Run npm install in workers/rig.',
      }),
    ]);
  });

  it('points at the project directory for a package npm installs from there', () => {
    const dir = project({ rig: 'file:./workers/rig', '@your-org/mdk-worker-x': '^1.0.0' });
    manifest(join(dir, 'workers', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    manifest(join(dir, 'workers', 'solo'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    install(dir, '@your-org/mdk-worker-x', '1.0.0', { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });

    const report = check(dir, {}, stackSpec(['@your-org/mdk-worker-x']));
    expect(report.findings.map((f) => [f.manifest, f.message.split('. ')[1]])).toEqual([
      // Linked from the root manifest: the root install covers it.
      ['workers/rig/package.json', 'Run npm install in the project directory.'],
      ['workers/solo/package.json', 'Run npm install in workers/solo.'],
      // Nothing is installed by hand inside node_modules.
      ['node_modules/@your-org/mdk-worker-x/package.json', 'Run npm install in the project directory.'],
    ]);
  });

  it('accepts an optional dependency npm left out, and still checks one that is installed', () => {
    const dir = project(
      { '@tetherto/mdk-mcp': '^0.14.0' },
      { optionalDependencies: { '@tetherto/mdk-mcp': '^0.14.0', '@tetherto/mdk-stats': '^0.14.0', '@tetherto/mdk-rbac': '^1.0.0' } },
    );
    install(dir, '@tetherto/mdk-rbac', '1.0.0');

    const report = check(dir);
    expect(report.checked).toBe(3);
    expect(report.findings).toEqual([expect.objectContaining({ code: 'wrong-major', package: '@tetherto/mdk-rbac' })]);
  });

  it('only warns when an app ui-src dependency is not installed: the app runs without it', () => {
    const dir = project();
    manifest(join(dir, 'apps', 'ops', 'ui-src'), { dependencies: { '@tetherto/mdk-ui-foundation': '^0.14.0' } });

    const report = check(dir);
    expect(report.ok).toBe(true);
    expect(report.findings).toEqual([
      expect.objectContaining({
        level: 'warning',
        code: 'not-installed',
        message:
          "@tetherto/mdk-ui-foundation (^0.14.0) is not installed; it is needed only to rebuild the app's UI. " +
          'Run npm install in apps/ops/ui-src.',
      }),
    ]);
  });

  it('reports a version installed in another MAJOR than the stack', () => {
    const dir = project({ '@tetherto/mdk-client': '^1.0.0' });
    install(dir, '@tetherto/mdk-client', '1.2.0');

    expect(check(dir).findings).toEqual([
      expect.objectContaining({
        level: 'error',
        code: 'wrong-major',
        installed: '1.2.0',
        message: '@tetherto/mdk-client is installed at 1.2.0, but this stack runs MDK 0.14.x (CLI 0.14.0).',
      }),
    ]);
    expect(check(dir, { cliVersion: '1.3.0' })).toMatchObject({ major: 1, line: '1', findings: [], ok: true });
    expect(check(dir, { cliVersion: '2.0.0-rc.1' }).findings[0]).toMatchObject({
      code: 'wrong-major',
      message: '@tetherto/mdk-client is installed at 1.2.0, but this stack runs MDK 2.x (CLI 2.0.0-rc.1).',
    });
  });

  it('compares the MINOR too while the stack is on 0.x, where a MINOR can break', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.13.0', '@tetherto/mdk-rbac': '^0.14.0' });
    install(dir, '@tetherto/mdk-client', '0.13.1');
    install(dir, '@tetherto/mdk-rbac', '0.14.3');

    expect(check(dir).findings).toEqual([
      expect.objectContaining({
        level: 'error',
        code: 'wrong-major',
        package: '@tetherto/mdk-client',
        message: '@tetherto/mdk-client is installed at 0.13.1, but this stack runs MDK 0.14.x (CLI 0.14.0).',
      }),
    ]);
    expect(check(dir, { cliVersion: '0.14.2-rc.1' })).toMatchObject({ major: 0, line: '0.14' });
    expect(check(dir, { cliVersion: '0.13.0' }).findings.map((f) => f.package)).toEqual(['@tetherto/mdk-rbac']);
    // A CLI on 0.1 is not the same line as a package on 0.14, nor 0.14 the same as 1.14.
    expect(check(dir, { cliVersion: '0.1.0' }).findings).toHaveLength(2);
    expect(check(dir, { cliVersion: '1.14.0' }).findings).toHaveLength(2);
  });

  it('reports an installed copy with no readable version as outside the MAJOR', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0', '@tetherto/mdk-rbac': '^0.14.0' });
    install(dir, '@tetherto/mdk-client', undefined);
    install(dir, '@tetherto/mdk-rbac', 'latest');

    expect(check(dir).findings).toEqual([
      expect.objectContaining({ code: 'wrong-major', installed: null, message: expect.stringContaining('an unknown version') }),
      expect.objectContaining({ code: 'wrong-major', installed: 'latest' }),
    ]);
  });

  it.each([
    ['file:../elsewhere/client'],
    ['link:../elsewhere/client'],
    ['workspace:*'],
    ['../elsewhere/client'],
    ['./vendor/client'],
  ])('reports a dependency declared as a path (%s)', (declared) => {
    const dir = project({ '@tetherto/mdk-client': declared });
    install(dir, '@tetherto/mdk-client', '0.14.0');

    const report = check(dir);
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([
      expect.objectContaining({
        level: 'error',
        code: 'not-published',
        spec: declared,
        message: `@tetherto/mdk-client resolves to a path (${declared}), not a published package. Depend on ^0.14.0 instead.`,
      }),
    ]);
  });

  it.each([
    ['github:tetherto/mdk'],
    ['tetherto/mdk#develop'],
    ['git+https://github.com/tetherto/mdk.git'],
    ['git@github.com:tetherto/mdk.git'],
    ['git://github.com/tetherto/mdk.git'],
    ['https://example.com/mdk-client.tgz'],
  ])('reports a dependency installed from a git or URL source (%s)', (declared) => {
    const dir = project({ '@tetherto/mdk-client': declared });
    install(dir, '@tetherto/mdk-client', '0.14.0');

    expect(check(dir).findings).toEqual([
      expect.objectContaining({
        level: 'error',
        code: 'not-published',
        spec: declared,
        message: `@tetherto/mdk-client is installed from ${declared}, not from the registry. Depend on ^0.14.0 instead.`,
      }),
    ]);
  });

  it.each([
    ['git+https://user:token@example.com/mdk.git#abc', 'git+https://example.com/mdk.git#abc'],
    ['https://token@example.com/mdk-client.tgz', 'https://example.com/mdk-client.tgz'],
    ['git+ssh://git@github.com/tetherto/mdk.git', 'git+ssh://github.com/tetherto/mdk.git'],
    ['ssh://git@github.com/tetherto/mdk.git', 'ssh://github.com/tetherto/mdk.git'],
  ])('reports a URL source without the credentials it carries (%s)', (declared, shown) => {
    const dir = project({ '@tetherto/mdk-client': declared });
    install(dir, '@tetherto/mdk-client', '0.14.0');

    const { findings } = check(dir);
    expect(findings).toEqual([
      expect.objectContaining({
        level: 'error',
        code: 'not-published',
        spec: shown,
        message: `@tetherto/mdk-client is installed from ${shown}, not from the registry. Depend on ^0.14.0 instead.`,
      }),
    ]);
    expect(JSON.stringify(findings)).not.toContain('token');
  });

  it.each([['^0.14.0'], ['0.14.0'], ['~0.14.1'], ['>=0.14.0 <1.0.0'], ['^0.14.0 || ^1.0.0'], ['0.14.x'], ['*'], ['latest'], ['next'], ['']])(
    'reads %j as a registry range',
    (declared) => {
      const dir = project({ '@tetherto/mdk-client': declared });
      install(dir, '@tetherto/mdk-client', '0.14.0');
      expect(check(dir)).toMatchObject({ checked: 1, findings: [], ok: true });
    },
  );

  it('reports a registry range whose installed copy is a link to a path', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0' });
    const target = join(makeTmpDir('mdk-doctor-linked-'), 'client');
    manifest(target, { name: '@tetherto/mdk-client', version: '0.14.0' });
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(target, join(dir, 'node_modules', '@tetherto', 'mdk-client'), 'dir');

    const [finding, ...rest] = check(dir).findings;
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ level: 'error', code: 'not-published', installed: '0.14.0' });
    expect(finding!.message).toMatch(/resolves to a path \(.*client\), not a published package/);
  });

  it('reports a registry range whose installed copy is a link to a global install', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0' });
    // What `npm link @tetherto/mdk-client` leaves: a link to <prefix>/lib/node_modules/<name>.
    const global = install(join(makeTmpDir('mdk-doctor-global-'), 'lib'), '@tetherto/mdk-client', '0.14.0');
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(global, join(dir, 'node_modules', '@tetherto', 'mdk-client'), 'dir');

    const [finding, ...rest] = check(dir).findings;
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ level: 'error', code: 'not-published', installed: '0.14.0' });
    expect(finding!.message).toContain(`resolves to a path (${realpathSync(global)})`);
  });

  it('accepts an installed copy linked to a store inside the same node_modules', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0' });
    const stored = install(join(dir, 'node_modules', '.store', '@tetherto+mdk-client@0.14.0'), '@tetherto/mdk-client', '0.14.0');
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(stored, join(dir, 'node_modules', '@tetherto', 'mdk-client'), 'dir');

    expect(check(dir)).toMatchObject({ checked: 1, findings: [], ok: true });
  });

  it.each([
    ['git+ssh://git@github.com/example/mdk.git#0f61875c2', 'git+ssh://github.com/example/mdk.git#0f61875c2'],
    ['git+https://user:token@example.com/mdk.git#abc', 'git+https://example.com/mdk.git#abc'],
    ['file:../packs/mdk-client-0.14.0.tgz', 'file:../packs/mdk-client-0.14.0.tgz'],
  ])('reports a registry range npm installed from %s, as an override does', (resolved, shown) => {
    const dir = project({ ops: 'file:./apps/ops' }, { overrides: { '@tetherto/mdk-client': resolved } });
    manifest(join(dir, 'apps', 'ops'), { dependencies: { '@tetherto/mdk-client': '^0.14.0' } });
    install(dir, '@tetherto/mdk-client', '0.14.0');
    writeFileSync(
      join(dir, 'node_modules', '.package-lock.json'),
      JSON.stringify({ packages: { 'node_modules/@tetherto/mdk-client': { version: '0.14.0', resolved } } }),
    );
    const registry = vi.fn(() => 'published' as const);

    expect(check(dir, { registry }).findings).toEqual([
      expect.objectContaining({
        level: 'error',
        code: 'not-published',
        manifest: 'apps/ops/package.json',
        message:
          `@tetherto/mdk-client (^0.14.0) is installed from ${shown}, not from the registry. ` +
          'Remove the override or dependency that pins it there.',
      }),
    ]);
    expect(registry).not.toHaveBeenCalled();
  });

  it('accepts a copy npm recorded as a registry tarball, nested ones included, and one with no usable record', () => {
    const dir = project({ '@tetherto/mdk-client': '^0.14.0', '@tetherto/mdk-rbac': '^0.14.0', '@your-org/x': '^1.0.0' });
    install(dir, '@tetherto/mdk-client', '0.14.0');
    install(dir, '@tetherto/mdk-rbac', '0.14.0');
    const x = install(dir, '@your-org/x', '1.0.0', { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    install(x, '@tetherto/mdk-worker', '0.14.0');
    const lock = (packages: unknown): void =>
      writeFileSync(join(dir, 'node_modules', '.package-lock.json'), JSON.stringify({ packages }));

    lock({
      'node_modules/@tetherto/mdk-client': { resolved: 'https://registry.npmjs.org/@tetherto/mdk-client/-/mdk-client-0.14.0.tgz' },
      'node_modules/@tetherto/mdk-rbac': {},
      'node_modules/@your-org/x/node_modules/@tetherto/mdk-worker': { resolved: 'https://npm.example.com/w/-/w-0.14.0.tgz' },
    });
    expect(check(dir, {}, stackSpec(['@your-org/x']))).toMatchObject({ checked: 3, findings: [], ok: true });

    lock({ 'node_modules/@your-org/x/node_modules/@tetherto/mdk-worker': { resolved: 'git+ssh://git@github.com/o/w.git#1' } });
    expect(check(dir, {}, stackSpec(['@your-org/x'])).findings).toEqual([
      expect.objectContaining({ code: 'not-published', package: '@tetherto/mdk-worker', manifest: 'node_modules/@your-org/x/package.json' }),
    ]);

    for (const broken of ['[]', '{"packages":[1]}', '{"packages":"x"}', 'not json']) {
      writeFileSync(join(dir, 'node_modules', '.package-lock.json'), broken);
      expect(check(dir)).toMatchObject({ findings: [], ok: true });
    }
  });

  it('only warns about a link into the checkout the CLI runs from', () => {
    const checkout = makeTmpDir('mdk-doctor-checkout-');
    manifest(join(checkout, 'backend', 'core', 'client'), { name: '@tetherto/mdk-client', version: '0.14.0' });
    const dir = join(checkout, 'project');
    manifest(dir, {
      dependencies: { '@tetherto/mdk-client': 'file:../backend/core/client', '@tetherto/mdk-rbac': 'file:../../outside' },
    });
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(join(checkout, 'backend', 'core', 'client'), join(dir, 'node_modules', '@tetherto', 'mdk-client'), 'dir');
    install(dir, '@tetherto/mdk-rbac', '0.14.0');

    const report = check(dir, { checkout });
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([
      expect.objectContaining({
        level: 'warning',
        code: 'not-published',
        package: '@tetherto/mdk-client',
        message:
          '@tetherto/mdk-client is linked from the MDK checkout this CLI runs from (file:../backend/core/client), ' +
          'not installed from the registry.',
      }),
      expect.objectContaining({ level: 'error', code: 'not-published', package: '@tetherto/mdk-rbac' }),
    ]);

    // The same link is an error for a CLI installed from npm.
    expect(check(dir).findings[0]).toMatchObject({ level: 'error', code: 'not-published', package: '@tetherto/mdk-client' });
  });

  it('names the linked path when a registry range resolves into the checkout', () => {
    const checkout = makeTmpDir('mdk-doctor-checkout-');
    manifest(join(checkout, 'backend', 'core', 'client'), { name: '@tetherto/mdk-client', version: '0.14.0' });
    manifest(join(checkout, '..pkgs', 'rbac'), { name: '@tetherto/mdk-rbac', version: '0.14.0' });
    const dir = join(checkout, 'project');
    manifest(dir, { dependencies: { '@tetherto/mdk-client': '^0.14.0', '@tetherto/mdk-rbac': '^0.14.0' } });
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(join(checkout, 'backend', 'core', 'client'), join(dir, 'node_modules', '@tetherto', 'mdk-client'), 'dir');
    // A directory whose name merely starts with `..` is still inside the checkout.
    symlinkSync(join(checkout, '..pkgs', 'rbac'), join(dir, 'node_modules', '@tetherto', 'mdk-rbac'), 'dir');

    const report = check(dir, { checkout });
    expect(report.ok).toBe(true);
    expect(report.findings.map((f) => f.level)).toEqual(['warning', 'warning']);
    expect(report.findings[0]!.message).toMatch(/linked from the MDK checkout this CLI runs from \(.*backend.core.client\), not installed/);
  });

  it('still checks the MAJOR of a linked dependency, and that it is installed', () => {
    const checkout = makeTmpDir('mdk-doctor-checkout-');
    const dir = join(checkout, 'project');
    manifest(dir, {
      dependencies: { '@tetherto/mdk-client': 'file:../backend/core/client', '@tetherto/mdk-rbac': 'file:../backend/core/rbac' },
    });
    install(dir, '@tetherto/mdk-client', '1.0.0');

    expect(check(dir, { checkout }).findings.map((f) => [f.package, f.level, f.code])).toEqual([
      ['@tetherto/mdk-client', 'warning', 'not-published'],
      ['@tetherto/mdk-client', 'error', 'wrong-major'],
      ['@tetherto/mdk-rbac', 'warning', 'not-published'],
      ['@tetherto/mdk-rbac', 'error', 'not-installed'],
    ]);
  });

  it('only warns about a catalog Worker mdk onboard linked from its clone under ~/.mdk/src', () => {
    // The layout onboard writes: <home>/.mdk/src/mdk-v<version>/... and a relative file: link to it.
    const home = makeTmpDir('mdk-doctor-home-');
    const sourceRoot = join(home, '.mdk', 'src');
    const worker = join(sourceRoot, 'mdk-v1.0.0', 'backend', 'workers', 'miners', 'avalon');
    manifest(worker, { name: '@tetherto/mdk-worker-avalon', version: '1.0.0', private: true });
    const dir = join(home, 'proj');
    const spec = 'file:../.mdk/src/mdk-v1.0.0/backend/workers/miners/avalon';
    manifest(dir, { dependencies: { '@tetherto/mdk-worker-avalon': spec } });
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(worker, join(dir, 'node_modules', '@tetherto', 'mdk-worker-avalon'), 'dir');

    const report = check(dir, { cliVersion: '1.0.0', sourceRoot });
    expect(report.ok).toBe(true);
    expect(report.findings).toEqual([
      expect.objectContaining({
        level: 'warning',
        code: 'not-published',
        package: '@tetherto/mdk-worker-avalon',
        message:
          `@tetherto/mdk-worker-avalon is linked from the MDK source clone under ~/.mdk/src (${spec}), ` +
          'not installed from the registry.',
      }),
    ]);

    // A link anywhere else is still an error.
    expect(check(dir, { cliVersion: '1.0.0', sourceRoot: join(home, 'elsewhere') }).findings[0]).toMatchObject({
      level: 'error',
      code: 'not-published',
    });
  });

  it('only warns about a Worker onboard linked from the tree MDK_WORKERS_SOURCE_DIR names', () => {
    // CI testing a packed CLI before its tag is published: onboard links the Workers from a local tree.
    const tree = makeTmpDir('mdk-doctor-tree-');
    const worker = join(tree, 'backend', 'workers', 'miners', 'avalon');
    manifest(worker, { name: '@tetherto/mdk-worker-avalon', version: '1.0.0' });
    const dir = makeTmpDir('mdk-doctor-proj-');
    manifest(dir, { dependencies: { '@tetherto/mdk-worker-avalon': `file:${worker}` } });
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(worker, join(dir, 'node_modules', '@tetherto', 'mdk-worker-avalon'), 'dir');
    const sourceRoot = join(makeTmpDir('mdk-doctor-home-'), '.mdk', 'src');

    vi.stubEnv('MDK_WORKERS_SOURCE_DIR', tree);
    const report = check(dir, { cliVersion: '1.0.0', sourceRoot });
    expect(report.ok).toBe(true);
    expect(report.findings).toEqual([
      expect.objectContaining({
        level: 'warning',
        code: 'not-published',
        message: `@tetherto/mdk-worker-avalon is linked from the MDK source tree MDK_WORKERS_SOURCE_DIR names (file:${worker}), not installed from the registry.`,
      }),
    ]);

    // Unset or empty, it covers nothing: an empty value must not stand for the working directory.
    for (const value of [undefined, '']) {
      if (value === undefined) vi.unstubAllEnvs();
      else vi.stubEnv('MDK_WORKERS_SOURCE_DIR', value);
      expect(check(dir, { cliVersion: '1.0.0', sourceRoot }).findings[0]).toMatchObject({ level: 'error', code: 'not-published' });
    }
    vi.stubEnv('MDK_WORKERS_SOURCE_DIR', '');
    const cwd = process.cwd();
    try {
      process.chdir(tree);
      expect(check(dir, { cliVersion: '1.0.0', sourceRoot }).ok).toBe(false);
    } finally {
      process.chdir(cwd);
    }
  });

  it('says how to restore a missing ~/.mdk/src clone, which npm install cannot create', () => {
    // A committed project checked out on a fresh CI runner: the link points at a clone that is not there.
    const home = makeTmpDir('mdk-doctor-home-');
    const sourceRoot = join(home, '.mdk', 'src');
    const clone = join(sourceRoot, 'mdk-v1.0.0');
    const dir = join(home, 'proj');
    manifest(dir, { dependencies: { '@tetherto/mdk-worker-avalon': 'file:../.mdk/src/mdk-v1.0.0/backend/workers/miners/avalon' } });

    const report = check(dir, { cliVersion: '1.0.0', sourceRoot });
    expect(report.ok).toBe(false);
    expect(report.findings.map((f) => [f.level, f.code])).toEqual([
      ['warning', 'not-published'],
      ['error', 'not-installed'],
    ]);
    // The Worker's dependencies install at the clone root with -w, as onboard installs them: its
    // private siblings (@tetherto/mdk-worker-mock) resolve from the clone, never from npm.
    expect(report.findings[1]!.message).toBe(
      '@tetherto/mdk-worker-avalon (file:../.mdk/src/mdk-v1.0.0/backend/workers/miners/avalon) is not installed: ' +
        `it links into ${clone}, the MDK source clone mdk onboard makes, which is not on this machine. ` +
        `npm install cannot create it: run git clone --depth 1 --branch v1.0.0 https://github.com/tetherto/mdk ${clone}, ` +
        `then (cd ${clone} && npm install --ignore-scripts -w backend/workers/miners/avalon), ` +
        'then npm install in the project directory; or run mdk onboard on this machine.',
    );

    // With the clone there and only the Worker not installed, npm install is the fix again.
    mkdirSync(clone, { recursive: true });
    expect(check(dir, { cliVersion: '1.0.0', sourceRoot }).findings[1]!.message).toBe(
      '@tetherto/mdk-worker-avalon (file:../.mdk/src/mdk-v1.0.0/backend/workers/miners/avalon) is not installed. ' +
        'Run npm install in the project directory.',
    );
  });

  it('restores a missing fallback clone of main at the commit its folder names, and any other folder plainly', () => {
    const home = makeTmpDir('mdk-doctor-home-');
    const sourceRoot = join(home, '.mdk', 'src');
    const dir = join(home, 'proj');
    manifest(dir, {
      dependencies: {
        '@tetherto/mdk-worker-avalon': 'file:../.mdk/src/mdk-main-c9aefd5d0481/backend/workers/miners/avalon',
        '@tetherto/mdk-worker-satec': 'file:../.mdk/src/custom/backend/workers/power-meter/satec',
      },
    });

    const messages = check(dir, { cliVersion: '1.0.0', sourceRoot })
      .findings.filter((f) => f.code === 'not-installed')
      .map((f) => f.message);
    // main has moved on since the clone was made: a plain clone of its tip may hold other Workers.
    const fallback = join(sourceRoot, 'mdk-main-c9aefd5d0481');
    expect(messages[0]).toContain(
      `run git clone https://github.com/tetherto/mdk ${fallback} && git -C ${fallback} checkout c9aefd5d0481, ` +
        `then (cd ${fallback} && npm install --ignore-scripts -w backend/workers/miners/avalon),`,
    );
    const custom = join(sourceRoot, 'custom');
    expect(messages[1]).toContain(`run git clone --depth 1 https://github.com/tetherto/mdk ${custom}, then`);
  });

  it('never puts shell syntax from a dependency path into the restore command', () => {
    // The folder name comes from the project's package.json, which can be anyone's.
    const home = makeTmpDir('mdk-doctor-home-');
    const sourceRoot = join(home, '.mdk', 'src');
    const dir = join(home, 'proj');
    manifest(dir, { dependencies: { '@tetherto/mdk-worker-avalon': 'file:../.mdk/src/mdk-$(id)/backend/workers/miners/avalon' } });

    const message = check(dir, { cliVersion: '1.0.0', sourceRoot }).findings.find((f) => f.code === 'not-installed')!.message;
    const clone = shellArg(join(sourceRoot, 'mdk-$(id)'));
    expect(message).not.toContain('--branch');
    expect(message).toContain(`run git clone --depth 1 https://github.com/tetherto/mdk ${clone}, then (cd ${clone} && npm install`);
    expect(clone).not.toBe(join(sourceRoot, 'mdk-$(id)'));
  });

  it('quotes the clone folder in the restore command when the home path holds a space', () => {
    const home = join(makeTmpDir('mdk-doctor-home-'), 'Jane Doe');
    const clone = join(home, '.mdk', 'src', 'mdk-v1.0.0');
    const dir = join(home, 'proj');
    manifest(dir, { dependencies: { '@tetherto/mdk-worker-avalon': 'file:../.mdk/src/mdk-v1.0.0/backend/workers/miners/avalon' } });

    const message = check(dir, { cliVersion: '1.0.0', sourceRoot: join(home, '.mdk', 'src') }).findings[1]!.message;
    expect(message).toContain(`git clone --depth 1 --branch v1.0.0 https://github.com/tetherto/mdk ${shellArg(clone)},`);
    expect(message).toContain(`(cd ${shellArg(clone)} && npm install --ignore-scripts -w backend/workers/miners/avalon)`);
    expect(shellArg(clone)).not.toBe(clone);
  });

  it('says why a Worker linked from a fallback clone of main is in another MAJOR', () => {
    // Before the release tag is on the MDK repo, onboard clones main, whose packages can still be on the last release.
    const home = makeTmpDir('mdk-doctor-home-');
    const sourceRoot = join(home, '.mdk', 'src');
    const clone = join(sourceRoot, 'mdk-main-c9aefd5d0481');
    manifest(join(clone, 'backend', 'workers', 'miners', 'avalon'), { name: '@tetherto/mdk-worker-avalon', version: '0.15.0' });
    manifest(join(sourceRoot, 'mdk-v1.0.0', 'backend', 'workers', 'power-meter', 'satec'), {
      name: '@tetherto/mdk-worker-satec',
      version: '0.15.0',
    });
    const dir = join(home, 'proj');
    manifest(dir, {
      dependencies: {
        '@tetherto/mdk-worker-avalon': 'file:../.mdk/src/mdk-main-c9aefd5d0481/backend/workers/miners/avalon',
        '@tetherto/mdk-worker-satec': 'file:../.mdk/src/mdk-v1.0.0/backend/workers/power-meter/satec',
      },
    });
    mkdirSync(join(dir, 'node_modules', '@tetherto'), { recursive: true });
    symlinkSync(join(clone, 'backend', 'workers', 'miners', 'avalon'), join(dir, 'node_modules', '@tetherto', 'mdk-worker-avalon'), 'dir');
    symlinkSync(
      join(sourceRoot, 'mdk-v1.0.0', 'backend', 'workers', 'power-meter', 'satec'),
      join(dir, 'node_modules', '@tetherto', 'mdk-worker-satec'),
      'dir',
    );

    const wrong = check(dir, { cliVersion: '1.0.0', sourceRoot }).findings.filter((f) => f.code === 'wrong-major');
    expect(wrong.map((f) => [f.package, f.level])).toEqual([
      ['@tetherto/mdk-worker-avalon', 'error'],
      ['@tetherto/mdk-worker-satec', 'error'],
    ]);
    expect(wrong[0]!.message).toBe(
      '@tetherto/mdk-worker-avalon is installed at 0.15.0, but this stack runs MDK 1.x (CLI 1.0.0). ' +
        `It is linked from ${clone}, a clone of main that mdk onboard fell back to because v1.0.0 ` +
        'was not on https://github.com/tetherto/mdk yet. Once that tag is published, run mdk onboard again to link it from the release.',
    );
    // A release clone gets the plain message: the fallback is not the cause there.
    expect(wrong[1]!.message).toBe('@tetherto/mdk-worker-satec is installed at 0.15.0, but this stack runs MDK 1.x (CLI 1.0.0).');
  });

  it('skips catalog packages that install from their own repository, and still checks what they depend on', () => {
    const dir = project({ '@tetherto/mdk-app-agent': 'github:tetherto/mdk-app-agent' });
    const demo = install(dir, '@tetherto/mdk-app-agent', '3.1.0', {
      dependencies: { '@tetherto/mdk-client': '^1.0.0' },
      devDependencies: { '@tetherto/mdk-worker': '^1.0.0' },
    });
    install(demo, '@tetherto/mdk-client', '1.0.0');

    const report = check(dir, {}, stackSpec([], ['@tetherto/mdk-app-agent']));
    expect(report.skipped).toEqual(['@tetherto/mdk-app-agent']);
    expect(report.manifests).toEqual(['package.json', 'node_modules/@tetherto/mdk-app-agent/package.json']);
    // An installed package's devDependencies are not installed, so only its dependencies count.
    expect(report.checked).toBe(1);
    expect(report.findings).toEqual([
      expect.objectContaining({
        code: 'wrong-major',
        package: '@tetherto/mdk-client',
        manifest: 'node_modules/@tetherto/mdk-app-agent/package.json',
      }),
    ]);
  });

  it('reads the packages mdk.yaml declares: a local path and a subpath of an installed package', () => {
    const dir = project();
    manifest(join(dir, 'vendor', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    install(join(dir, 'vendor', 'rig'), '@tetherto/mdk-worker', '0.14.0');
    const suite = install(dir, '@your-org/mdk-suite', '2.0.0', { dependencies: { '@tetherto/mdk-client': '^0.14.0' } });
    mkdirSync(join(suite, 'apps', 'ops'), { recursive: true });
    install(dir, '@tetherto/mdk-client', '0.14.0');

    const report = check(
      dir,
      {},
      stackSpec(['./vendor/rig', '@your-org/not-installed'], ['@your-org/mdk-suite/apps/ops']),
    );
    expect(report.manifests).toEqual(['package.json', 'vendor/rig/package.json', 'node_modules/@your-org/mdk-suite/package.json']);
    expect(report).toMatchObject({ checked: 2, findings: [], ok: true });
  });

  it('never reads a package.json above the project for a declared path that has none', () => {
    const outer = makeTmpDir('mdk-doctor-outer-');
    manifest(outer, { dependencies: { '@tetherto/mdk-client': 'file:../nowhere' } });
    const dir = join(outer, 'stack');
    mkdirSync(join(dir, 'vendor', 'rig'), { recursive: true });

    expect(check(dir, {}, stackSpec(['./vendor/rig']))).toMatchObject({ manifests: [], checked: 0, ok: true });
  });

  it('reads only its own package.json for a declared path outside the project', () => {
    const outer = makeTmpDir('mdk-doctor-outer-');
    manifest(outer, { dependencies: { '@tetherto/mdk-client': 'file:../nowhere' } });
    const dir = join(outer, 'stack');
    mkdirSync(dir);
    mkdirSync(join(outer, 'plugins', 'bare'), { recursive: true });
    manifest(join(outer, 'plugins', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    install(join(outer, 'plugins', 'rig'), '@tetherto/mdk-worker', '0.14.0');

    expect(check(dir, {}, stackSpec(['../plugins/bare', '../plugins/rig']))).toMatchObject({
      manifests: ['../plugins/rig/package.json'],
      checked: 1,
      findings: [],
    });
  });

  it('reads a Worker directory that is a link to one', () => {
    const dir = project();
    const elsewhere = join(makeTmpDir('mdk-doctor-linked-'), 'rig');
    manifest(elsewhere, { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
    mkdirSync(join(dir, 'workers'));
    symlinkSync(elsewhere, join(dir, 'workers', 'rig'), 'dir');

    expect(check(dir)).toMatchObject({ checked: 1, findings: [{ code: 'not-installed', package: '@tetherto/mdk-worker' }] });
  });

  it('counts the devDependencies of a project that itself sits under a node_modules directory', () => {
    const dir = join(makeTmpDir('mdk-doctor-nested-'), 'node_modules', 'stack');
    manifest(dir, { devDependencies: { '@tetherto/mdk-cli': '^0.14.0' } });

    expect(check(dir)).toMatchObject({ manifests: ['package.json'], checked: 1, findings: [{ code: 'not-installed' }] });
  });

  it('skips a manifest that is not a JSON object, and dependency fields of the wrong shape', () => {
    const dir = project();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: ['@tetherto/mdk-client'], devDependencies: { '@tetherto/mdk-cli': 14 } }));
    mkdirSync(join(dir, 'workers', 'broken'), { recursive: true });
    writeFileSync(join(dir, 'workers', 'broken', 'package.json'), '{ not json');
    mkdirSync(join(dir, 'workers', 'list'), { recursive: true });
    writeFileSync(join(dir, 'workers', 'list', 'package.json'), '[]');

    expect(check(dir)).toMatchObject({ manifests: ['package.json'], checked: 0, findings: [], ok: true });
  });

  it('reads nothing from a directory without a package.json', () => {
    expect(check(makeTmpDir('mdk-doctor-empty-'))).toMatchObject({ manifests: [], checked: 0, ok: true });
  });

  describe('with a registry lookup', () => {
    it('asks once per installed version, and stops asking once the registry does not answer', () => {
      const dir = project({
        '@tetherto/mdk-client': '^0.14.0',
        '@tetherto/mdk-rbac': '^0.14.0',
        '@tetherto/mdk-mcp': '^0.14.0',
        '@tetherto/mdk-stats': '^0.14.0',
      });
      install(dir, '@tetherto/mdk-client', '0.14.0');
      install(dir, '@tetherto/mdk-rbac', '0.14.1');
      install(dir, '@tetherto/mdk-mcp', '0.14.2');
      install(dir, '@tetherto/mdk-stats', '0.14.3');
      manifest(join(dir, 'workers', 'rig'), { dependencies: { '@tetherto/mdk-client': '^0.14.0' } });
      const registry = vi.fn((name: string) =>
        name === '@tetherto/mdk-client' ? 'published' : name === '@tetherto/mdk-rbac' ? 'missing' : 'unknown',
      );

      const report = check(dir, { registry });
      expect(registry.mock.calls.map(([name, version]) => `${name}@${version}`)).toEqual([
        '@tetherto/mdk-client@0.14.0',
        '@tetherto/mdk-rbac@0.14.1',
        '@tetherto/mdk-mcp@0.14.2',
      ]);
      expect(report.ok).toBe(false);
      expect(report.findings).toEqual([
        expect.objectContaining({
          level: 'error',
          code: 'not-on-registry',
          message:
            '@tetherto/mdk-rbac@0.14.1 was not found on the registry npm uses here: it is not published there, ' +
            'or this npm may not read it.',
        }),
        expect.objectContaining({
          level: 'warning',
          code: 'registry-unverified',
          message: '@tetherto/mdk-mcp@0.14.2 could not be verified: the registry did not answer.',
        }),
        // Not asked: the registry had already failed to answer.
        expect.objectContaining({ level: 'warning', code: 'registry-unverified', package: '@tetherto/mdk-stats' }),
      ]);
    });

    it('does not fail the check when the registry only could not be reached', () => {
      const dir = project({ '@tetherto/mdk-client': '^0.14.0' });
      install(dir, '@tetherto/mdk-client', '0.14.0');
      expect(check(dir, { registry: () => 'unknown' })).toMatchObject({ ok: true, findings: [{ level: 'warning' }] });
    });

    it('asks from the directory npm installed the copy from, whose .npmrc npm reads', () => {
      const dir = project({ rig: 'file:./workers/rig', '@your-org/mdk-worker-x': '^1.0.0', '@tetherto/mdk-client': '^0.14.0' });
      install(dir, '@tetherto/mdk-client', '0.14.0');
      manifest(join(dir, 'workers', 'rig'), { dependencies: { '@tetherto/mdk-worker': '^0.14.0' } });
      install(dir, '@tetherto/mdk-worker', '0.14.0');
      manifest(join(dir, 'workers', 'solo'), { dependencies: { '@tetherto/mdk-stats': '^0.14.0' } });
      install(join(dir, 'workers', 'solo'), '@tetherto/mdk-stats', '0.14.0');
      const x = install(dir, '@your-org/mdk-worker-x', '1.0.0', { dependencies: { '@tetherto/mdk-rbac': '^0.14.0' } });
      install(x, '@tetherto/mdk-rbac', '0.14.0');
      const registry = vi.fn(() => 'published' as const);

      check(dir, { registry }, stackSpec(['@your-org/mdk-worker-x']));
      const root = realpathSync(dir);
      expect(registry.mock.calls).toEqual([
        ['@tetherto/mdk-client', '0.14.0', root],
        ['@tetherto/mdk-worker', '0.14.0', root],
        ['@tetherto/mdk-stats', '0.14.0', join(root, 'workers', 'solo')],
        ['@tetherto/mdk-rbac', '0.14.0', root],
      ]);
    });

    it('keeps the answers of one install directory apart from those of another', () => {
      const dir = project({ '@tetherto/mdk-client': '^0.14.0', '@tetherto/mdk-rbac': '^0.14.0' });
      install(dir, '@tetherto/mdk-client', '0.14.0');
      install(dir, '@tetherto/mdk-rbac', '0.14.0');
      const solo = join(dir, 'workers', 'solo');
      manifest(solo, { dependencies: { '@tetherto/mdk-client': '^0.14.0', '@tetherto/mdk-rbac': '^0.14.0' } });
      install(solo, '@tetherto/mdk-client', '0.14.0');
      install(solo, '@tetherto/mdk-rbac', '0.14.0');
      const root = realpathSync(dir);
      // The project's registry does not answer; the Worker's own has only one of the two.
      const registry = vi.fn((name: string, _version: string, from: string) =>
        from === root ? 'unknown' : name === '@tetherto/mdk-rbac' ? 'missing' : 'published',
      );

      const report = check(dir, { registry });
      expect(registry.mock.calls.map(([name, , from]) => [name, from])).toEqual([
        ['@tetherto/mdk-client', root],
        ['@tetherto/mdk-client', join(root, 'workers', 'solo')],
        ['@tetherto/mdk-rbac', join(root, 'workers', 'solo')],
      ]);
      expect(report.findings.map((f) => [f.manifest, f.package, f.code])).toEqual([
        ['package.json', '@tetherto/mdk-client', 'registry-unverified'],
        ['package.json', '@tetherto/mdk-rbac', 'registry-unverified'],
        ['workers/solo/package.json', '@tetherto/mdk-rbac', 'not-on-registry'],
      ]);
    });

    it('does not ask about a linked, missing or wrong-MAJOR dependency', () => {
      const dir = project({
        '@tetherto/mdk-client': 'file:../client',
        '@tetherto/mdk-rbac': '^0.14.0',
        '@tetherto/mdk-mcp': '^1.0.0',
      });
      install(dir, '@tetherto/mdk-client', '0.14.0');
      install(dir, '@tetherto/mdk-mcp', '1.0.0');
      const registry = vi.fn(() => 'published' as const);

      check(dir, { registry });
      expect(registry).not.toHaveBeenCalled();
    });
  });
});

describe('verifyPublished', () => {
  const view = (name: string, version: string) => [npmBin(), ['view', `${name}@${version}`, 'version', '--json']];

  it('reads a version npm prints back as published', () => {
    spawnSyncMock.mockReturnValue({ status: 0, stdout: '"0.14.0"\n', stderr: '' });
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj')).toBe('published');
    expect(spawnSyncMock).toHaveBeenCalledWith(
      ...view('@tetherto/mdk-client', '0.14.0'),
      expect.objectContaining({ cwd: '/proj', encoding: 'utf8', timeout: 15_000 }),
    );
  });

  it('runs through the NPM wrapper when one is set', () => {
    vi.stubEnv('NPM', 'sfw npm');
    spawnSyncMock.mockReturnValue({ status: 0, stdout: '"0.14.0"\n', stderr: '' });
    verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj');
    expect(spawnSyncMock).toHaveBeenCalledWith('sfw', ['npm', 'view', '@tetherto/mdk-client@0.14.0', 'version', '--json'], expect.anything());
  });

  it('reads a 404 as missing, for a version or a whole package', () => {
    spawnSyncMock.mockReturnValue({
      status: 1,
      stdout: '{ "error": { "code": "E404", "summary": "No match found for version 9.9.9" } }',
      stderr: 'npm error code E404\n',
    });
    expect(verifyPublished('@tetherto/mdk-client', '9.9.9', '/proj')).toBe('missing');
    spawnSyncMock.mockReturnValue({ status: 1, stdout: null, stderr: 'npm error code E404\nnpm error 404 Not Found\n' });
    expect(verifyPublished('@tetherto/mdk-nope', '1.0.0', '/proj')).toBe('missing');
  });

  it('reads a clean answer with no version in it as missing', () => {
    spawnSyncMock.mockReturnValue({ status: 0, stdout: '\n', stderr: '' });
    expect(verifyPublished('@tetherto/mdk-client', '9.9.9', '/proj')).toBe('missing');
    spawnSyncMock.mockReturnValue({ status: 0, stdout: null, stderr: null });
    expect(verifyPublished('@tetherto/mdk-client', '9.9.9', '/proj')).toBe('missing');
  });

  it('reads anything else as unknown: offline, a timeout, an auth failure, an unexpected answer', () => {
    spawnSyncMock.mockReturnValue({ status: 1, stdout: '', stderr: 'npm error code ENOTFOUND\n' });
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj')).toBe('unknown');
    spawnSyncMock.mockReturnValue({ status: 1, stdout: null, stderr: null });
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj')).toBe('unknown');
    spawnSyncMock.mockReturnValue({ error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }), status: null });
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj')).toBe('unknown');
    spawnSyncMock.mockReturnValue({ status: 1, stdout: '', stderr: 'npm error code E401\n' });
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj')).toBe('unknown');
    spawnSyncMock.mockReturnValue({ status: 0, stdout: '"0.14.1"\n', stderr: '' });
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0', '/proj')).toBe('unknown');
  });

  it('never hands npm a name or version a shell could interpret', () => {
    expect(verifyPublished('@tetherto/mdk-client; rm -rf .', '0.14.0', '/proj')).toBe('unknown');
    expect(verifyPublished('@tetherto/mdk-client', '0.14.0 && whoami', '/proj')).toBe('unknown');
    expect(spawnSyncMock).not.toHaveBeenCalled();
  });
});
