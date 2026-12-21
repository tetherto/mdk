import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

// Start-time lookups spawn `ps` or PowerShell; the fake answers for them, so the
// Windows path runs here and the number of spawns can be counted.
const spawnSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: spawnSyncMock,
}));

const { acquireEditLock, inspectRunLocks, lockFileContent, processStart, processStarts, runLockFile, runningComponents } = await import(
  '../../src/lib/run-lock.js'
);

const realPlatform = process.platform;
function onPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

const children: ChildProcess[] = [];
function idle(): number {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  children.push(child);
  return child.pid!;
}

function lock(dir: string, name: string, content: string): void {
  const file = runLockFile(dir, name.startsWith('worker-') ? { kind: 'worker', name: name.slice(7) } : { kind: 'kernel' });
  mkdirSync(join(dir, '.mdk', 'run'), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => spawnSyncMock.mockReset());
afterEach(() => {
  onPlatform(realPlatform);
  for (const child of children.splice(0)) child.kill();
  cleanupTmpDirs();
});

describe('start times on Windows', () => {
  const iso = (day: number): string => `2026-01-0${day}T00:00:00.0000000Z`;

  it('reads every lock\'s start time with one PowerShell call, in the format a lock records', () => {
    onPlatform('win32');
    const [live, reused, unreadable] = [idle(), idle(), idle()];
    // Get-Process exits non-zero when one pid is unreadable, and still prints the others.
    spawnSyncMock.mockReturnValue({ status: 1, stdout: `${live} ${iso(1)}\r\n${reused} ${iso(2)}\r\n` });
    const dir = makeTmpDir();
    lock(dir, 'kernel', `${live}\nstart win:${iso(1)}\n`);
    lock(dir, 'worker-a', `${reused}\nstart win:${iso(3)}\n`);
    lock(dir, 'worker-b', `${unreadable}\nstart win:${iso(1)}\n`);
    lock(dir, 'worker-c', String(live)); // an older mdk's lock: no start time, and no command line to read on Windows

    const states = Object.fromEntries(inspectRunLocks(dir).map((e) => [e.name, e.state]));
    expect(states).toEqual({ kernel: 'live', 'worker-a': 'reused', 'worker-b': 'unverified', 'worker-c': 'unverified' });
    expect(spawnSyncMock).toHaveBeenCalledTimes(1);
    const [command, args] = spawnSyncMock.mock.calls[0]!;
    expect(command).toBe('powershell.exe');
    const script = (args as string[]).at(-1)!;
    expect(script).toContain(`Get-Process -Id ${live},${reused},${unreadable} -ErrorAction SilentlyContinue`);
    expect(script).toContain(".StartTime.ToUniversalTime().ToString('o')");

    spawnSyncMock.mockClear();
    expect([...runningComponents(dir).keys()].sort()).toEqual([live, unreadable].sort());
    expect(spawnSyncMock, 'one spawn per command, not per lock').toHaveBeenCalledTimes(1);
  });

  it('gives a single lookup the same token as a batch', () => {
    onPlatform('win32');
    const pid = idle();
    spawnSyncMock.mockReturnValue({ status: 0, stdout: `${pid} ${iso(1)}\r\n` });
    expect(processStart(pid)).toBe(`win:${iso(1)}`);
    expect(processStarts([pid]).get(pid)).toBe(`win:${iso(1)}`);
  });

  it('spawns nothing when no lock records a start time', () => {
    onPlatform('win32');
    const dir = makeTmpDir();
    lock(dir, 'kernel', String(idle()));
    expect(inspectRunLocks(dir)[0]!.state).toBe('unverified');
    expect(spawnSyncMock).not.toHaveBeenCalled();
  });

  it('treats a failed or timed-out PowerShell as unreadable, not as a reused pid', () => {
    onPlatform('win32');
    const pid = idle();
    spawnSyncMock.mockReturnValue({ status: null, stdout: '', error: new Error('ETIMEDOUT') });
    const dir = makeTmpDir();
    lock(dir, 'kernel', `${pid}\nstart win:${iso(1)}\n`);
    expect(inspectRunLocks(dir)[0]!.state).toBe('unverified');
  });
});

describe('start times from ps', () => {
  it('reads every lock\'s start time with one ps call, normalised as a single lookup is', () => {
    onPlatform('darwin');
    const [a, b] = [idle(), idle()];
    spawnSyncMock.mockReturnValue({ status: 0, stdout: `  ${a} Thu Jan  1 00:00:00 1970    \n${b} Fri Jan  2 00:00:00 1970\n` });
    const dir = makeTmpDir();
    lock(dir, 'kernel', `${a}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    lock(dir, 'worker-a', `${b}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    const states = Object.fromEntries(inspectRunLocks(dir).map((e) => [e.name, e.state]));
    expect(states).toEqual({ kernel: 'live', 'worker-a': 'reused' });
    expect(spawnSyncMock).toHaveBeenCalledTimes(1);
    expect(spawnSyncMock.mock.calls[0]!.slice(0, 2)).toEqual(['ps', ['-o', 'pid=,lstart=', '-p', `${a},${b}`]]);
  });
});

describe('waiting for the edit lock', () => {
  const THU = 'Thu Jan  1 00:00:00 1970';
  const FRI = 'Fri Jan  2 00:00:00 1970';

  function editLock(dir: string, content: string): string {
    const file = join(dir, '.mdk', 'run', 'edit.pid');
    mkdirSync(join(dir, '.mdk', 'run'), { recursive: true });
    writeFileSync(file, content);
    return file;
  }

  /** `ps` answering every pid it is asked about with `start()`, as macOS's would. */
  function psAnswers(start: () => string): void {
    spawnSyncMock.mockImplementation((command: string, args: string[]) => {
      if (command !== 'ps' || args[0] !== '-o') return { status: 1, stdout: '' };
      const pids = args.at(-1)!.split(',');
      return { status: 0, stdout: pids.map((pid) => `${pid} ${start()}`).join('\n') };
    });
  }

  /** Runs `code` in a separate node process after `ms`, while this thread blocks in the wait. */
  function later(ms: number, code: string): void {
    const child = spawn(process.execPath, ['-e', `setTimeout(() => { ${code} }, ${ms})`], { stdio: 'ignore' });
    children.push(child);
  }

  const startLookups = (): number => spawnSyncMock.mock.calls.filter(([command]) => command === 'ps').length;

  beforeEach(() => {
    onPlatform('darwin');
    lockFileContent(process.pid); // this process's own start time is read once per process: not part of any count
  });

  it('verifies a live holder once, and again only to give up, not on every poll', () => {
    const holder = idle();
    psAnswers(() => THU);
    const dir = makeTmpDir();
    const file = editLock(dir, `${holder}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    spawnSyncMock.mockClear();
    expect(() => acquireEditLock(dir, { timeoutMs: 1_500, recheckMs: 60_000 })).toThrow(/Another mdk command is editing mdk\.yaml \(pid \d+\)/);
    // About 15 polls: one start lookup when the wait began, one fresh one before giving up.
    expect(spawnSyncMock).toHaveBeenCalledTimes(2);
    expect(readFileSync(file, 'utf8')).toContain(String(holder));
  }, 30_000);

  it('verifies a live holder again at most once per recheck interval', () => {
    const holder = idle();
    psAnswers(() => THU);
    const dir = makeTmpDir();
    editLock(dir, `${holder}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    spawnSyncMock.mockClear();
    expect(() => acquireEditLock(dir, { timeoutMs: 1_500, recheckMs: 500 })).toThrow(/Another mdk command/);
    expect(spawnSyncMock.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(spawnSyncMock.mock.calls.length).toBeLessThanOrEqual(5);
  }, 30_000);

  it('caches the ps and lsof checks of a pid-only lock an older CLI wrote', () => {
    const holder = idle();
    spawnSyncMock.mockImplementation((command: string) =>
      command === 'lsof' ? { status: 0, stdout: `p${holder}\nfcwd\nn/elsewhere\n` } : { status: 0, stdout: 'node -e idle' },
    );
    const dir = makeTmpDir();
    editLock(dir, String(holder));
    spawnSyncMock.mockClear();
    // Not shown to be this project's mdk: unverified, which still holds the lock.
    expect(() => acquireEditLock(dir, { timeoutMs: 1_500, recheckMs: 60_000 })).toThrow(/Another mdk command/);
    const lsof = spawnSyncMock.mock.calls.filter(([command]) => command === 'lsof').length;
    expect(lsof, 'at most one lsof per verification').toBeLessThanOrEqual(2);
    expect(spawnSyncMock.mock.calls.length, 'two verifications of ps + lsof, not one per poll').toBeLessThanOrEqual(4);
  }, 30_000);

  it('notices a released lock at the next poll, without verifying anyone again', () => {
    const holder = idle();
    psAnswers(() => THU);
    const dir = makeTmpDir();
    const file = editLock(dir, `${holder}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    later(300, `require('fs').unlinkSync(${JSON.stringify(file)})`);
    spawnSyncMock.mockClear();
    const started = Date.now();
    const lock = acquireEditLock(dir, { timeoutMs: 20_000, recheckMs: 60_000 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(readFileSync(file, 'utf8').split('\n')[0]).toBe(String(process.pid));
    expect(startLookups()).toBe(1);
    lock.release();
    expect(existsSync(file)).toBe(false);
  }, 30_000);

  it('verifies again at once when the lock content changes, and takes over a reused pid', () => {
    const holder = idle();
    psAnswers(() => THU);
    const dir = makeTmpDir();
    const file = editLock(dir, `${holder}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    // The same pid, now recorded with a start time its live process does not have.
    later(300, `require('fs').writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(`${holder}\nstart ps:Fri Jan 2 00:00:00 1970\n`)})`);
    spawnSyncMock.mockClear();
    const started = Date.now();
    const lock = acquireEditLock(dir, { timeoutMs: 20_000, recheckMs: 60_000 });
    expect(Date.now() - started, 'did not wait for the recheck interval').toBeLessThan(5_000);
    expect(readFileSync(file, 'utf8').split('\n')[0]).toBe(String(process.pid));
    lock.release();
  }, 30_000);

  it('does not keep treating a pid reused under an unchanged lock as the holder past the recheck interval', () => {
    const holder = idle();
    // The holder's pid is given to a later process: same lock content, a different start time.
    const reusedAt = Date.now() + 300;
    psAnswers(() => (Date.now() < reusedAt ? THU : FRI));
    const dir = makeTmpDir();
    const file = editLock(dir, `${holder}\nstart ps:Thu Jan 1 00:00:00 1970\n`);
    spawnSyncMock.mockClear();
    const started = Date.now();
    const lock = acquireEditLock(dir, { timeoutMs: 20_000, recheckMs: 500 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(readFileSync(file, 'utf8').split('\n')[0]).toBe(String(process.pid));
    expect(startLookups(), 'a lookup per recheck, then the takeover\'s own').toBeLessThanOrEqual(4);
    lock.release();
  }, 30_000);
});
