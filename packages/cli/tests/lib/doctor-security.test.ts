import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerDoctor } from '../../src/commands/doctor.js';
import { checkSecurity } from '../../src/lib/doctor-security.js';
import { useStackFile } from '../../src/lib/spec.js';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

afterEach(() => {
  vi.restoreAllMocks();
  useStackFile(undefined);
  cleanupTmpDirs();
  process.exitCode = 0;
});

function project(files: Record<string, unknown>): string {
  const dir = makeTmpDir('mdk-doctor-security-');
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

/** `<code> <file>` of each finding. */
const found = (files: Record<string, unknown>): string[] => checkSecurity(project(files)).findings.map((f) => `${f.code} ${f.file}`);

const stack = (config = ''): string =>
  `apiVersion: mdk/v1\nkind: Stack\nmetadata: { name: s }\nspec:\n  gateway: { port: 3000${config} }\n  workers: []\n  apps: []\n`;
const contract = (name: string, riskLevel?: string): unknown => ({ capabilities: { commands: [{ name, riskLevel }] } });

describe('one-vote', () => {
  const host = (votes: string): string => `actions.allowlistActions(${votes})`;

  it('finds a high command at one vote, not at two, and not a normal command', () => {
    expect(found({ 'site.js': host("[['setupPools', 1]]") })).toEqual(['one-vote site.js']);
    expect(found({ 'site.js': host("[['setupPools', 2], ['setLED', 1]]") })).toEqual([]);
  });

  it("takes the contract's riskLevel over the command's name", () => {
    expect(found({ 'site.js': host("[['setLED', 1]]"), 'workers/rig/mdk-contract.json': contract('setLED', 'high') })).toEqual(['one-vote site.js']);
    expect(found({ 'site.js': host("[['reboot', 1]]"), 'workers/rig/mdk-contract.json': contract('reboot', 'normal') })).toEqual([]);
  });

  it('keeps the strictest risk when Workers share a command name', () => {
    expect(
      found({
        'site.js': host("[['reboot', 1]]"),
        'workers/a/mdk-contract.json': contract('reboot', 'normal'),
        'workers/b/mdk-contract.json': contract('reboot'),
      }),
    ).toEqual(['one-vote site.js']);
  });

  it("reads the call's own list, or the file when the list is built elsewhere", () => {
    expect(found({ 'site.js': `${host("[['setLED', 1]]")}\nconst delays = [['rebootDelay', 1]]` })).toEqual([]);
    expect(found({ 'site.js': `const writes = [['reboot', 1]]\n${host('writes')}\n${host('writes')}` })).toEqual(['one-vote site.js']);
    for (const list of ['[pair]', "[['setLED', 2]].concat([pair])", '[...pairs]']) {
      expect(found({ 'site.js': `const pair = ['reboot', 1]\n${host(list)}` })).toEqual(['one-vote site.js']);
    }
  });

  it("reads each Worker's config.writeActions in mdk.yaml", () => {
    const withWorker = (writeActions: string): Record<string, unknown> => ({
      'mdk.yaml': stack().replace(
        'workers: []',
        `workers: [{ name: rig, package: ./workers/rig, config: { writeActions: ${writeActions}, devices: [{ id: r-0 }] } }]`,
      ),
      'workers/rig/mdk-contract.json': contract('setLED'),
    });
    expect(found(withWorker('{ reboot: 1, setLED: 1 }'))).toEqual(['one-vote mdk.yaml']);
    expect(found(withWorker('{ reboot: 2, setLED: 1 }'))).toEqual([]);
    expect(checkSecurity(project(withWorker('{ reboot: 2 }'))).checked['one-vote']).toBe(1);
  });

  it('ignores commented-out code', () => {
    expect(found({ 'site.js': `const url = 'http://x' // ${host("[['reboot', 1]]")}\n/* ${host("[['reboot', 1]]")} */` })).toEqual([]);
  });
});

describe('no-validator', () => {
  it('judges each ActionsService by its own options', () => {
    const wired = 'new kit.ActionsService({ listDevices: () => [], validateWriteAction })\n';
    expect(found({ 'site.js': wired })).toEqual([]);
    expect(found({ 'site.js': `${wired}new ActionsService({ listDevices: () => all() })` })).toEqual(['no-validator site.js']);
  });

  it('finds an empty validator, which ActionsService replaces with one that accepts everything', () => {
    for (const empty of ['null', 'undefined', 'false']) {
      expect(found({ 'site.js': `new ActionsService({ listDevices, validateWriteAction: ${empty} })` })).toEqual(['no-validator site.js']);
    }
  });

  it('skips brackets inside strings', () => {
    expect(found({ 'site.js': "new ActionsService({ listDevices: () => get(')'), validateWriteAction })" })).toEqual([]);
    expect(found({ 'site.js': "new ActionsService({ listDevices: () => get('(') })\nconst validateWriteAction = 1" })).toEqual(['no-validator site.js']);
  });

  it('looks for options built elsewhere in the file', () => {
    expect(found({ 'site.js': 'const opts = { validateWriteAction }\nnew ActionsService(opts)' })).toEqual([]);
    expect(found({ 'site.js': 'const opts = {}\nnew ActionsService(opts)' })).toEqual(['no-validator site.js']);
  });
});

describe('ungated-tool', () => {
  const READ = 'module.exports = (req) => req.mdk.listWorkers()';
  const WRITE = "module.exports = (req) => req.mdk.sendCommand('rig-0', 'reboot')";
  const app = (route: object, handler = READ): Record<string, unknown> => ({
    'plugin/mdk-plugin.json': { routes: [{ id: 'r', handler: './r.js', ...route }] },
    'plugin/r.js': handler,
  });
  const mcp = (tool: object, handler = READ): Record<string, unknown> => ({
    'mcp-plugin.json': { tools: [{ id: 't', handler: './t.js#run', ...tool }] },
    't.js': handler,
  });

  it('finds a read-only route that writes', () => {
    const at = ['ungated-tool plugin/mdk-plugin.json'];
    expect(found(app({ safety: 'read-only', http: { method: 'GET' } }, WRITE))).toEqual(at);
    expect(found(app({ safety: 'read-only', http: { method: 'POST' } }))).toEqual(at);
  });

  it('passes a read, a POST that states a read verb, and a write that says so', () => {
    expect(found(app({ safety: 'read-only', http: { method: 'GET' } }))).toEqual([]);
    expect(found(app({ safety: 'read-only', verb: 'list', http: { method: 'POST' } }))).toEqual([]);
    expect(found(app({ safety: 'write', http: { method: 'POST' } }, WRITE))).toEqual([]);
    expect(found(app({ http: { method: 'POST' } }, WRITE))).toEqual([]);
  });

  it('finds a read-only MCP tool that writes', () => {
    const at = ['ungated-tool mcp-plugin.json'];
    expect(found(mcp({ annotations: { readOnlyHint: true } }, WRITE))).toEqual(at);
    expect(found(mcp({ annotations: { readOnlyHint: true }, safety: 'write' }))).toEqual(at);
    expect(found(mcp({ annotations: { readOnlyHint: true } }))).toEqual([]);
    expect(found(mcp({}, WRITE))).toEqual([]);
  });
});

describe('open-bind', () => {
  it('finds it in mdk.yaml, a config file and code', () => {
    expect(found({ 'mdk.yaml': stack(', config: { host: 0.0.0.0 }') })).toEqual(['open-bind mdk.yaml']);
    expect(found({ 'config/site.json.example': '{ "gateway": { "host": "0.0.0.0" } }' })).toEqual(['open-bind config/site.json.example']);
    expect(found({ 'site.mts': "startGateway({ host: process.env.HOST || '::' })" })).toEqual(['open-bind site.mts']);
  });

  it('resolves a host mdk.yaml takes from .env', () => {
    expect(found({ 'mdk.yaml': stack(', config: { host: "${DOCTOR_TEST_HOST}" }'), '.env': 'DOCTOR_TEST_HOST=0.0.0.0\n' })).toEqual(['open-bind mdk.yaml']);
  });

  it('passes localhost, no host, a comparison, and installed packages the stack does not use', () => {
    expect(
      found({
        'mdk.yaml': stack(),
        'site.js': "startGateway({ host: '127.0.0.1' }); if (host === '0.0.0.0') warn()",
        'node_modules/x/index.js': "listen({ host: '0.0.0.0' })",
      }),
    ).toEqual([]);
  });
});

describe('checkSecurity', () => {
  it('reads the packages mdk.yaml declares', () => {
    const dir = project({
      'mdk.yaml': stack().replace('apps: []', 'apps: [{ name: ops, package: ops }]'),
      'node_modules/ops/package.json': { name: 'ops' },
      'node_modules/ops/mdk-plugin.json': { routes: [{ id: 'ops.wipe', handler: './wipe.js', safety: 'read-only', http: { method: 'DELETE' } }] },
    });
    expect(checkSecurity(dir).findings).toEqual([
      expect.objectContaining({ code: 'ungated-tool', file: 'node_modules/ops/mdk-plugin.json', message: expect.stringContaining('"ops.wipe"') }),
    ]);
  });

  it('fails rather than passing what it could not check', () => {
    expect(() => checkSecurity(join(makeTmpDir(), 'nope'))).toThrow('No such directory');
    expect(() => checkSecurity(makeTmpDir())).toThrow('Nothing to check');
    expect(() => checkSecurity(project({ 'mdk-plugin.json': '{' }))).toThrow('mdk-plugin.json');
    useStackFile(join(makeTmpDir(), 'missing.yaml'));
    expect(() => checkSecurity(project({ 'site.js': '' }))).toThrow('No spec file');
  });
});

describe('mdk doctor --security', () => {
  async function run(dir: string, ...argv: string[]): Promise<string> {
    const program = new Command().exitOverride().option('-o, --output <fmt>', '', 'table');
    registerDoctor(program);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'mdk', 'doctor', '--security', '--dir', dir, ...argv]);
    return stdout.mock.calls.map(([chunk]) => String(chunk)).join('');
  }

  it('needs no mdk.yaml, names each failed check and exits 1', async () => {
    const out = await run(project({ 'site.js': "startGateway({ host: '0.0.0.0' })" }));
    expect(out).toContain('✖ Nothing is bound to every network interface');
    expect(out).toContain('(site.js)');
    expect(process.exitCode).toBe(1);
  });

  it('says which checks had nothing to look at, and exits 0', async () => {
    const dir = project({ 'mdk-plugin.json': { routes: [] } });
    const out = await run(dir);
    expect(out).toContain('✔ Every agent tool that writes needs approval');
    expect(out).toContain('— Not checked: no allowlistActions calls or config.writeActions found');
    expect(out).toContain('— Not checked: no ActionsService instances found');
    expect(process.exitCode).toBe(0);
  });

  it('notes that config.writeActions serves writes no validator can be wired to', async () => {
    const dir = project({
      'mdk.yaml': stack().replace(
        'workers: []',
        'workers: [{ name: rig, package: ./workers/rig, config: { writeActions: { setLED: 2 }, devices: [{ id: r-0 }] } }]',
      ),
      'workers/rig/mdk-contract.json': contract('setLED'),
    });
    const out = await run(dir);
    expect(out).toContain('— Not checked: no ActionsService instances found');
    expect(out).toContain('note: config.writeActions on "rig" serves writes with no validateWriteAction');
    expect(process.exitCode).toBe(0);
    expect(checkSecurity(dir).notes).toEqual({ 'no-validator': expect.stringContaining('every device a push matches gets a call') });
  });

  it('prints the report as JSON', async () => {
    const out = await run(project({ 'site.js': '' }), '-o', 'json');
    expect(JSON.parse(out)).toMatchObject({
      files: 1,
      checked: { 'one-vote': 0, 'no-validator': 0, 'ungated-tool': 0, 'open-bind': 1 },
      findings: [],
      notes: {},
      ok: true,
    });
  });
});
