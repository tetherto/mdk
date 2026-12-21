import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

const applyMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/rbac-kernel.js', () => ({ applyStackRbac: applyMock }));

const { initPolicy, PermissionsNotAccepted } = await import('../../src/lib/rbac-init.js');

afterEach(() => {
  cleanupTmpDirs();
  applyMock.mockReset();
});

/** A local app package (path-backed, so no install) requesting `permissions`. */
function app(dir: string, name: string, permissions: string): void {
  const root = join(dir, 'apps', name);
  mkdirSync(join(root, 'plugin', 'controllers'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name, version: '0.1.0' }));
  writeFileSync(join(root, 'mdk-app.yaml'), `id: com.example.${name}\nversion: 0.1.0\ndisplayName: ${name}\npermissions: ${permissions}\n`);
  writeFileSync(join(root, 'plugin', 'mdk-plugin.json'), JSON.stringify({ name, version: '0.1.0', routes: [{ id: `${name}.s`, handler: './controllers/s.js', http: { method: 'GET', path: '/s' }, safety: 'read-only' }] }));
  writeFileSync(join(root, 'plugin', 'controllers', 's.js'), 'module.exports = async () => ({})\n');
}

function project(rbac = ''): string {
  const dir = makeTmpDir();
  app(dir, 'tuner', '[{ resources: [devices], verbs: [read] }]');
  app(dir, 'quiet', '[]');
  writeFileSync(join(dir, 'mdk.yaml'), [
    '# my stack', 'kind: Stack', 'apiVersion: mdk/v1', 'spec:', '  gateway:', '    port: 3847', '  apps:',
    '    - name: tuner', '      package: ./apps/tuner', '    - name: quiet', '      package: ./apps/quiet', '    - name: broken', '      package: ./apps/none',
    rbac,
  ].join('\n'));
  return dir;
}

describe('initPolicy', () => {
  it('binds the CLI, grants each app, and applies', async () => {
    const dir = project();
    applyMock.mockResolvedValue({ ok: true, local: { version: 'v' } });
    const res = await initPolicy(dir);
    expect(res.cli).toEqual({ roleCreated: true, bound: true });
    expect(res.gateway).toEqual({ roleCreated: true, bound: true });
    expect(res.mcp).toEqual({ roleCreated: false, bound: true });
    expect(res.apps.map((a) => [a.app, a.action])).toEqual([['tuner', 'add'], ['quiet', 'none'], ['broken', 'error']]);
    const { spec } = parse(readFileSync(join(dir, 'mdk.yaml'), 'utf8'));
    expect(spec.rbac.roles.map((r: { name: string }) => r.name)).toEqual(['admin', 'gateway', 'app-tuner']);
    expect(spec.rbac.roles[1]).toEqual({ name: 'gateway', rules: [{ resources: ['policy'], verbs: ['read'] }] });
    expect(spec.rbac.bindings).toEqual([
      { role: 'admin', subjects: [{ kind: 'ServiceAccount', name: 'mdk-cli' }] },
      { role: 'gateway', subjects: [{ kind: 'ServiceAccount', name: 'mdk-gateway' }] },
      { role: 'gateway', subjects: [{ kind: 'ServiceAccount', name: 'mdk-mcp' }] },
      { role: 'app-tuner', subjects: [{ kind: 'ServiceAccount', name: 'app:tuner' }] },
    ]);
    expect(spec.apps[1].serviceAccount).toBe('app:quiet');
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toContain('# my stack');
    expect(applyMock).toHaveBeenCalledWith(dir);
  });

  it('leaves a role the operator changed and reports it; a second run changes nothing', async () => {
    const dir = project('  rbac:\n    roles: [{ name: app-tuner, rules: [{ resources: [devices], verbs: [read], resourceNames: ["miner/*"] }] }]\n');
    applyMock.mockResolvedValue({ ok: false, message: 'Kernel down' });
    const res = await initPolicy(dir);
    expect(res.apps[0]).toMatchObject({ app: 'tuner', action: 'conflict', message: expect.stringMatching(/--accept-permissions/) });
    const after = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
    expect(parse(after).spec.rbac.roles[0].rules[0].resourceNames).toEqual(['miner/*']);
    await initPolicy(dir);
    expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(after);
  });

  describe('high-risk access', () => {
    function risky(): string {
      const dir = project();
      app(dir, 'fleet', '[{ resources: [devices], verbs: [read, write] }, { resources: [policy], verbs: [write] }]');
      const file = join(dir, 'mdk.yaml');
      writeFileSync(file, readFileSync(file, 'utf8').replace('    - name: broken', '    - name: fleet\n      package: ./apps/fleet\n    - name: broken'));
      return dir;
    }

    it('shows every role it is about to write, then refuses high-risk access nobody accepted, writing nothing', async () => {
      const dir = risky();
      const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      const shown: string[] = [];
      const error = await initPolicy(dir, { showPermissions: (r) => shown.push(`${r.appName}:${r.highRisk.join(',')}`) }).catch((e: unknown) => e);
      expect(shown).toEqual(['tuner:', 'fleet:devices: write on *,policy: write']);
      expect(error).toBeInstanceOf(PermissionsNotAccepted);
      const message = (error as Error).message;
      expect(message).toMatch(/^fleet requests high-risk Kernel access; mdk\.yaml was not changed\./);
      expect(message).toContain('app fleet (./apps/fleet) requests, as role "app-fleet":');
      expect(message).toContain('high-risk: devices: write on *; policy: write');
      expect(message).toContain('mdk rbac init --accept-permissions');
      expect(message, 'a low-risk app is not named').not.toContain('tuner');
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
      expect(applyMock).not.toHaveBeenCalled();
    });

    it('says a declined prompt was declined, and writes nothing', async () => {
      const dir = risky();
      const before = readFileSync(join(dir, 'mdk.yaml'), 'utf8');
      const asked: string[] = [];
      await expect(initPolicy(dir, { confirmPermissions: (r) => (asked.push(r.appName), false) })).rejects.toThrow(/^Not granted: high-risk Kernel access requested by fleet was declined/);
      expect(asked).toEqual(['fleet']);
      expect(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).toBe(before);
    });

    it('grants exactly what is requested on --accept-permissions or a yes', async () => {
      applyMock.mockResolvedValue({ ok: true, local: { version: 'v' } });
      for (const opts of [{ acceptPermissions: true }, { confirmPermissions: async () => true }]) {
        const dir = risky();
        const res = await initPolicy(dir, opts);
        expect(res.apps.map((a) => [a.app, a.action])).toEqual([['tuner', 'add'], ['quiet', 'none'], ['fleet', 'add'], ['broken', 'error']]);
        const roles = parse(readFileSync(join(dir, 'mdk.yaml'), 'utf8')).spec.rbac.roles;
        expect(roles.find((r: { name: string }) => r.name === 'app-fleet').rules).toEqual([
          { resources: ['devices'], verbs: ['read', 'write'] },
          { resources: ['policy'], verbs: ['write'] },
        ]);
      }
    });

    it('refuses, writing nothing, when a reviewed role is written in mdk.yaml while the prompt is open', async () => {
      const dir = risky();
      const file = join(dir, 'mdk.yaml');
      let edited = '';
      const confirm = async (): Promise<boolean> => {
        // Another terminal adds a narrower app-fleet role meanwhile.
        edited = `${readFileSync(file, 'utf8')}\n  rbac:\n    enforcement: deny\n    roles:\n      - name: app-fleet\n        rules:\n          - resources: [devices]\n            verbs: [read]\n    bindings: []\n`;
        writeFileSync(file, edited);
        return true;
      };
      await expect(initPolicy(dir, { confirmPermissions: confirm })).rejects.toThrow(
        /^mdk\.yaml changed while the permissions were being reviewed \(role "app-fleet"\); nothing was written.*mdk rbac init/,
      );
      expect(readFileSync(file, 'utf8'), 'the narrower role and everything else are kept').toBe(edited);
      expect(applyMock).not.toHaveBeenCalled();
    });

    it('does not ask again for a grant already in place', async () => {
      applyMock.mockResolvedValue({ ok: true, local: { version: 'v' } });
      const dir = risky();
      await initPolicy(dir, { acceptPermissions: true });
      const confirm = vi.fn(() => false);
      const res = await initPolicy(dir, { confirmPermissions: confirm });
      expect(confirm).not.toHaveBeenCalled();
      expect(res.apps.find((a) => a.app === 'fleet')!.action).toBe('keep');
    });
  });
});
