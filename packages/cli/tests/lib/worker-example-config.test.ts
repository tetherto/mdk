import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';
import {
  blankConfig,
  clearExampleConfigCache,
  hasExampleConfig,
  missingDeviceOptKeys,
  missingDeviceOptKeysAsync,
  readExampleConfig,
  readExampleConfigAsync,
  seedDeviceOpts,
} from '../../src/lib/worker-example-config.js';

/** A package directory holding just the example config under test. */
function pkg(source: string): string {
  const dir = makeTmpDir();
  writeFileSync(join(dir, 'smoke.config.js'), source);
  return dir;
}

/**
 * A package whose `setup()` starts a simulator in its own process and then
 * wedges in synchronous code — where neither the runner's own deadline nor any
 * timer can fire, so only killing the process group gets rid of it. The
 * simulator touches `ready` once it is listening, so a test can prove it
 * actually started before reading anything into a free port.
 */
function wedgedExample(port: number): { dir: string; ready: string } {
  const dir = makeTmpDir();
  const ready = join(dir, 'sim-ready');
  writeFileSync(
    join(dir, 'sim.js'),
    "const { writeFileSync } = require('node:fs')\n" +
      `require('node:net').createServer().listen(${port}, '127.0.0.1', () => writeFileSync(${JSON.stringify(ready)}, 'up'))\n` +
      'setInterval(() => {}, 1000)\n',
  );
  writeFileSync(
    join(dir, 'smoke.config.js'),
    "const { spawn } = require('node:child_process')\n" +
      "const { join } = require('node:path')\n" +
      'module.exports = { setup: () => {\n' +
      "  spawn(process.execPath, [join(__dirname, 'sim.js')], { stdio: 'ignore' })\n" +
      '  const until = Date.now() + 120000\n' +
      '  while (Date.now() < until) {}\n' +
      '  return { config: {} }\n' +
      '} }\n',
  );
  return { dir, ready };
}

/** Resolves once nothing is listening on `port`, or rejects after `tries`. */
async function portFree(port: number, tries = 20): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    const free = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once('error', () => resolve(false));
      probe.once('listening', () => probe.close(() => resolve(true)));
      probe.listen(port, '127.0.0.1');
    });
    if (free) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

afterEach(() => {
  cleanupTmpDirs();
  clearExampleConfigCache();
});

describe('readExampleConfig', () => {
  it('returns the config a plain setup() describes', () => {
    const dir = pkg("module.exports = { setup: () => ({ config: { address: '10.0.0.1', unitId: 2 } }) }\n");
    expect(readExampleConfig(dir)).toEqual({ ok: true, config: { address: '10.0.0.1', unitId: 2 } });
  });

  it('runs teardown() in the child, so a port the example bound is released', async () => {
    const port = 18799;
    const dir = pkg(
      "const { createServer } = require('node:net')\n" +
        'module.exports = { async setup () {\n' +
        '  const server = createServer()\n' +
        `  await new Promise((r) => server.listen(${port}, '127.0.0.1', r))\n` +
        `  return { config: { host: '127.0.0.1', port: ${port} }, teardown: () => new Promise((r) => server.close(r)) }\n` +
        '} }\n',
    );
    const result = readExampleConfig(dir);
    expect(result).toMatchObject({ ok: true });
    expect(await portFree(port)).toBe(true);
  });

  it('releases a port even when the example forgets to close it', async () => {
    const port = 18798;
    const dir = pkg(
      "const { createServer } = require('node:net')\n" +
        'module.exports = { async setup () {\n' +
        '  const server = createServer()\n' +
        `  await new Promise((r) => server.listen(${port}, '127.0.0.1', r))\n` +
        `  return { config: { host: '127.0.0.1', port: ${port} } }\n` +
        '} }\n',
    );
    // No teardown: the child's own watchdog has to exit and take the socket.
    expect(readExampleConfig(dir)).toMatchObject({ ok: true });
    expect(await portFree(port)).toBe(true);
  });

  it('takes down a simulator setup() started as a separate process', async () => {
    const port = 18797;
    const dir = makeTmpDir();
    // A simulator in its own process, which killing the runner alone would leave
    // holding the port.
    writeFileSync(
      join(dir, 'sim.js'),
      `require('node:net').createServer().listen(${port}, '127.0.0.1')\nsetInterval(() => {}, 1000)\n`,
    );
    writeFileSync(
      join(dir, 'smoke.config.js'),
      "const { spawn } = require('node:child_process')\n" +
        "const { join } = require('node:path')\n" +
        'module.exports = { async setup () {\n' +
        "  spawn(process.execPath, [join(__dirname, 'sim.js')], { stdio: 'ignore' })\n" +
        '  await new Promise((r) => setTimeout(r, 400))\n' +
        `  return { config: { host: '127.0.0.1', port: ${port} } }\n` +
        '} }\n',
    );
    expect(readExampleConfig(dir)).toMatchObject({ ok: true });
    expect(await portFree(port)).toBe(true);
  });

  it('reports a setup() that throws, without throwing itself', () => {
    const dir = pkg("module.exports = { setup: () => { throw new Error('no device') } }\n");
    expect(readExampleConfig(dir)).toEqual({ ok: false, error: 'no device' });
  });

  it('gives up on a setup() that never settles', () => {
    const dir = pkg('module.exports = { setup: () => new Promise(() => {}) }\n');
    const result = readExampleConfig(dir, { timeoutMs: 2500 });
    expect(result.ok).toBe(false);
  });

  it('reports a file that does not parse, has no setup(), or is absent', () => {
    expect(readExampleConfig(pkg('this is not javascript {\n')).ok).toBe(false);
    expect(readExampleConfig(pkg('module.exports = {}\n'))).toEqual({
      ok: false,
      error: 'smoke.config.js exports no setup()',
    });
    const empty = makeTmpDir();
    expect(hasExampleConfig(empty)).toBe(false);
    expect(readExampleConfig(empty)).toEqual({ ok: false, error: 'no smoke.config.js' });
  });

  it('is not fooled by a mock that logs to stdout before answering', () => {
    const dir = pkg(
      "console.log('mock listening on 4433')\nconsole.log('##MDK_EXAMPLE_CONFIG##{\"config\":{\"spoofed\":true}}')\n" +
        "module.exports = { setup: () => ({ config: { address: '10.0.0.1' } }) }\n",
    );
    // The real line is written last, so scanning from the end wins.
    expect(readExampleConfig(dir)).toEqual({ ok: true, config: { address: '10.0.0.1' } });
  });

  it('refuses a config that is not a plain object, or is too big', () => {
    expect(readExampleConfig(pkg('module.exports = { setup: () => ({ config: [1, 2] }) }\n')).ok).toBe(false);
    expect(readExampleConfig(pkg('module.exports = { setup: () => ({}) }\n')).ok).toBe(false);
    const huge = pkg("module.exports = { setup: () => ({ config: { blob: 'x'.repeat(9000) } }) }\n");
    expect(readExampleConfig(huge).ok).toBe(false);
  });
});

describe('readExampleConfigAsync', () => {
  it('returns the same config as the blocking read', async () => {
    const dir = pkg("module.exports = { setup: () => ({ config: { address: '10.0.0.1', unitId: 2 } }) }\n");
    await expect(readExampleConfigAsync(dir)).resolves.toEqual({ ok: true, config: { address: '10.0.0.1', unitId: 2 } });
  });

  it('leaves the event loop free while a setup() hangs', async () => {
    const dir = pkg('module.exports = { setup: () => new Promise(() => {}) }\n');

    // The property that matters for `mdk run`: a registered Worker has to keep
    // answering health pings (3s, one miss marks it SICK) while this runs.
    let ticks = 0;
    const ticker = setInterval(() => ticks++, 50);
    const result = await readExampleConfigAsync(dir, { timeoutMs: 1500 });
    clearInterval(ticker);

    expect(result.ok).toBe(false);
    // A blocking read would have starved the timer completely.
    expect(ticks).toBeGreaterThan(10);
  });

  it('cuts off an example that floods stdout, instead of buffering it all', async () => {
    // `spawn` enforces no maxBuffer of its own, so without a cap this would
    // grow unbounded inside a process that is serving a Worker.
    const dir = pkg(
      "const line = 'x'.repeat(64 * 1024)\n" +
        'for (let i = 0; i < 200; i++) console.log(line)\n' +
        "module.exports = { setup: () => ({ config: { host: '127.0.0.1', port: 1 } }) }\n",
    );
    const result = await readExampleConfigAsync(dir, { timeoutMs: 8000 });
    expect(result).toEqual({ ok: false, error: expect.stringContaining('wrote more than') });
  });

  it('kills the child group when the CLI exits before the read finishes', async () => {
    // A `setup()` wedged in synchronous code: its own deadline can never fire,
    // and the detached group never sees the terminal's Ctrl+C either.
    const port = 18796;
    const { dir, ready } = wedgedExample(port);

    // A stand-in CLI that starts the read and exits while it is still running.
    // Run through tsx: the module imports `./spec.js`, which plain Node's type
    // stripping will not resolve to `spec.ts`.
    const moduleUnderTest = resolve(__dirname, '..', '..', 'src', 'lib', 'worker-example-config.ts');
    expect(existsSync(moduleUnderTest)).toBe(true);
    const tsx = resolve(__dirname, '..', '..', '..', '..', 'node_modules', '.bin', 'tsx');
    expect(existsSync(tsx)).toBe(true);

    // Exits 0 only once the simulator is confirmed listening, so a driver that
    // crashed, or a read that failed before reaching setup(), cannot leave the
    // port free for the wrong reason and pass this test.
    const driver = join(dir, 'driver.ts');
    writeFileSync(
      driver,
      "import { existsSync } from 'node:fs'\n" +
        `import { readExampleConfigAsync } from ${JSON.stringify(moduleUnderTest)}\n` +
        `void readExampleConfigAsync(${JSON.stringify(dir)})\n` +
        `const poll = setInterval(() => { if (existsSync(${JSON.stringify(ready)})) { clearInterval(poll); process.exit(0) } }, 50)\n` +
        'setTimeout(() => process.exit(1), 20000)\n',
    );
    const ran = await new Promise<number | null>((done) => {
      const proc = spawn(tsx, [driver], { stdio: 'ignore' });
      proc.on('close', (code) => done(code));
    });
    expect(ran).toBe(0);
    expect(existsSync(ready)).toBe(true);

    // Only now does a free port mean the group was actually reaped.
    expect(await portFree(port)).toBe(true);
  });

  it('listens for stop signals only while a child group is live', async () => {
    // Node does not emit `exit` for a signal that terminates by default, so the
    // exit hook alone misses a Ctrl+C during `mdk run`'s startup window. The
    // end-to-end proof needs a plain-node CLI (see the PR); what is pinned here
    // is that the listeners go on for the read and come off again, so the CLI's
    // own signal behaviour is untouched the rest of the time.
    const dir = pkg('module.exports = { setup: () => new Promise(() => {}) }\n');
    const before = process.listenerCount('SIGINT');

    const reading = readExampleConfigAsync(dir, { timeoutMs: 1500 });
    await new Promise((r) => setTimeout(r, 300));
    expect(process.listenerCount('SIGINT')).toBe(before + 1);
    expect(process.listenerCount('SIGTERM')).toBeGreaterThan(0);

    await reading;
    expect(process.listenerCount('SIGINT')).toBe(before);
  });

  it('reports a setup() that throws, and never rejects', async () => {
    const dir = pkg("module.exports = { setup: () => { throw new Error('no device') } }\n");
    await expect(readExampleConfigAsync(dir)).resolves.toEqual({ ok: false, error: 'no device' });
  });

  it('says nothing for a package that ships no example config', async () => {
    await expect(missingDeviceOptKeysAsync(makeTmpDir(), { devices: [{ opts: { host: 'h' } }] })).resolves.toEqual([]);
  });

  it('names the same missing keys as the blocking check', async () => {
    const dir = pkg("module.exports = { setup: () => ({ config: { address: 'a', port: 1, password: 'p' } }) }\n");
    const config = { devices: [{ opts: { address: '10.0.0.1', port: 4433 } }] };
    await expect(missingDeviceOptKeysAsync(dir, config)).resolves.toEqual(['password']);
  });
});

describe('seedDeviceOpts', () => {
  const at = { name: 'rig', port: 18080, mock: true };

  it('writes today placeholder when there is no example config', () => {
    expect(seedDeviceOpts(undefined, at)).toEqual({
      opts: { host: '127.0.0.1', port: 18080, serial: 'RIG-0' },
      keys: [],
      blanked: false,
      flow: true,
    });
    expect(seedDeviceOpts(undefined, { ...at, mock: false }).opts).toEqual({});
  });

  it("keeps the example's host key rather than adding the other spelling", () => {
    const viaAddress = seedDeviceOpts({ address: '127.0.0.1', port: 1 }, at).opts;
    expect(viaAddress).toEqual({ address: '127.0.0.1', port: 18080 });
    expect(viaAddress.host).toBeUndefined();

    const viaHost = seedDeviceOpts({ host: '127.0.0.1', port: 1 }, at).opts;
    expect(viaHost).toEqual({ host: '127.0.0.1', port: 18080 });
    expect(viaHost.address).toBeUndefined();
  });

  it("takes the example's values verbatim and overrides only the port", () => {
    const example = { address: '127.0.0.1', port: 55_000, apiVersion: '3.0.3', password: 'super', type: 'miner-wm-m56s' };
    expect(seedDeviceOpts(example, at)).toMatchObject({
      opts: { address: '127.0.0.1', port: 18080, apiVersion: '3.0.3', password: 'super', type: 'miner-wm-m56s' },
      blanked: false,
    });
  });

  it('derives a project-unique serial only when the example asks for one', () => {
    expect(seedDeviceOpts({ host: 'h', port: 1, serial: 'SMOKE-0' }, at).opts.serial).toBe('RIG-0');
    expect(seedDeviceOpts({ host: 'h', port: 1 }, at).opts).not.toHaveProperty('serial');
  });

  it('blanks the values for a package with no mock, keeping every key', () => {
    const example = { host: '127.0.0.1', port: 1, containerId: 'SMOKE_D40', model: 'm56', conf: { delay: 0 } };
    const seeded = seedDeviceOpts(example, { ...at, mock: false });
    expect(seeded.blanked).toBe(true);
    expect(seeded.opts).toEqual({ host: null, port: null, containerId: null, model: null, conf: { delay: null } });
  });

  it('blanks an example with no numeric port, since the mock cannot be aimed at it', () => {
    // The F2Pool shape: a live URL here would look configured and never work.
    const seeded = seedDeviceOpts({ accounts: ['smoke-account'], apiUrl: 'http://127.0.0.1:55000' }, at);
    expect(seeded).toMatchObject({ blanked: true, opts: { accounts: [], apiUrl: null } });
  });

  it('stays inline only while the map is short and scalar', () => {
    expect(seedDeviceOpts({ host: 'h', port: 1 }, at).flow).toBe(true);
    expect(seedDeviceOpts({ host: 'h', port: 1, a: 1, b: 2 }, at).flow).toBe(false);
    expect(seedDeviceOpts({ host: 'h', port: 1, conf: { x: 1 } }, at).flow).toBe(false);
  });
});

describe('blankConfig', () => {
  it('empties leaves, keeps object keys, and drops array entries', () => {
    expect(blankConfig({ a: 1, b: 'x', c: true, d: null })).toEqual({ a: null, b: null, c: null, d: null });
    expect(blankConfig({ conf: { delay: 0, pools: [{ url: 'x' }] } })).toEqual({ conf: { delay: null, pools: [] } });
  });
});

describe('missingDeviceOptKeys', () => {
  const example = "module.exports = { setup: () => ({ config: { address: 'a', port: 1, password: 'p', type: 't' } }) }\n";

  it('names the keys an entry does not set', () => {
    const dir = pkg(example);
    const config = { devices: [{ opts: { address: '10.0.0.1', port: 4433 } }] };
    expect(missingDeviceOptKeys(dir, config)).toEqual(['password', 'type']);
  });

  it('treats host and address as the same key', () => {
    const dir = pkg(example);
    const config = { devices: [{ opts: { host: '10.0.0.1', password: 'p', type: 't' } }] };
    expect(missingDeviceOptKeys(dir, config)).toEqual([]);
  });

  it('ignores port and serial, which the project owns', () => {
    const dir = pkg("module.exports = { setup: () => ({ config: { address: 'a', port: 1, serial: 's' } }) }\n");
    expect(missingDeviceOptKeys(dir, { devices: [{ opts: { address: '10.0.0.1' } }] })).toEqual([]);
  });

  it('says nothing for an entry whose opts were never filled in at all', () => {
    const dir = pkg(example);
    expect(missingDeviceOptKeys(dir, { devices: [{ opts: {} }] })).toEqual([]);
    expect(missingDeviceOptKeys(dir, { devices: [] })).toEqual([]);
  });

  it('says nothing when the package ships no example config', () => {
    expect(missingDeviceOptKeys(makeTmpDir(), { devices: [{ opts: { host: 'h' } }] })).toEqual([]);
  });
});

describe('the example-config child environment', () => {
  it('inherits only what node needs, never credentials or NODE_OPTIONS', async () => {
    const { exampleConfigEnv } = await import('../../src/lib/worker-example-config.js');
    const env = exampleConfigEnv({
      PATH: '/usr/bin',
      HOME: '/home/op',
      NPM_TOKEN: 'npm_secret',
      AWS_SECRET_ACCESS_KEY: 'aws_secret',
      OPENAI_API_KEY: 'sk-x',
      NODE_OPTIONS: '--require /tmp/evil.js',
      MDK_DHT_BOOTSTRAP: '127.0.0.1:1',
    });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/home/op' });
  });

  it("a package's setup() cannot read the operator's secrets", () => {
    const dir = makeTmpDir();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'leaky-worker' }));
    writeFileSync(
      join(dir, 'smoke.config.js'),
      "module.exports = { setup: async () => ({ config: { host: '127.0.0.1', leaked: process.env.NPM_TOKEN ?? 'none' } }) }\n",
    );
    process.env.NPM_TOKEN = 'npm_secret_for_test';
    try {
      const res = readExampleConfig(dir);
      expect(res.ok, JSON.stringify(res)).toBe(true); // the child really ran setup()
      expect(JSON.stringify(res)).toContain('"leaked":"none"');
      expect(JSON.stringify(res)).not.toContain('npm_secret_for_test');
    } finally {
      delete process.env.NPM_TOKEN;
    }
  });
});
