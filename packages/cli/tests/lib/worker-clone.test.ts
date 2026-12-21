import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

const installDepsMock = vi.hoisted(() => vi.fn(() => ({ ok: true })));
vi.mock('../../src/lib/npm.js', () => ({ installDeps: installDepsMock }));

// Runs once just before the next temporary clone folder is made, to stage a race.
const beforeMkdtemp = vi.hoisted(() => ({ hook: undefined as (() => void) | undefined }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    mkdtempSync: (...args: Parameters<typeof actual.mkdtempSync>) => {
      const hook = beforeMkdtemp.hook;
      beforeMkdtemp.hook = undefined;
      hook?.();
      return actual.mkdtempSync(...args);
    },
  };
});

const { ensureMdkClone, installCloneWorkers, mdkCloneDir, mdkSourceRoot, sameRepo, MDK_REPO_URL, WORKERS_SOURCE_DIR_ENV } =
  await import(
  '../../src/lib/worker-clone.js'
);
const { mdkReleaseRef } = await import('../../src/lib/mdk-repo.js');

const RELEASE = mdkReleaseRef();

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/** A stand-in for the MDK mirror: a repo with `main` and, optionally, this CLI's release tag. */
function fakeMirror({ tagged }: { tagged: boolean }): { dir: string; tagged?: string; main: string } {
  const dir = makeTmpDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'package.json'), '{}');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'release');
  let taggedSha: string | undefined;
  if (tagged) {
    git(dir, 'tag', '-a', RELEASE, '-m', RELEASE);
    taggedSha = git(dir, 'rev-parse', 'HEAD');
  }
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'after the release');
  return { dir, tagged: taggedSha, main: git(dir, 'rev-parse', 'HEAD') };
}

/** Sends every fetch of MDK_REPO_URL to `target` through a throwaway global git config. */
function redirectMirror(target: string): void {
  const config = join(makeTmpDir(), 'gitconfig');
  writeFileSync(
    config,
    `[url "file://${target}"]\n\tinsteadOf = ${MDK_REPO_URL}\n\tinsteadOf = git@github.com:tetherto/mdk.git\n` +
      '[protocol "file"]\n\tallow = always\n',
  );
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
}

/** A git repo at `dir` whose origin is `origin`, without touching the network. */
function fakeClone(dir: string, origin: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');

beforeEach(() => {
  vi.stubEnv(WORKERS_SOURCE_DIR_ENV, '');
  // Nothing in these tests may reach the real mirror.
  redirectMirror(join(makeTmpDir(), 'no-mirror'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupTmpDirs();
  vi.clearAllMocks();
});

describe('mdkCloneDir', () => {
  it('is one folder per ref under ~/.mdk/src, outside any project', () => {
    expect(mdkSourceRoot('/home/u')).toBe(join('/home/u', '.mdk', 'src'));
    expect(mdkCloneDir('v1.2.3', '/r')).toBe(join('/r', 'mdk-v1.2.3'));
    expect(mdkCloneDir('../x/y', '/r')).toBe(join('/r', 'mdk-.._x_y'));
  });
});

describe('sameRepo', () => {
  it('matches the MDK repo however its origin URL is spelled, SSH included', () => {
    for (const url of [
      `${MDK_REPO_URL.toUpperCase()}.git`,
      `${MDK_REPO_URL}/`,
      'git@github.com:tetherto/mdk.git',
      'ssh://git@github.com/tetherto/mdk.git',
    ]) {
      expect(sameRepo(url, MDK_REPO_URL), url).toBe(true);
    }
    expect(sameRepo('git@github.com:someone/mdk.git', MDK_REPO_URL)).toBe(false);
  });
});

describe('ensureMdkClone', () => {
  /** Folders under `root` other than the clones themselves: leftover temporary clones. */
  const leftovers = (root: string) => readdirSync(root).filter((name) => name.startsWith('.mdk-clone-'));

  it("clones this CLI's release tag into a folder of its own, not the default branch", () => {
    const mirror = fakeMirror({ tagged: true });
    redirectMirror(mirror.dir);
    const root = makeTmpDir();

    const result = ensureMdkClone(RELEASE, root);

    const dir = mdkCloneDir(RELEASE, root);
    expect(result).toMatchObject({ ok: true, dir, reused: false, ref: RELEASE });
    expect(result.ok && result.warning).toBeFalsy();
    expect(head(dir)).toBe(mirror.tagged);
    expect(leftovers(root)).toEqual([]);
  });

  it('falls back to main, in a folder named after its commit, and says so, while the tag is not on the mirror', () => {
    const mirror = fakeMirror({ tagged: false });
    redirectMirror(mirror.dir);
    const root = makeTmpDir();

    const result = ensureMdkClone(RELEASE, root);

    expect(result).toMatchObject({ ok: true, reused: false, ref: 'main', dir: mdkCloneDir(`main-${mirror.main.slice(0, 12)}`, root) });
    expect(result.ok && result.warning).toContain(`${RELEASE} could not be fetched`);
    expect(result.ok && head(result.dir)).toBe(mirror.main);
    expect(existsSync(mdkCloneDir(RELEASE, root))).toBe(false);
    expect(leftovers(root)).toEqual([]);

    // Run again with main unchanged: the same folder is used, still with the warning.
    const again = ensureMdkClone(RELEASE, root);
    expect(again).toMatchObject({ ok: true, reused: true, ref: 'main', dir: result.ok && result.dir });
    expect(again.ok && again.warning).toContain(`${RELEASE} could not be fetched`);
    expect(leftovers(root)).toEqual([]);
  });

  it('reuses the main clone it fell back to, unchanged, when the network is gone', () => {
    const mirror = fakeMirror({ tagged: false });
    redirectMirror(mirror.dir);
    const root = makeTmpDir();
    const first = ensureMdkClone(RELEASE, root);
    expect(first.ok).toBe(true);
    const dir = first.ok ? first.dir : '';
    const before = readdirSync(dir).sort();

    redirectMirror(join(makeTmpDir(), 'offline'));
    const offline = ensureMdkClone(RELEASE, root);

    expect(offline).toMatchObject({ ok: true, dir, reused: true, ref: 'main' });
    expect(offline.ok && offline.warning).toContain('cached earlier');
    expect(head(dir)).toBe(mirror.main);
    expect(readdirSync(dir).sort()).toEqual(before);
    expect(leftovers(root)).toEqual([]);
  });

  it('ignores a fallback record that does not name a fallback clone', () => {
    const root = makeTmpDir();
    fakeClone(join(root, 'mdk'), MDK_REPO_URL);
    writeFileSync(join(root, `${basename(mdkCloneDir(RELEASE, root))}.fallback`), '../mdk\n');

    expect(ensureMdkClone(RELEASE, root)).toMatchObject({ ok: false });
  });

  it('uses a clone of the ref already there as it is, without the network', () => {
    const root = makeTmpDir();
    const dir = fakeClone(mdkCloneDir(RELEASE, root), `${MDK_REPO_URL.toUpperCase()}.git`);
    const before = head(dir);

    const result = ensureMdkClone(RELEASE, root);

    expect(result).toMatchObject({ ok: true, dir, reused: true, ref: RELEASE });
    expect(result.ok && result.warning).toBeFalsy();
    expect(head(dir)).toBe(before);
  });

  it('leaves the clones of other releases, which earlier projects link to, untouched', () => {
    const mirror = fakeMirror({ tagged: true });
    redirectMirror(mirror.dir);
    const root = makeTmpDir();
    const older = fakeClone(mdkCloneDir('v0.0.1', root), MDK_REPO_URL);
    writeFileSync(join(older, 'only-in-older'), '');
    const legacy = fakeClone(join(root, 'mdk'), MDK_REPO_URL);
    const before = [head(older), head(legacy)];

    expect(ensureMdkClone(RELEASE, root)).toMatchObject({ ok: true, dir: mdkCloneDir(RELEASE, root) });

    expect([head(older), head(legacy)]).toEqual(before);
    expect(existsSync(join(older, 'only-in-older'))).toBe(true);
  });

  it('accepts a clone whose origin is the SSH spelling of the MDK repo', () => {
    const root = makeTmpDir();
    fakeClone(mdkCloneDir(RELEASE, root), 'git@github.com:tetherto/mdk.git');

    expect(ensureMdkClone(RELEASE, root)).toMatchObject({ ok: true, reused: true });
  });

  it('refuses, and leaves alone, a directory there that is a clone of another repo', () => {
    const root = makeTmpDir();
    const dir = fakeClone(mdkCloneDir(RELEASE, root), 'https://github.com/someone/else');

    const result = ensureMdkClone(RELEASE, root);

    expect(result).toMatchObject({ ok: false, dir });
    expect(!result.ok && result.message).toContain('is not a clone of');
    expect(readdirSync(dir)).toContain('.git');
  });

  it('refuses a directory there that is not a git repo at all', () => {
    const root = makeTmpDir();
    mkdirSync(mdkCloneDir(RELEASE, root), { recursive: true });

    expect(ensureMdkClone(RELEASE, root)).toMatchObject({ ok: false });
  });

  it('fails without leaving a temporary folder behind when nothing can be cloned', () => {
    const root = makeTmpDir();

    const result = ensureMdkClone(RELEASE, root);

    expect(result).toMatchObject({ ok: false, dir: mdkCloneDir(RELEASE, root) });
    expect(readdirSync(root)).toEqual([]);
  });

  it('uses the clone another process finished first, and removes only its own temporary one', () => {
    const mirror = fakeMirror({ tagged: true });
    redirectMirror(mirror.dir);
    const root = makeTmpDir();
    const dir = mdkCloneDir(RELEASE, root);
    // The other process wins the race while this one is cloning: its folder appears
    // after the existence check, so this process's rename into it fails.
    beforeMkdtemp.hook = () => {
      fakeClone(dir, MDK_REPO_URL);
      writeFileSync(join(dir, 'in-use'), '');
    };

    const result = ensureMdkClone(RELEASE, root);

    expect(result).toMatchObject({ ok: true, dir, reused: true });
    expect(existsSync(join(dir, 'in-use'))).toBe(true);
    expect(leftovers(root)).toEqual([]);
  });

  it(`uses ${WORKERS_SOURCE_DIR_ENV} as it is, without git`, () => {
    const local = makeTmpDir();
    writeFileSync(join(local, 'package.json'), '{}');
    vi.stubEnv(WORKERS_SOURCE_DIR_ENV, local);

    expect(ensureMdkClone(RELEASE, makeTmpDir())).toMatchObject({ ok: true, dir: local, fromEnv: true });
  });
});

describe('installCloneWorkers', () => {
  it('installs only the given workspaces at the clone root, once each, without scripts', () => {
    installCloneWorkers('/clone', ['backend/workers/a', 'backend/workers/b', 'backend/workers/a']);

    expect(installDepsMock).toHaveBeenCalledWith('/clone', true, [
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '-w',
      'backend/workers/a',
      '-w',
      'backend/workers/b',
    ]);
  });
});

describe('parseCloneDir', () => {
  it('reads back the ref, and the commit of a clone of main, that mdkCloneDir encoded', async () => {
    const { mdkCloneDir, parseCloneDir } = await import('../../src/lib/worker-clone.js');
    expect(parseCloneDir(mdkCloneDir('v1.0.0', '/r'))).toEqual({ ref: 'v1.0.0' });
    expect(parseCloneDir(mdkCloneDir('main-c9aefd5d0481', '/r'))).toEqual({ ref: 'main', commit: 'c9aefd5d0481' });
    expect(parseCloneDir('/r/mdk-main-c9aefd5')).toEqual({ ref: 'main-c9aefd5' });
    expect(parseCloneDir('/r/custom')).toBeNull();
    // A name mdkCloneDir cannot write: it comes from a project's package.json, so never read a ref out of it.
    expect(parseCloneDir('/r/mdk-$(id)')).toBeNull();
    expect(parseCloneDir('/r/mdk-v1;rm -rf ~')).toBeNull();
  });
});

describe('cloneCommand and cloneInstallCommand', () => {
  it('clones a release tag shallowly, and a clone of main at its commit', async () => {
    const { cloneCommand } = await import('../../src/lib/worker-clone.js');
    expect(cloneCommand({ cloneDir: '/r/mdk-v1.0.0', ref: 'v1.0.0' })).toBe(
      'git clone --depth 1 --branch v1.0.0 https://github.com/tetherto/mdk /r/mdk-v1.0.0',
    );
    expect(cloneCommand({ cloneDir: '/r/m', ref: 'main', commit: 'abc1234' })).toBe(
      'git clone https://github.com/tetherto/mdk /r/m && git -C /r/m checkout abc1234',
    );
    // No ref (a local tree) or main without a commit: a plain clone.
    expect(cloneCommand({ cloneDir: '/r/m', commit: 'abc1234' })).toBe('git clone --depth 1 https://github.com/tetherto/mdk /r/m');
    expect(cloneCommand({ cloneDir: '/r/m', ref: 'main' })).toBe('git clone --depth 1 https://github.com/tetherto/mdk /r/m');
    // A ref from elsewhere is quoted too, as one argument.
    expect(cloneCommand({ cloneDir: '/r/m', ref: '$(id)' })).toBe(
      process.platform === 'win32'
        ? 'git clone --depth 1 --branch "$(id)" https://github.com/tetherto/mdk /r/m'
        : "git clone --depth 1 --branch '$(id)' https://github.com/tetherto/mdk /r/m",
    );
  });

  it('installs at the clone root with one -w per Worker, quoting paths', async () => {
    const { cloneInstallCommand } = await import('../../src/lib/worker-clone.js');
    expect(cloneInstallCommand('/Users/Jane Doe/.mdk/src/mdk-v1.0.0', ['backend/workers/miners/avalon', 'backend/workers/miners/avalon'])).toBe(
      process.platform === 'win32'
        ? '(cd "/Users/Jane Doe/.mdk/src/mdk-v1.0.0" && npm install --ignore-scripts -w backend/workers/miners/avalon)'
        : "(cd '/Users/Jane Doe/.mdk/src/mdk-v1.0.0' && npm install --ignore-scripts -w backend/workers/miners/avalon)",
    );
  });
});

describe('shellArg', () => {
  it('leaves a path a shell reads as one argument bare', async () => {
    const { shellArg } = await import('../../src/lib/worker-clone.js');
    expect(shellArg('/home/jane/.mdk/src/mdk-v1.0.0', 'linux')).toBe('/home/jane/.mdk/src/mdk-v1.0.0');
    expect(shellArg('~/.mdk/src/mdk-v1.0.0', 'linux')).toBe('~/.mdk/src/mdk-v1.0.0');
    expect(shellArg('C:\\Users\\jane\\.mdk\\src\\mdk-v1.0.0', 'win32')).toBe('C:\\Users\\jane\\.mdk\\src\\mdk-v1.0.0');
  });

  it('quotes a path with spaces or shell characters, for the platform', async () => {
    const { shellArg } = await import('../../src/lib/worker-clone.js');
    expect(shellArg('/Users/Jane Doe/.mdk/src/mdk-v1.0.0', 'darwin')).toBe("'/Users/Jane Doe/.mdk/src/mdk-v1.0.0'");
    expect(shellArg("/home/o'brien/$HOME", 'linux')).toBe("'/home/o'\\''brien/$HOME'");
    expect(shellArg('/home/a\\b', 'linux')).toBe("'/home/a\\b'");
    // ~/ stays outside the quotes, so the shell still expands it.
    expect(shellArg('~/My Stacks/.mdk', 'darwin')).toBe("~/'My Stacks/.mdk'");
    expect(shellArg('C:\\Users\\Jane Doe\\.mdk', 'win32')).toBe('"C:\\Users\\Jane Doe\\.mdk"');
    expect(shellArg('C:\\Users\\100%\\.mdk', 'win32')).toBe('"C:\\Users\\100%\\.mdk"');
  });
});
