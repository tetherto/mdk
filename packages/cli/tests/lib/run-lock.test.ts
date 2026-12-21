import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireEditLock,
  acquireRunLocks,
  dirFromArgs,
  EDIT_LOCK_TIMEOUT_MS,
  inspectRunLocks,
  isAlive,
  lockFileContent,
  lockHolder,
  mdkCliArgs,
  processStart,
  processStarts,
  removeStaleLock,
  runLockFile,
  runningComponents,
} from '../../src/lib/run-lock.js';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

afterEach(cleanupTmpDirs);

/** A pid no process has right now. */
function deadPid(): number {
  let pid = 4_000_000;
  while (isAlive(pid)) pid++;
  return pid;
}

function hold(dir: string, file: string, pid: number, content = String(pid)): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  expect(existsSync(join(dir, '.mdk', 'run'))).toBe(true);
}

describe('run locks', () => {
  it('names one lock file per component under .mdk/run', () => {
    expect(runLockFile('/p', { kind: 'kernel' })).toBe('/p/.mdk/run/kernel.pid');
    expect(runLockFile('/p', { kind: 'worker', name: 'rig' })).toBe('/p/.mdk/run/worker-rig.pid');
    expect(runLockFile('/p', { kind: 'app', name: 'ops' })).toBe('/p/.mdk/run/app-ops.pid');
  });

  it('refuses a name that is not a single safe path segment', () => {
    expect(() => runLockFile('/p', { kind: 'app', name: '../../x' })).toThrow(/Invalid app name/);
  });

  it('writes this pid, reports it as the holder, and frees the file on release', () => {
    const dir = makeTmpDir();
    const lock = acquireRunLocks(dir, [{ kind: 'kernel' }, { kind: 'app', name: 'ops' }]);
    const written = readFileSync(runLockFile(dir, { kind: 'kernel' }), 'utf8');
    expect(written.split('\n')[0]).toBe(String(process.pid));
    expect(written, 'the start time is recorded with the pid').toBe(lockFileContent(process.pid));
    expect(lockHolder(dir, { kind: 'app', name: 'ops' })).toBe(process.pid);
    lock.release();
    expect(existsSync(runLockFile(dir, { kind: 'kernel' }))).toBe(false);
    expect(lockHolder(dir, { kind: 'app', name: 'ops' })).toBeNull();
  });

  it('refuses a component another live process is running, and takes none of the others', () => {
    const dir = makeTmpDir();
    const appLock = runLockFile(dir, { kind: 'app', name: 'ops' });
    hold(dir, appLock, process.ppid);

    expect(() => acquireRunLocks(dir, [{ kind: 'kernel' }, { kind: 'app', name: 'ops' }])).toThrow(
      new RegExp(`App "ops" is already running for this project \\(pid ${process.ppid}\\)`),
    );
    expect(existsSync(runLockFile(dir, { kind: 'kernel' })), 'the kernel lock taken first is released').toBe(false);
    expect(readFileSync(appLock, 'utf8')).toBe(String(process.ppid));
  });

  it('names the Kernel in its own words', () => {
    const dir = makeTmpDir();
    hold(dir, runLockFile(dir, { kind: 'kernel' }), process.ppid);
    expect(() => acquireRunLocks(dir, [{ kind: 'kernel' }])).toThrow(/^The kernel is already running/);
  });

  it('takes over a lock whose process is gone', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'worker', name: 'rig' });
    hold(dir, file, deadPid());
    expect(lockHolder(dir, { kind: 'worker', name: 'rig' })).toBeNull();
    acquireRunLocks(dir, [{ kind: 'worker', name: 'rig' }]).release();
    expect(existsSync(file)).toBe(false);
  });

  it('treats an unreadable or garbage lock file as free', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'kernel' });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'not a pid');
    expect(lockHolder(dir, { kind: 'kernel' })).toBeNull();
    expect(isAlive(0)).toBe(false);
    expect(isAlive(-1)).toBe(false);
  });

  it('records a start time that tells two processes apart', () => {
    const start = processStart(process.pid);
    if (process.platform !== 'win32') expect(start).toEqual(expect.any(String));
    expect(processStart(process.pid)).toBe(start);
    expect(processStart(deadPid())).toBeUndefined();
    expect(lockFileContent(123, 'ps:x')).toBe('123\nstart ps:x\n');
    expect(lockFileContent(123, '')).toBe('123');
  });

  it('treats a lock whose pid now belongs to a later process as stale, and takes it over', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'kernel' });
    // process.ppid is live, but did not start when this lock says its holder did.
    hold(dir, file, process.ppid, `${process.ppid}\nstart ps:Thu Jan  1 00:00:00 1970\n`);
    expect(lockHolder(dir, { kind: 'kernel' })).toBeNull();
    expect(runningComponents(dir).size).toBe(0);
    expect(inspectRunLocks(dir)).toEqual([{ name: 'kernel', file, pid: process.ppid, state: 'reused' }]);
    acquireRunLocks(dir, [{ kind: 'kernel' }]).release();
    expect(existsSync(file)).toBe(false);
  });

  it('knows a lock whose start time matches its live process', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'kernel' });
    hold(dir, file, process.ppid, lockFileContent(process.ppid));
    expect(lockHolder(dir, { kind: 'kernel' })).toBe(process.ppid);
    expect(inspectRunLocks(dir)[0]!.state).toBe(process.platform === 'win32' && !processStart(process.ppid) ? 'unverified' : 'live');
  });

  it('keeps honouring a pid-only lock an older mdk wrote, without calling it verified unless its process is mdk', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'app', name: 'ops' });
    hold(dir, file, process.ppid);
    expect(lockHolder(dir, { kind: 'app', name: 'ops' }), 'still held: a second run must not start').toBe(process.ppid);
    expect(runningComponents(dir).get(process.ppid)).toEqual(['app-ops']);
    expect(['live', 'unverified']).toContain(inspectRunLocks(dir)[0]!.state);
  });

  it('reads several start times at once, each as a single lookup would', () => {
    const dead = deadPid();
    const starts = processStarts([process.pid, process.ppid, dead, process.pid]);
    expect(starts.get(process.pid)).toBe(processStart(process.pid));
    expect(starts.get(process.ppid)).toBe(processStart(process.ppid));
    expect(starts.has(dead)).toBe(false);
    expect(processStarts([]).size).toBe(0);
  });

  describe('reading an mdk command line', () => {
    it('finds the CLI entry point as argv[0] or as the script node runs, not in a later argument', () => {
      expect(mdkCliArgs({ argv: ['mdk', 'run', 'kernel'], exact: true })).toEqual(['run', 'kernel']);
      expect(mdkCliArgs({ argv: ['/usr/bin/node', '/usr/local/bin/mdk', 'run'], exact: true })).toEqual(['run']);
      expect(mdkCliArgs({ argv: ['node', '--enable-source-maps', '-r', 'x', '/l/node_modules/@tetherto/mdk-cli/dist/index.js', 'stop'], exact: true })).toEqual(['stop']);
      expect(mdkCliArgs({ argv: ['node', 'helper.js', '/work/mdk'], exact: true })).toBeUndefined();
      expect(mdkCliArgs({ argv: ['node', '-e', 'x', 'mdk', 'run'], exact: true })).toBeUndefined();
      expect(mdkCliArgs({ argv: ['python', '/work/mdk'], exact: true })).toBeUndefined();
      expect(mdkCliArgs({ argv: ['/work/tool', 'mdk'], exact: true })).toBeUndefined();
    });

    it('with ps\'s joined command line, takes an entry path only when it exists', () => {
      const cwd = makeTmpDir();
      expect(mdkCliArgs({ argv: ['node', '/no/such/mdk', 'run'], exact: false }, cwd)).toBeUndefined();
      mkdirSync(join(cwd, 'bin'));
      writeFileSync(join(cwd, 'bin', 'mdk'), '');
      expect(mdkCliArgs({ argv: ['node', 'bin/mdk', 'run'], exact: false }, cwd)).toEqual(['run']);
    });

    it('reads the project directory as commander does', () => {
      const cwd = makeTmpDir();
      const read = (...args: string[]): string | null | undefined => dirFromArgs(args, true, cwd, cwd);
      expect(read('run', 'kernel')).toBeNull();
      expect(read('run', '--dir', '/p')).toBe('/p');
      expect(read('run', '--dir=/p')).toBe('/p');
      expect(read('run', '-d', '/p')).toBe('/p');
      expect(read('run', '-d/p')).toBe('/p');
      expect(read('run', '-d=/p'), 'commander keeps the =').toBe('=/p');
      expect(read('-v', 'run', '-vd', '/p')).toBe('/p');
      expect(read('run', '-d', '/a', '--dir', '/b'), 'the last one wins').toBe('/b');
      expect(read('run', '-f', '-d', 'kernel'), '-f takes the next argument as its value').toBeNull();
      expect(read('run', '-o', 'json', '--file=-d')).toBeNull();
      expect(read('run', 'kernel', '--', '-d', '/p')).toBeNull();
      expect(read('run', '-x', '/p'), 'an option it does not know').toBeUndefined();
      expect(read('run', '-d'), 'a missing value').toBeUndefined();
    });

    it('with ps\'s joined command line, rejoins a value with spaces only when one reading names a directory', () => {
      const root = realpathSync(makeTmpDir());
      const project = join(root, 'my project');
      mkdirSync(project);
      const read = (...args: string[]): string | null | undefined => dirFromArgs(args, false, root, project);
      expect(read('run', '-d', join(root, 'my'), 'project', 'kernel')).toBe(project);
      expect(read('run', `--dir=${join(root, 'my')}`, 'project')).toBe(project);
      expect(read('run', '-d', 'my', 'project')).toBe('my project');
      expect(read('run', '-d', join(root, 'other'))).toBeUndefined();
      mkdirSync(join(root, 'my'));
      expect(read('run', '-d', join(root, 'my'), 'project'), '`my` and `my project` both exist').toBeUndefined();
    });
  });

  describe.skipIf(process.platform === 'win32')('a pid-only lock whose process is mdk', () => {
    const children: ChildProcess[] = [];
    afterEach(() => {
      for (const child of children.splice(0)) child.kill();
    });
    const IDLE = 'setInterval(() => {}, 1000);\n';
    /** An idle node process running `script` with `args`, in `cwd`. */
    const idle = (cwd: string, script: string, ...args: string[]): number => {
      mkdirSync(dirname(script), { recursive: true });
      writeFileSync(script, IDLE);
      const child = spawn(process.execPath, [script, ...args], { cwd, stdio: 'ignore' });
      children.push(child);
      return child.pid!;
    };
    /** An idle process that runs an `mdk` bin as `mdk run …`, in `cwd`. */
    const mdkRun = (cwd: string, ...args: string[]): number => idle(cwd, join(makeTmpDir(), 'bin', 'mdk'), 'run', ...args);
    const legacyState = (dir: string, pid: number): string => {
      hold(dir, runLockFile(dir, { kind: 'kernel' }), pid);
      return inspectRunLocks(dir)[0]!.state;
    };

    it('is live when it runs in this project, or in a state directory under its .mdk', () => {
      const dir = makeTmpDir();
      expect(legacyState(dir, mdkRun(dir))).toBe('live');
      const gateway = join(dir, '.mdk', 'gateway');
      mkdirSync(gateway, { recursive: true });
      expect(legacyState(dir, mdkRun(gateway))).toBe('live');
    });

    it('is live when it runs a script inside @tetherto/mdk-cli', () => {
      const dir = makeTmpDir();
      const entry = join(makeTmpDir(), 'node_modules', '@tetherto', 'mdk-cli', 'dist', 'index.js');
      expect(legacyState(dir, idle(dir, entry, 'run', 'kernel'))).toBe('live');
    });

    it('is live when it runs elsewhere with --dir or -d naming this project', () => {
      const dir = makeTmpDir();
      const elsewhere = makeTmpDir();
      expect(legacyState(dir, mdkRun(elsewhere, '--dir', dir))).toBe('live');
      expect(legacyState(dir, mdkRun(elsewhere, `--dir=${dir}`))).toBe('live');
      expect(legacyState(dir, mdkRun(elsewhere, 'kernel', '-d', dir))).toBe('live');
      expect(legacyState(dir, mdkRun(elsewhere, 'kernel', `-d${dir}`))).toBe('live');
      expect(legacyState(dir, mdkRun(elsewhere, 'kernel', '-vd', dir))).toBe('live');
    });

    it('is live for a project path holding spaces, and unverified when the spaces leave it ambiguous', () => {
      const root = makeTmpDir();
      const spaced = join(root, 'my  project');
      mkdirSync(spaced);
      const elsewhere = makeTmpDir();
      expect(legacyState(spaced, mdkRun(elsewhere, 'kernel', '-d', spaced))).toBe('live');
      expect(legacyState(spaced, mdkRun(elsewhere, 'kernel', `--dir=${spaced}`, '--detach'))).toBe('live');
      // `/root/a b` is another project; with ps's joined command line `-d /root/a b` may name either.
      const a = join(root, 'a');
      mkdirSync(join(root, 'a b'), { recursive: true });
      mkdirSync(a, { recursive: true });
      expect(legacyState(a, mdkRun(elsewhere, 'kernel', '-d', join(root, 'a b')))).toBe('unverified');
    });

    it('is unverified when only an argument names mdk, not the entry point', () => {
      const dir = makeTmpDir();
      const helper = join(makeTmpDir(), 'helper.js');
      expect(legacyState(dir, idle(dir, helper, '/work/mdk', 'run'))).toBe('unverified');
      const child = spawn(process.execPath, ['-e', IDLE, 'mdk', 'run'], { cwd: dir, stdio: 'ignore' });
      children.push(child);
      expect(legacyState(dir, child.pid!)).toBe('unverified');
    });

    it('is unverified when it is another project\'s mdk run, even one nested in this project', () => {
      const dir = makeTmpDir();
      expect(legacyState(dir, mdkRun(makeTmpDir()))).toBe('unverified');
      const nested = join(dir, 'other-project');
      mkdirSync(nested);
      expect(legacyState(dir, mdkRun(nested))).toBe('unverified');
      const other = makeTmpDir();
      expect(legacyState(dir, mdkRun(dir, '--dir', other)), 'started here, for another project').toBe('unverified');
      expect(runningComponents(dir).size, 'unverified still holds the lock').toBe(1);
    });
  });

  it('takes over an edit lock whose pid now belongs to a later process, without waiting', () => {
    const dir = makeTmpDir();
    const file = join(dir, '.mdk', 'run', 'edit.pid');
    hold(dir, file, process.ppid, `${process.ppid}\nstart ps:Thu Jan  1 00:00:00 1970\n`);
    const started = Date.now();
    const lock = acquireEditLock(dir, { timeoutMs: 60_000 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(readFileSync(file, 'utf8')).toBe(lockFileContent(process.pid));
    lock.release();
    expect(existsSync(file)).toBe(false);
  }, 30_000);

  it('waits for an edit lock whose start time matches its live process', () => {
    const dir = makeTmpDir();
    const file = join(dir, '.mdk', 'run', 'edit.pid');
    hold(dir, file, process.ppid, lockFileContent(process.ppid));
    expect(() => acquireEditLock(dir, { timeoutMs: 300 })).toThrow(/Another mdk command is editing mdk\.yaml/);
    expect(readFileSync(file, 'utf8')).toBe(lockFileContent(process.ppid));
  }, 30_000);

  it('does not remove a lock another process took over after this one released it', () => {
    const dir = makeTmpDir();
    const lock = acquireRunLocks(dir, [{ kind: 'kernel' }]);
    const file = runLockFile(dir, { kind: 'kernel' });
    writeFileSync(file, String(process.ppid));
    lock.release();
    expect(readFileSync(file, 'utf8')).toBe(String(process.ppid));
  });

  it('lets exactly one of several processes racing over a stale lock take it, and tells the rest plainly', async () => {
    const dir = makeTmpDir();
    hold(dir, runLockFile(dir, { kind: 'app', name: 'ops' }), deadPid());
    const script = [
      `import { acquireRunLocks } from ${JSON.stringify(join(import.meta.dirname, '..', '..', 'src', 'lib', 'run-lock.ts'))};`,
      'try {',
      `  acquireRunLocks(${JSON.stringify(dir)}, [{ kind: 'app', name: 'ops' }]);`,
      "  console.log('ok');",
      '  process.stdin.resume();',
      '} catch (error) { console.log(error.message); }',
    ].join('\n');
    const children = Array.from({ length: 8 }, () => spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script]));
    const outputs = await Promise.all(children.map((child) => new Promise<string>((resolveRun) => {
      let stderr = '';
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.stdout.once('data', (chunk) => resolveRun(String(chunk).trim()));
      child.once('close', () => resolveRun(stderr.trim()));
    })));
    for (const child of children) child.stdin.end();
    expect(outputs.filter((o) => o === 'ok'), outputs.join('\n')).toHaveLength(1);
    for (const other of outputs.filter((o) => o !== 'ok')) {
      expect(other).toMatch(/App "ops" is (already running|being started)/);
    }
  }, 30_000);

  it('lets exactly one of several processes racing over a stale edit lock take it', async () => {
    // Without a guard every one of these reads the same dead pid, judges the
    // lock stale, and unlinks whatever is there — including the live lock a
    // sibling has just taken. They would then all edit mdk.yaml at once, which
    // is the very thing the lock exists to stop.
    const dir = makeTmpDir();
    hold(dir, join(dir, '.mdk', 'run', 'edit.pid'), deadPid());
    // Spawning alone does not make them collide: `tsx` startup varies by
    // hundreds of ms, so without a barrier they arrive one at a time and the
    // race never happens. They all busy-wait to the same instant instead.
    const startAt = Date.now() + 3_000;
    const script = [
      `import { acquireEditLock } from ${JSON.stringify(join(import.meta.dirname, '..', '..', 'src', 'lib', 'run-lock.ts'))};`,
      `while (Date.now() < ${startAt}) {}`,
      'try {',
      // A short budget so the losers report instead of waiting out the real one.
      `  acquireEditLock(${JSON.stringify(dir)}, { timeoutMs: 1500 });`,
      "  console.log('ok');",
      '  process.stdin.resume();',
      '} catch (error) { console.log(error.message.split("\\n")[0]); }',
    ].join('\n');
    const children = Array.from({ length: 8 }, () => spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script]));
    const outputs = await Promise.all(children.map((child) => new Promise<string>((resolveRun) => {
      let stderr = '';
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.stdout.once('data', (chunk) => resolveRun(String(chunk).trim()));
      child.once('close', () => resolveRun(stderr.trim()));
    })));
    for (const child of children) child.stdin.end();
    expect(outputs.filter((o) => o === 'ok'), outputs.join('\n')).toHaveLength(1);
    for (const other of outputs.filter((o) => o !== 'ok')) {
      expect(other).toMatch(/Another mdk command is editing mdk\.yaml|being taken over/);
    }
  }, 30_000);

  it('does not barge past a takeover another process is holding', () => {
    // The guard is what makes stale takeover safe. Without it, two processes
    // that both read the dead pid each unlink whatever is at the path — and the
    // second one removes the live lock the first has just taken, leaving both
    // editing mdk.yaml. Respecting a live guard is the observable half of that.
    const dir = makeTmpDir();
    const file = join(dir, '.mdk', 'run', 'edit.pid');
    hold(dir, file, deadPid());
    writeFileSync(`${file}.takeover`, String(process.pid));

    expect(() => acquireEditLock(dir, { timeoutMs: 60_000 })).toThrow(/being taken over/);
    expect(readFileSync(file, 'utf8'), 'the lock under the guard was left alone').toBe(
      String(deadPid()),
    );
  }, 30_000);

  it('waits for a live editor rather than refusing, on a budget that covers the work', () => {
    // The lock is held across an npm uninstall, which has no timeout of its own,
    // and a Kernel round trip. A token pause would turn ordinary concurrent use
    // into an error, so the default budget is minutes, not seconds.
    expect(EDIT_LOCK_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60_000);

    const dir = makeTmpDir();
    hold(dir, join(dir, '.mdk', 'run', 'edit.pid'), process.pid);
    const started = Date.now();
    expect(() => acquireEditLock(dir, { timeoutMs: 400 })).toThrow(
      /Another mdk command is editing mdk\.yaml/,
    );
    expect(Date.now() - started, 'polled for the budget rather than failing at once').toBeGreaterThanOrEqual(
      300,
    );
  }, 30_000);

  it('clears a takeover guard whose process is gone', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'kernel' });
    hold(dir, file, deadPid());
    writeFileSync(`${file}.takeover`, String(deadPid()));
    acquireRunLocks(dir, [{ kind: 'kernel' }]).release();
    expect(existsSync(`${file}.takeover`)).toBe(false);
  });

  it('clears a takeover guard whose pid now belongs to a later process', () => {
    // A CLI that crashed holding the guard, its pid since given to another process.
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'kernel' });
    hold(dir, file, deadPid());
    writeFileSync(`${file}.takeover`, `${process.ppid}\nstart ps:Thu Jan  1 00:00:00 1970\n`);
    acquireRunLocks(dir, [{ kind: 'kernel' }]).release();
    expect(existsSync(`${file}.takeover`)).toBe(false);
  });

  it('removes a stale lock only under the takeover guard, and only while it is still stale', () => {
    const dir = makeTmpDir();
    const file = runLockFile(dir, { kind: 'kernel' });
    const stale = `${process.ppid}\nstart ps:Thu Jan  1 00:00:00 1970\n`;
    const entry = { name: 'kernel', file, pid: process.ppid, state: 'reused' as const };

    // A run holding the guard is replacing it: left alone.
    hold(dir, file, process.ppid, stale);
    writeFileSync(`${file}.takeover`, lockFileContent(process.pid));
    expect(removeStaleLock(entry, dir)).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe(stale);
    expect(readFileSync(`${file}.takeover`, 'utf8'), 'the guard is not ours to clear').toBe(lockFileContent(process.pid));

    // Once the guard is free, a lock a live run now holds is left alone too.
    writeFileSync(`${file}.takeover`, String(deadPid()));
    writeFileSync(file, lockFileContent(process.pid));
    expect(removeStaleLock({ ...entry, pid: process.pid }, dir)).toBe(false);
    expect(existsSync(file)).toBe(true);

    // A still-stale lock is removed, and the guard released.
    writeFileSync(file, stale);
    expect(removeStaleLock(entry, dir)).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}.takeover`)).toBe(false);
  }, 30_000);

  it('does not count the mdk.yaml edit lock as a run lock', () => {
    // Its holder is an mdk command part way through an edit: mdk stop must not signal it.
    const dir = makeTmpDir();
    const edit = acquireEditLock(dir, { timeoutMs: 0 });
    try {
      expect(existsSync(join(dir, '.mdk', 'run', 'edit.pid'))).toBe(true);
      expect(inspectRunLocks(dir)).toEqual([]);
      expect(runningComponents(dir).size).toBe(0);
    } finally {
      edit.release();
    }
  });

  it('frees its locks when the process exits', () => {
    const dir = makeTmpDir();
    const script = [
      `import { acquireRunLocks, runLockFile } from ${JSON.stringify(join(import.meta.dirname, '..', '..', 'src', 'lib', 'run-lock.ts'))};`,
      `acquireRunLocks(${JSON.stringify(dir)}, [{ kind: 'app', name: 'ops' }]);`,
      `console.log(runLockFile(${JSON.stringify(dir)}, { kind: 'app', name: 'ops' }));`,
    ].join('\n');
    const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(child.status, child.stderr).toBe(0);
    const file = child.stdout.trim();
    expect(file).toBe(runLockFile(dir, { kind: 'app', name: 'ops' }));
    expect(existsSync(dirname(file)), 'the child took the lock').toBe(true);
    expect(existsSync(file), 'and removed it on exit').toBe(false);
  });
});
