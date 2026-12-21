import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

const CLI = fileURLToPath(new URL('../../src/index.ts', import.meta.url));

// A setup() whose "mock" is a listening socket: until something closes it, it keeps node alive.
const LISTEN = `await new Promise((resolve) => require('node:net').createServer().listen(0, '127.0.0.1', resolve))`;

function worker(teardown: string): string {
  const dir = makeTmpDir();
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'smoke-rig', version: '0.1.0' }));
  writeFileSync(
    join(dir, 'mdk-contract.json'),
    JSON.stringify({
      metadata: { provider: 'test', deviceFamily: 'miner', brand: 'Smoke', modelsSupported: ['S1'], overview: 'Fixture.' },
      capabilities: {
        telemetry: [{ name: 'power', type: 'number', handler: 'src/power.js', description: 'W' }],
        commands: [],
        health: { supportedStates: ['OK'] },
        errors: {},
      },
    }),
  );
  writeFileSync(join(dir, 'src', 'power.js'), `'use strict'\nmodule.exports = () => 1200\n`);
  writeFileSync(join(dir, 'smoke.config.js'), `'use strict'\nexports.setup = async () => {\n  ${LISTEN}\n  return { ${teardown} }\n}\n`);
  return dir;
}

function app(): string {
  const dir = makeTmpDir();
  mkdirSync(join(dir, 'plugin', 'controllers'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo', version: '0.1.0' }));
  writeFileSync(join(dir, 'mdk-app.yaml'), 'id: io.tether.demo\nversion: 0.1.0\ndisplayName: Demo\npermissions: []\n');
  writeFileSync(join(dir, 'plugin', 'controllers', 'ping.js'), `'use strict'\nmodule.exports = async () => ({ ok: true })\n`);
  writeFileSync(
    join(dir, 'plugin', 'mdk-plugin.json'),
    JSON.stringify({ name: 'demo', version: '0.1.0', routes: [{ id: 'ping', handler: './controllers/ping.js', http: { method: 'GET', path: '/ping' } }] }),
  );
  writeFileSync(join(dir, 'smoke.config.js'), `'use strict'\nexports.setup = async () => {\n  ${LISTEN}\n  return {}\n}\n`);
  return dir;
}

/** Runs the real CLI in its own process; `code` is null when it had to be killed for not exiting. */
function validate(...args: string[]): Promise<{ code: number | null; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, ['--import', 'tsx', CLI, 'validate', ...args], { env: { ...process.env, NO_COLOR: '1' } });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const killer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.on('close', (code) => {
      clearTimeout(killer);
      resolvePromise({ code, output });
    });
  });
}

afterEach(cleanupTmpDirs);

describe('mdk validate --smoke exits with its verdict while the mock still runs', () => {
  it('fails a worker whose setup() returns no teardown, and exits 1', async () => {
    const { code, output } = await validate('worker', '--path', worker(''), '--smoke');
    expect(output).toContain('ERR_SMOKE_NO_TEARDOWN');
    expect(code).toBe(1);
  }, 30_000);

  it('exits 1 when teardown() never settles', async () => {
    const { code, output } = await validate('worker', '--path', worker('teardown: () => new Promise(() => {})'), '--smoke', '--timeout', '300');
    expect(output).toContain('ERR_SMOKE_TIMEOUT: teardown()');
    expect(code).toBe(1);
  }, 30_000);

  it('exits 0 for an app whose setup() leaves something running', async () => {
    const { code, output } = await validate('app', '--path', app(), '--smoke', '--json');
    expect(JSON.parse(output)).toMatchObject({ ok: true, errors: [] });
    expect(code).toBe(0);
  }, 30_000);
});
