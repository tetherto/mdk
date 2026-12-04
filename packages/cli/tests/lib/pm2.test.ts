import { appendFileSync, chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';
import {
  PM2_KILL_TIMEOUT_MS,
  findPm2,
  formatUptime,
  LogScanner,
  logOffset,
  markPm2Run,
  parseJlist,
  pm2Owners,
  pm2LogFile,
  pm2ProcessName,
  pm2Version,
  projectHash,
  readLogSince,
  tail,
  writeEcosystem,
} from '../../src/lib/pm2.js';
import { useStackFile } from '../../src/lib/spec.js';

const PATH = process.env.PATH;

afterEach(() => {
  cleanupTmpDirs();
  useStackFile(undefined);
  process.env.PATH = PATH;
});

describe('pm2ProcessName', () => {
  it('names the stack mdk-<stack>-<hash>, and a component after it', () => {
    const dir = makeTmpDir();
    const hash = projectHash(dir);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
    expect(pm2ProcessName(dir, 'My Site')).toBe(`mdk-my-site-${hash}`);
    expect(pm2ProcessName(dir, 'site', 'worker', 'rig')).toBe(`mdk-site-${hash}-worker-rig`);
    expect(pm2ProcessName(dir, 'site', 'kernel')).toBe(`mdk-site-${hash}-kernel`);
  });

  it('keeps worker names that differ only in . _ - apart, as their run locks are', () => {
    const dir = makeTmpDir();
    const names = ['rig_1', 'rig.1', 'rig-1'].map((w) => pm2ProcessName(dir, 'site', 'worker', w));
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toBe(`mdk-site-${projectHash(dir)}-worker-rig_1`);
  });

  it('refuses a name a Worker could not have', () => {
    expect(() => pm2ProcessName(makeTmpDir(), 'site', 'worker', '../x')).toThrow('Invalid worker name "../x".');
  });

  it('gives two projects with the same stack name different names', () => {
    expect(pm2ProcessName(makeTmpDir(), 'site')).not.toBe(pm2ProcessName(makeTmpDir(), 'site'));
  });

  it('gives a --file stack its own name in the same project', () => {
    const dir = makeTmpDir();
    const main = pm2ProcessName(dir, 'site');
    useStackFile(join(dir, 'mdk.mock.yaml'));
    expect(pm2ProcessName(dir, 'site')).not.toBe(main);
    // --file pointing at mdk.yaml itself is the main stack.
    useStackFile(join(dir, 'mdk.yaml'));
    expect(pm2ProcessName(dir, 'site')).toBe(main);
  });
});

describe('parseJlist', () => {
  it('reads the JSON line past any notice PM2 prints first', () => {
    const now = Date.now();
    const stdout = [
      '>>>> In-memory PM2 is out-of-date, do:',
      '>>>> $ pm2 update',
      JSON.stringify([
        { name: 'a', pid: 10, pm2_env: { status: 'online', pm_uptime: now - 65_000, restart_time: 2, pm_out_log_path: '/l/a.log' } },
        { name: 'b', pid: 0, pm2_env: { status: 'stopped', restart_time: 0 } },
        { pid: 3 },
      ]),
    ].join('\n');
    const [a, b, ...rest] = parseJlist(stdout);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ name: 'a', pid: 10, status: 'online', restarts: 2, logFile: '/l/a.log' });
    expect(a!.uptimeMs).toBeGreaterThanOrEqual(65_000);
    expect(b).toEqual({ name: 'b', pid: null, status: 'stopped', uptimeMs: null, restarts: 0, logFile: null });
  });

  it('reads an empty list as none, and throws on output without a list rather than reading it as none', () => {
    expect(parseJlist('[]\n')).toEqual([]);
    expect(() => parseJlist('')).toThrow('pm2 jlist printed no process list.');
    expect(() => parseJlist('[not json')).toThrow('pm2 jlist printed no process list.');
  });
});

describe('findPm2 and pm2Version', () => {
  it('finds pm2 on the PATH and reads its version from the package beside the bin', () => {
    const prefix = makeTmpDir();
    const pkg = join(prefix, 'lib', 'node_modules', 'pm2');
    mkdirSync(join(pkg, 'bin'), { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'pm2', version: '9.9.9' }));
    writeFileSync(join(pkg, 'bin', 'pm2'), '#!/bin/sh\n');
    chmodSync(join(pkg, 'bin', 'pm2'), 0o755);
    mkdirSync(join(prefix, 'bin'));
    symlinkSync(join(pkg, 'bin', 'pm2'), join(prefix, 'bin', process.platform === 'win32' ? 'pm2.cmd' : 'pm2'));

    process.env.PATH = join(prefix, 'bin');
    const bin = findPm2();
    expect(bin).toBe(join(prefix, 'bin', process.platform === 'win32' ? 'pm2.cmd' : 'pm2'));
    expect(pm2Version(bin)).toBe('9.9.9');
  });

  it('reports none when pm2 is not on the PATH', () => {
    process.env.PATH = makeTmpDir();
    expect(findPm2()).toBeNull();
    expect(pm2Version(null)).toBeNull();
  });
});

describe('the run log', () => {
  it('reads only what was written since the offset, without color codes', () => {
    const file = join(makeTmpDir(), 'run.log');
    expect(logOffset(file)).toBe(0);
    expect(readLogSince(file, 0)).toBe('');
    writeFileSync(file, 'Stack running. (an earlier run)\n');
    const offset = logOffset(file);
    appendFileSync(file, 'Booting…\n\u001b[32mStack running.\u001b[39m\n');
    expect(readLogSince(file, offset)).toBe('Booting…\nStack running.\n');
  });

  it('starts over when the log was truncated since the offset', () => {
    const file = join(makeTmpDir(), 'run.log');
    writeFileSync(file, 'short\n');
    expect(readLogSince(file, 1_000)).toBe('short\n');
  });

  it('reads only the last bytes of a long log since the offset', () => {
    const file = join(makeTmpDir(), 'run.log');
    writeFileSync(file, '');
    appendFileSync(file, `${'x'.repeat(100)}\nStack running.\n`);
    expect(readLogSince(file, 0, 16)).toBe('\nStack running.\n');
    expect(readLogSince(file, 0)).toBe(`${'x'.repeat(100)}\nStack running.\n`);
  });

  it('scans every new byte, so a ready line followed by a burst larger than a read is still found', () => {
    const file = join(makeTmpDir(), 'run.log');
    writeFileSync(file, 'Stack running. (an earlier run)\n');
    const scanner = new LogScanner(file, logOffset(file), 16);
    expect(scanner.poll()).toBe(false);
    appendFileSync(file, `Booting…\n\u001b[32mStack running.\u001b[39m\n${'noise\n'.repeat(500)}`);
    expect(scanner.poll()).toBe(true);
    appendFileSync(file, 'more\n');
    expect(scanner.poll()).toBe(true);
    expect(scanner.log.endsWith('noise\nmore\n')).toBe(true);
  });

  it('finds a ready line split across reads and polls', () => {
    const file = join(makeTmpDir(), 'run.log');
    writeFileSync(file, '');
    const scanner = new LogScanner(file, 0, 4);
    appendFileSync(file, 'x\nStack run');
    expect(scanner.poll()).toBe(false);
    appendFileSync(file, 'ning.\n');
    expect(scanner.poll()).toBe(true);
  });

  it('starts the scan over when the log was truncated', () => {
    const file = join(makeTmpDir(), 'run.log');
    writeFileSync(file, 'x'.repeat(100));
    const scanner = new LogScanner(file, 100);
    writeFileSync(file, 'Kernel running.\n');
    expect(scanner.poll()).toBe(true);
  });

  it('tails the last lines', () => {
    expect(tail('1\n2\n3\n4\n', 2)).toBe('3\n4');
  });
});

describe('markPm2Run and pm2Owners', () => {
  const name = process.env.MDK_PM2_NAME;
  afterEach(() => {
    if (name === undefined) delete process.env.MDK_PM2_NAME;
    else process.env.MDK_PM2_NAME = name;
  });

  it('records a run under PM2 by pid, and nothing outside PM2', () => {
    const dir = makeTmpDir();
    delete process.env.MDK_PM2_NAME;
    markPm2Run(dir);
    expect(pm2Owners(dir).size).toBe(0);

    process.env.MDK_PM2_NAME = 'mdk-site-abc';
    markPm2Run(dir);
    expect(pm2Owners(dir)).toEqual(new Map([[process.pid, 'mdk-site-abc']]));
  });

  it('ignores the marker of a process that is gone', () => {
    const dir = makeTmpDir();
    mkdirSync(join(dir, '.mdk', 'run'), { recursive: true });
    writeFileSync(join(dir, '.mdk', 'run', '999999999.pm2'), 'mdk-site-abc');
    expect(pm2Owners(dir).size).toBe(0);
  });
});

describe('writeEcosystem', () => {
  it('writes .mdk/pm2/<name>.json with a stop timeout past the graceful shutdown, no tree kill, and the log', () => {
    const dir = makeTmpDir();
    const logFile = pm2LogFile(dir, 'mdk-site-abc');
    expect(logFile).toBe(join(dir, '.mdk', 'logs', 'mdk-site-abc.log'));
    const file = writeEcosystem(dir, { name: 'mdk-site-abc', script: '/cli/dist/index.js', args: ['run', '--dir', dir], cwd: dir, logFile });
    expect(file).toBe(join(dir, '.mdk', 'pm2', 'mdk-site-abc.json'));

    const [app] = (JSON.parse(readFileSync(file, 'utf8')) as { apps: Array<Record<string, unknown>> }).apps;
    expect(app).toMatchObject({
      name: 'mdk-site-abc',
      script: '/cli/dist/index.js',
      args: ['run', '--dir', dir],
      cwd: dir,
      interpreter: process.execPath,
      exec_mode: 'fork',
      kill_timeout: PM2_KILL_TIMEOUT_MS,
      treekill: false,
      shutdown_with_message: process.platform === 'win32',
      out_file: logFile,
      error_file: logFile,
      env: { NO_COLOR: '1', MDK_PM2_NAME: 'mdk-site-abc' },
    });
    expect(PM2_KILL_TIMEOUT_MS).toBeGreaterThan(10_000);
  });
});

describe('formatUptime', () => {
  it('shows the two largest units', () => {
    expect(formatUptime(0)).toBe('0s');
    expect(formatUptime(42_000)).toBe('42s');
    expect(formatUptime(302_000)).toBe('5m 2s');
    expect(formatUptime(3_600_000)).toBe('1h');
    expect(formatUptime(90_061_000)).toBe('1d 1h');
  });
});
