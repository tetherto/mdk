import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';
import type { InstallResult } from '../../src/lib/npm.js';

const installDepsMock = vi.hoisted(() => vi.fn((): InstallResult => ({ ok: true })));
vi.mock('../../src/lib/npm.js', () => ({ installDeps: installDepsMock, npmCommand: (args: string[]) => ['npm', args] }));

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  exitCode: number | null = null;
  signalCode: string | null = null;
  kill = vi.fn((_signal?: string) => {
    this.emit('exit', 0, null);
    return true;
  });
  // Like Node, the exit status is set before 'exit' is emitted.
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'exit') [this.exitCode, this.signalCode] = args as [number | null, string | null];
    return super.emit(event, ...args);
  }
}

/** Mocks `process.kill` for a process group that npm leads and that dies on a `fatal` signal. */
function mockGroup(child: FakeChild, fatal: string[]) {
  let alive = true;
  return vi.spyOn(process, 'kill').mockImplementation(((_pid: number, sig: string | number) => {
    if (!alive) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    if (typeof sig === 'string' && fatal.includes(sig)) {
      alive = false;
      child.emit('exit', null, sig);
    }
    return true;
  }) as typeof process.kill);
}

const spawnMock = vi.hoisted(() => vi.fn());
const spawnSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn: spawnMock, spawnSync: spawnSyncMock }));

const {
  createDashboard,
  dashboardNameFromStack,
  dashboardNames,
  findDashboardDir,
  rewriteDocLinks,
  runDashboard,
  shellTemplateUrl,
  staleDashboardWarning,
} = await import('../../src/lib/dashboard.js');

afterEach(() => {
  cleanupTmpDirs();
  vi.clearAllMocks();
});

describe('dashboardNameFromStack / shellTemplateUrl', () => {
  it('derives the dashboard package name from the stack name', () => {
    expect(dashboardNameFromStack('demo')).toBe('demo-dashboard');
  });

  it('builds the GitHub tree URL for a ref, defaulting to the CLI release tag', () => {
    const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8'));
    expect(shellTemplateUrl()).toContain(`/tree/v${version}/examples/mdk-ui-shell-template`);
    expect(shellTemplateUrl('v1.2.3')).toContain('/tree/v1.2.3/');
    expect(() => shellTemplateUrl('../../evil')).toThrow(/Invalid git ref/);
  });
});

describe('rewriteDocLinks', () => {
  it('pins links that leave the app to GitHub and keeps the rest', () => {
    const dir = makeTmpDir();
    mkdirSync(join(dir, 'docs'));
    writeFileSync(
      join(dir, 'USAGE.md'),
      [
        '[apps](../../docs/guides/gateway/apps.md#manifest) and [site](../mvp-site/README.md)',
        '[utils](../../ui/packages/ui-foundation/src/utils/) [env](./src/constants/env.ts) [web](https://x.dev/a)',
        '[slug]: ../../packages/cli/README.md',
        '```md',
        '[kept](../../in/code.md)',
        '```',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(join(dir, 'docs', 'nested.md'), '[top](../README.md) [repo](../../../README.md)', 'utf8');

    rewriteDocLinks(dir, 'v9.9.9');

    const base = 'https://github.com/tetherto/mdk';
    expect(readFileSync(join(dir, 'USAGE.md'), 'utf8').split('\n')).toEqual([
      `[apps](${base}/blob/v9.9.9/docs/guides/gateway/apps.md#manifest) and [site](${base}/blob/v9.9.9/examples/mvp-site/README.md)`,
      `[utils](${base}/tree/v9.9.9/ui/packages/ui-foundation/src/utils) [env](./src/constants/env.ts) [web](https://x.dev/a)`,
      `[slug]: ${base}/blob/v9.9.9/packages/cli/README.md`,
      '```md',
      '[kept](../../in/code.md)',
      '```',
    ]);
    expect(readFileSync(join(dir, 'docs', 'nested.md'), 'utf8')).toBe(
      `[top](../README.md) [repo](${base}/blob/v9.9.9/README.md)`,
    );
  });
});

describe('findDashboardDir', () => {
  it('returns null when there is no apps/ directory at all', () => {
    expect(findDashboardDir(makeTmpDir())).toBeNull();
  });

  it('finds the canonical apps/dashboard when it has a dev script', () => {
    const dir = makeTmpDir();
    const appPath = join(dir, 'apps', 'dashboard');
    mkdirSync(appPath, { recursive: true });
    writeFileSync(join(appPath, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    expect(findDashboardDir(dir)).toBe(appPath);
  });

  it('falls back to scanning apps/* for the first app with a dev script', () => {
    const dir = makeTmpDir();
    const noDev = join(dir, 'apps', 'aaa-no-dev');
    mkdirSync(noDev, { recursive: true });
    writeFileSync(join(noDev, 'package.json'), JSON.stringify({ scripts: {} }));
    const withDev = join(dir, 'apps', 'bbb-custom');
    mkdirSync(withDev, { recursive: true });
    writeFileSync(join(withDev, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    expect(findDashboardDir(dir)).toBe(withDev);
  });

  it('returns null when apps/ exists but nothing inside has a dev script', () => {
    const dir = makeTmpDir();
    const noDev = join(dir, 'apps', 'not-an-app');
    mkdirSync(noDev, { recursive: true });
    writeFileSync(join(noDev, 'package.json'), '{ not json');
    expect(findDashboardDir(dir)).toBeNull();
  });

  // A project can hold more than one dashboard (`mdk create dashboard ui2`),
  // so a named request is `apps/<name>` or nothing — never a neighbour.
  it('selects apps/<name> when given a name, over the canonical dashboard', () => {
    const dir = makeTmpDir();
    for (const name of ['dashboard', 'ui2']) {
      const appPath = join(dir, 'apps', name);
      mkdirSync(appPath, { recursive: true });
      writeFileSync(join(appPath, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    }
    expect(findDashboardDir(dir, 'ui2')).toBe(join(dir, 'apps', 'ui2'));
    expect(findDashboardDir(dir, 'dashboard')).toBe(join(dir, 'apps', 'dashboard'));
  });

  it('returns null for a named dashboard that does not exist, rather than falling back', () => {
    const dir = makeTmpDir();
    const appPath = join(dir, 'apps', 'dashboard');
    mkdirSync(appPath, { recursive: true });
    writeFileSync(join(appPath, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    expect(findDashboardDir(dir, 'nope')).toBeNull();
  });

  it('returns null for a named app with no dev script', () => {
    const dir = makeTmpDir();
    const appPath = join(dir, 'apps', 'plain-app');
    mkdirSync(appPath, { recursive: true });
    writeFileSync(join(appPath, 'package.json'), JSON.stringify({ scripts: { 'dev:ui': 'vite build --watch' } }));
    expect(findDashboardDir(dir, 'plain-app')).toBeNull();
  });

  // The command validates the name first; this is the backstop behind it.
  it('refuses a name that would escape apps/', () => {
    const dir = makeTmpDir();
    const appPath = join(dir, 'apps', 'dashboard');
    mkdirSync(appPath, { recursive: true });
    writeFileSync(join(appPath, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    for (const name of ['..', '../..', join('..', '..'), '']) {
      expect(findDashboardDir(dir, name)).toBeNull();
    }
  });
});

describe('dashboardNames', () => {
  it('lists every app with a dev script, sorted, and nothing else', () => {
    const dir = makeTmpDir();
    const write = (name: string, scripts: Record<string, string>) => {
      const appPath = join(dir, 'apps', name);
      mkdirSync(appPath, { recursive: true });
      writeFileSync(join(appPath, 'package.json'), JSON.stringify({ scripts }));
    };
    write('ui2', { dev: 'vite' });
    write('dashboard', { dev: 'vite' });
    // A scaffolded app declares `dev:ui`, not `dev` — it is not a dashboard.
    write('ops-center', { 'dev:ui': 'npm --prefix ui-src run dev' });
    expect(dashboardNames(dir)).toEqual(['dashboard', 'ui2']);
  });

  it('is empty when there is no apps/ directory', () => {
    expect(dashboardNames(makeTmpDir())).toEqual([]);
  });
});

describe('staleDashboardWarning', () => {
  const { version: cliVersion } = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8'));

  function dashboard(subdir: string, manifest: string): { project: string; dir: string } {
    const project = makeTmpDir();
    const dir = join(project, subdir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), manifest);
    return { project, dir };
  }

  it('warns when the dashboard came from an older template, naming the recreate command', () => {
    const { project, dir } = dashboard(join('apps', 'dashboard'), JSON.stringify({ version: '0.12.0' }));
    const warning = staleDashboardWarning(project, dir);
    expect(warning).toContain(`apps/dashboard was scaffolded from the MDK 0.12.0 template and this CLI is ${cliVersion}`);
    expect(warning).toContain('`mdk create dashboard --force`');
  });

  it('names a dashboard outside apps/dashboard in the recreate command', () => {
    const { project, dir } = dashboard(join('apps', 'ops-ui'), JSON.stringify({ version: '0.9.0' }));
    expect(staleDashboardWarning(project, dir)).toContain('`mdk create dashboard ops-ui --force`');
  });

  it.each([
    ['the same version', JSON.stringify({ version: cliVersion })],
    ['a newer version', JSON.stringify({ version: '99.0.0' })],
    ['no version', JSON.stringify({})],
    ['an unreadable package.json', '{ not json'],
  ])('stays quiet for %s', (_label, manifest) => {
    const { project, dir } = dashboard(join('apps', 'dashboard'), manifest);
    expect(staleDashboardWarning(project, dir)).toBeUndefined();
  });
});

describe('runDashboard', () => {
  const listening = (child: FakeChild): boolean =>
    child.stdout.emit('data', Buffer.from('  ➜  Local:   http://localhost:3030/\n'));

  it('resolves once the dev server prints its URL, and stops it with SIGTERM', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);

    let resolved = false;
    const promise = runDashboard('/some/dir').then((handle) => ((resolved = true), handle));
    child.emit('spawn');
    child.stdout.emit('data', Buffer.from('> vite\n'));
    await Promise.resolve();
    expect(resolved, 'not before the dev server is up').toBe(false);
    listening(child);
    const handle = await promise;

    expect(spawnMock).toHaveBeenCalledWith('npm', ['run', 'dev'], expect.objectContaining({ cwd: '/some/dir' }));
    expect(stdout.mock.calls.join(''), "the dev server's output is passed on").toContain('> vite');
    await handle.stop();
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    expect(await Promise.race([handle.crashed, Promise.resolve('none')]), 'a stop is not a crash').toBe('none');
    stdout.mockRestore();
  });

  it.skipIf(process.platform === 'win32')(
    'runs the dev server in its own process group and stops the whole group',
    async () => {
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      const kill = mockGroup(child, ['SIGTERM']);

      const promise = runDashboard('/some/dir');
      listening(child);
      const handle = await promise;
      expect(spawnMock.mock.calls.at(-1)![2]).toMatchObject({ detached: true, stdio: ['ignore', 'pipe', 'inherit'] });

      await handle.stop();
      expect(kill, 'the negative pid signals npm, its shell and Vite together').toHaveBeenCalledWith(-4242, 'SIGTERM');
      expect(child.kill).not.toHaveBeenCalled();
      kill.mockRestore();
      stdout.mockRestore();
    },
  );

  // The CLI's shutdown is installed only once the dev server is up, and the
  // detached group never sees the terminal's Ctrl+C: without this, Ctrl+C
  // during startup exited the CLI and left Vite holding its port.
  it.skipIf(process.platform === 'win32').each(['SIGINT', 'SIGHUP'] as const)(
    'stops the group on %s while the dev server is starting',
    async (signal) => {
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      const kill = mockGroup(child, ['SIGTERM']);
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const listeners = process.listenerCount(signal);
      try {
        void runDashboard('/some/dir');
        expect(process.listenerCount(signal)).toBe(listeners + 1);
        process.emit(signal, signal);
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(130));
        expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM');
        expect(process.listenerCount(signal), 'removed once the dev server is gone').toBe(listeners);
      } finally {
        kill.mockRestore();
        exit.mockRestore();
        stderr.mockRestore();
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'gives up on a dev server that ignores SIGTERM after the grace period, or at once on a second Ctrl+C',
    async () => {
      vi.useFakeTimers();
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      try {
        void runDashboard('/some/dir').catch(() => {});
        process.emit('SIGINT', 'SIGINT');
        await vi.advanceTimersByTimeAsync(2999);
        expect(kill).not.toHaveBeenCalledWith(-4242, 'SIGKILL');
        await vi.advanceTimersByTimeAsync(1);
        expect(kill, 'escalated before the shutdown gives up').toHaveBeenCalledWith(-4242, 'SIGKILL');
        await vi.advanceTimersByTimeAsync(1999);
        expect(exit).not.toHaveBeenCalled();
        expect(stderr.mock.calls.join('')).toContain('Stopping (SIGINT)');
        await vi.advanceTimersByTimeAsync(1);
        expect(exit).toHaveBeenCalledWith(130);
        expect(stderr.mock.calls.join('')).toContain('Shutdown timed out after 5000ms');

        exit.mockClear();
        process.emit('SIGINT', 'SIGINT');
        expect(exit, 'a second Ctrl+C does not wait').toHaveBeenCalledWith(130);
      } finally {
        child.emit('exit', 0, null);
        await vi.advanceTimersByTimeAsync(0);
        kill.mockRestore();
        exit.mockRestore();
        stderr.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it.skipIf(process.platform === 'win32')('signals the child itself when its group is already gone', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = Object.assign(new FakeChild(), { pid: 4242 });
    spawnMock.mockReturnValue(child);
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    });
    try {
      const promise = runDashboard('/some/dir');
      listening(child);
      const handle = await promise;
      await handle.stop();
      expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM');
      expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    } finally {
      kill.mockRestore();
      stdout.mockRestore();
    }
  });

  it.skipIf(process.platform === 'win32')('kills a group that ignores SIGTERM once stop() has waited 3s', async () => {
    vi.useFakeTimers();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = Object.assign(new FakeChild(), { pid: 4242 });
    spawnMock.mockReturnValue(child);
    const kill = mockGroup(child, ['SIGKILL']);
    try {
      const promise = runDashboard('/some/dir');
      listening(child);
      const handle = await promise;
      let stopped = false;
      void handle.stop().then(() => (stopped = true));
      await vi.advanceTimersByTimeAsync(2999);
      expect(stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL');
      expect(stopped).toBe(true);
    } finally {
      kill.mockRestore();
      stdout.mockRestore();
      vi.useRealTimers();
    }
  });

  it.skipIf(process.platform === 'win32')('still kills Vite when npm exits on SIGTERM without it', async () => {
    vi.useFakeTimers();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = Object.assign(new FakeChild(), { pid: 4242 });
    spawnMock.mockReturnValue(child);
    // npm exits on SIGTERM; Vite, still in the group, only dies on SIGKILL.
    let viteAlive = true;
    const kill = vi.spyOn(process, 'kill').mockImplementation(((_pid: number, sig: string | number) => {
      if (!viteAlive) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
      if (sig === 'SIGTERM') child.emit('exit', null, 'SIGTERM');
      if (sig === 'SIGKILL') viteAlive = false;
      return true;
    }) as typeof process.kill);
    try {
      const promise = runDashboard('/some/dir');
      listening(child);
      const handle = await promise;
      let stopped = false;
      void handle.stop().then(() => (stopped = true));
      await vi.advanceTimersByTimeAsync(2999);
      expect(stopped, 'npm is gone, but Vite still holds the group').toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL');
      expect(stopped).toBe(true);
    } finally {
      kill.mockRestore();
      stdout.mockRestore();
      vi.useRealTimers();
    }
  });

  // Runs on every platform: process.platform is stubbed, and taskkill mocked.
  describe('on Windows', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const nodeOptions = process.env.NODE_OPTIONS;
    beforeEach(() => Object.defineProperty(process, 'platform', { ...platform, value: 'win32' }));
    afterEach(() => {
      Object.defineProperty(process, 'platform', platform);
      if (nodeOptions === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = nodeOptions;
    });

    async function started(child: FakeChild) {
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      try {
        const promise = runDashboard('/some/dir');
        listening(child);
        return await promise;
      } finally {
        stdout.mockRestore();
      }
    }

    it('runs the dev server through a shell, with the guard preloaded and told the CLI pid', async () => {
      process.env.NODE_OPTIONS = '--max-old-space-size=4096';
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      await started(child);

      const opts = spawnMock.mock.calls.at(-1)![2] as { env: NodeJS.ProcessEnv; detached: boolean; shell: boolean; stdio: unknown };
      expect(opts).toMatchObject({ detached: false, shell: true, stdio: ['inherit', 'pipe', 'inherit'] });
      expect(opts.env.MDK_DASHBOARD_PARENT_PID).toBe(String(process.pid));
      const [kept, preload, ...rest] = opts.env.NODE_OPTIONS!.split(' ');
      expect(kept, "the user's own NODE_OPTIONS are kept").toBe('--max-old-space-size=4096');
      expect(rest).toEqual([]);
      expect(preload).toMatch(/^--import=file:\/\/\S+\/dashboard-guard\.ts$/);
      expect(existsSync(fileURLToPath(preload!.slice('--import='.length))), 'the preload points at the real guard').toBe(true);
    });

    it('leaves NODE_OPTIONS as just the guard when the user set none', async () => {
      delete process.env.NODE_OPTIONS;
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      await started(child);
      const { env } = spawnMock.mock.calls.at(-1)![2] as { env: NodeJS.ProcessEnv };
      expect(env.NODE_OPTIONS).toMatch(/^--import=file:\/\/\S+$/);
    });

    it('stops the whole process tree with taskkill, not the shell alone', async () => {
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      const kill = vi.spyOn(process, 'kill');
      spawnSyncMock.mockImplementation(() => {
        child.emit('exit', 1, null);
        return { status: 0 };
      });
      try {
        const handle = await started(child);
        await handle.stop();
        expect(spawnSyncMock).toHaveBeenCalledTimes(1);
        expect(spawnSyncMock).toHaveBeenCalledWith('taskkill', ['/pid', '4242', '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        expect(child.kill).not.toHaveBeenCalled();
        expect(kill, 'Windows has no process groups to signal').not.toHaveBeenCalled();
      } finally {
        kill.mockRestore();
      }
    });

    it('falls back to killing the child itself when taskkill fails', async () => {
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      spawnSyncMock.mockReturnValue({ status: 128 });
      const handle = await started(child);
      await handle.stop();
      expect(spawnSyncMock).toHaveBeenCalledWith('taskkill', ['/pid', '4242', '/T', '/F'], expect.anything());
      expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    });

    it('does not install its own signal handlers while starting', () => {
      const child = Object.assign(new FakeChild(), { pid: 4242 });
      spawnMock.mockReturnValue(child);
      const before = process.listenerCount('SIGINT');
      void runDashboard('/some/dir').catch(() => {});
      expect(process.listenerCount('SIGINT')).toBe(before);
      child.emit('exit', 1, null);
    });
  });

  it('leaves the signals to the CLI once the dev server is up', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    const before = signals.map((s) => process.listenerCount(s));
    const promise = runDashboard('/some/dir');
    listening(child);
    await promise;
    expect(signals.map((s) => process.listenerCount(s))).toEqual(before);
    stdout.mockRestore();
  });

  it('sees a URL split across stdout chunks', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const promise = runDashboard('/some/dir');
    child.stdout.emit('data', Buffer.from('  ➜  Local:   http:'));
    child.stdout.emit('data', Buffer.from('//localhost:3030/\n'));
    await expect(promise).resolves.toMatchObject({ process: child });
    stdout.mockRestore();
  });

  it("waits for Vite's Local: line, not just any URL, and reads it through colour codes", async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    let resolved = false;
    const promise = runDashboard('/some/dir').then((handle) => ((resolved = true), handle));
    child.stdout.emit('data', Buffer.from('Docs: https://docs.example.com\n'));
    await Promise.resolve();
    expect(resolved, 'a banner URL is not the dev server listening').toBe(false);
    child.stdout.emit('data', Buffer.from('  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m3030\x1b[22m/\x1b[39m\n'));
    await expect(promise).resolves.toMatchObject({ process: child });
    stdout.mockRestore();
  });

  it('counts a dev server that never prints the Local: line as up after 30s, with a warning', async () => {
    vi.useFakeTimers();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const child = new FakeChild();
      spawnMock.mockReturnValue(child);
      const promise = runDashboard('/some/dir');
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(promise).resolves.toMatchObject({ process: child });
      expect(stderr.mock.calls.join('')).toContain('printed no Local: URL within 30s');
    } finally {
      stderr.mockRestore();
      vi.useRealTimers();
    }
  });

  it('rejects when the dev server exits before it is up', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const promise = runDashboard('/some/dir');
    child.emit('spawn');
    child.emit('exit', 127, null);
    await expect(promise).rejects.toThrow('The dashboard dev server exited with code 127 before it started.');
  });

  it('reports a dev server that exits after it is up through crashed', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const promise = runDashboard('/some/dir');
    listening(child);
    const handle = await promise;
    child.emit('exit', null, 'SIGKILL');
    await expect(handle.crashed).resolves.toBe('signal SIGKILL');
    stdout.mockRestore();
  });

  it('hands the installed apps to the dev server in MDK_DASHBOARD_APPS', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const apps = [
      { name: 'sentinel', id: 'io.tether.sentinel', version: '0.1.0', displayName: 'Sentinel', apiBase: '/apps/sentinel', dir: '/a' },
    ];

    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const promise = runDashboard('/some/dir', apps);
    listening(child);
    await promise;
    stdout.mockRestore();

    const { env } = spawnMock.mock.calls.at(-1)![2] as { env: NodeJS.ProcessEnv };
    expect(JSON.parse(env.MDK_DASHBOARD_APPS!)).toEqual(apps);
  });

  it('resolves stop() immediately when the child already exited', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const promise = runDashboard('/some/dir');
    listening(child);
    const handle = await promise;
    stdout.mockRestore();

    Object.defineProperty(child, 'exitCode', { value: 0 });
    await handle.stop();
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('rejects with a clear message when npm is missing (ENOENT)', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const promise = runDashboard('/some/dir');
    const err = Object.assign(new Error('spawn npm ENOENT'), { code: 'ENOENT' });
    child.emit('error', err);
    await expect(promise).rejects.toThrow(/npm was not found on PATH/);
  });

  it('rejects with the underlying message for any other spawn error', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const promise = runDashboard('/some/dir');
    child.emit('error', new Error('kaboom'));
    await expect(promise).rejects.toThrow(/Failed to start the dashboard dev server: kaboom/);
  });
});

describe('createDashboard (monorepo template)', () => {
  it('rejects an unsafe name and a target outside <parentDir>/apps before touching disk', async () => {
    const parentDir = makeTmpDir();
    for (const name of ["x'; alert(1); '", '../../etc', 'A']) {
      expect((await createDashboard({ name, parentDir })).message).toMatch(/Invalid dashboard name/);
    }
    for (const subdir of ['apps', '..', join('apps', '..', '..', 'victim')]) {
      const result = await createDashboard({ name: 'ok', parentDir, subdir, force: true });
      expect(result.message).toMatch(/Refusing to scaffold outside/);
    }
    expect(existsSync(parentDir)).toBe(true);
    expect(installDepsMock).not.toHaveBeenCalled();
  });

  it('refuses to overwrite an existing target without force', async () => {
    const parentDir = makeTmpDir();
    mkdirSync(join(parentDir, 'apps', 'dashboard'), { recursive: true });
    const result = await createDashboard({ name: 'x-dashboard', parentDir });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/already exists/);
    expect(installDepsMock).not.toHaveBeenCalled();
  });

  it('scaffolds from the local monorepo template, installs, and configures the gateway URL', async () => {
    const parentDir = makeTmpDir();
    writeFileSync(
      join(parentDir, 'mdk.yaml'),
      'spec:\n  gateway:\n    port: 4001\n',
      'utf8',
    );
    const result = await createDashboard({ name: 'demo-dashboard', parentDir });

    expect(result.ok).toBe(true);
    expect(result.source).toBe('monorepo');
    expect(existsSync(result.appPath!)).toBe(true);
    expect(installDepsMock).toHaveBeenCalledWith(result.appPath, true, [], true);

    const pkg = JSON.parse(readFileSync(join(result.appPath!, 'package.json'), 'utf8'));
    expect(pkg.name).toBe('demo-dashboard');
    // The MDK packages link to this checkout relative to the dashboard, so its package.json can be committed.
    const devkit: string = pkg.dependencies['@tetherto/mdk-react-devkit'];
    expect(devkit).toMatch(/^file:\.\.?\//);
    expect(resolve(result.appPath!, devkit.slice('file:'.length))).toBe(
      resolve(import.meta.dirname, '..', '..', '..', '..', 'ui', 'packages', 'react-devkit'),
    );

    const env = readFileSync(join(result.appPath!, '.env'), 'utf8');
    expect(env).toContain('VITE_GATEWAY_URL=http://localhost:4001');
    expect(env).toContain('VITE_OAUTH_BASE_URL=http://localhost:4001');
    expect(env).toContain('VITE_AUTH_MODE=password');
    expect(env).toContain('VITE_AUTH_BYPASS=false');

    // Excluded scaffold artifacts never make it into the copy.
    expect(existsSync(join(result.appPath!, 'node_modules'))).toBe(false);

    // Docs links out of the template point at GitHub; none dangle from the new location.
    const usage = readFileSync(join(result.appPath!, 'USAGE.md'), 'utf8');
    expect(usage).toContain('](https://github.com/tetherto/mdk/blob/');
    expect(usage).not.toMatch(/\]\(\.\.\//);
    expect(readFileSync(join(result.appPath!, 'README.md'), 'utf8')).not.toMatch(/\]\(\.\.\//);
  });

  it('accepts an explicit gatewayUrl and an explicit subdir', async () => {
    const parentDir = makeTmpDir();
    const result = await createDashboard({
      name: 'demo-dashboard',
      parentDir,
      subdir: join('apps', 'custom'),
      gatewayUrl: 'http://localhost:9999',
    });
    expect(result.appPath).toBe(join(parentDir, 'apps', 'custom'));
    const env = readFileSync(join(result.appPath!, '.env'), 'utf8');
    expect(env).toContain('http://localhost:9999');
  });

  it('surfaces an install warning without failing the scaffold', async () => {
    installDepsMock.mockReturnValueOnce({ ok: false, message: 'npm exploded' });
    const parentDir = makeTmpDir();
    const result = await createDashboard({ name: 'demo-dashboard', parentDir });
    expect(result.ok).toBe(true);
    expect(result.installWarning).toBe('npm exploded');
  });

  it('retries a failed npm install with --legacy-peer-deps', async () => {
    // npm 11.0 to 11.5 crash on the template's nested optional peers ("reading 'edgesOut'").
    installDepsMock.mockReturnValueOnce({ ok: false, message: 'npm install exited with code 1.', exitCode: 1 });
    const parentDir = makeTmpDir();
    const result = await createDashboard({ name: 'demo-dashboard', parentDir });

    expect(installDepsMock).toHaveBeenNthCalledWith(1, result.appPath, true, [], true);
    expect(installDepsMock).toHaveBeenNthCalledWith(2, result.appPath, true, ['--legacy-peer-deps']);
    expect(result.ok).toBe(true);
    expect(result.installRetried).toBe(true);
    expect(result.installWarning).toBeUndefined();
  });

  it('warns with an npm upgrade hint when the retry fails too', async () => {
    installDepsMock
      .mockReturnValueOnce({ ok: false, message: 'npm install exited with code 1.', exitCode: 1 })
      .mockReturnValueOnce({ ok: false, message: 'npm install exited with code 1.', exitCode: 1 });
    const result = await createDashboard({ name: 'demo-dashboard', parentDir: makeTmpDir() });

    expect(installDepsMock).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(true);
    expect(result.installRetried).toBe(true);
    expect(result.installWarning).toMatch(/exited with code 1\. .*npm 11\.6 or newer/);
  });

  it('does not retry when npm never started', async () => {
    installDepsMock.mockReturnValueOnce({ ok: false, message: 'npm was not found on PATH' });
    const result = await createDashboard({ name: 'demo-dashboard', parentDir: makeTmpDir() });

    expect(installDepsMock).toHaveBeenCalledTimes(1);
    expect(result.installRetried).toBeUndefined();
    expect(result.installWarning).toBe('npm was not found on PATH');
  });

  it('does not retry a skipped install', async () => {
    const result = await createDashboard({ name: 'demo-dashboard', parentDir: makeTmpDir(), install: false });
    expect(installDepsMock).toHaveBeenCalledTimes(1);
    expect(installDepsMock).toHaveBeenCalledWith(result.appPath, false, [], true);
    expect(result.installRetried).toBeUndefined();
  });

  it('overwrites an existing target with force', async () => {
    const parentDir = makeTmpDir();
    mkdirSync(join(parentDir, 'apps', 'dashboard'), { recursive: true });
    writeFileSync(join(parentDir, 'apps', 'dashboard', 'marker.txt'), 'stale', 'utf8');
    const result = await createDashboard({ name: 'demo-dashboard', parentDir, force: true });
    expect(result.ok).toBe(true);
    expect(existsSync(join(result.appPath!, 'marker.txt'))).toBe(false);
  });
});
