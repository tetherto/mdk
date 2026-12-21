import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAgentCredential,
  credentialsDir,
  ensureAppCredential,
  listCredentials,
  parseAccount,
  readCredential,
  removeCredential,
  rotateCredential,
  signingCredential,
  stackServiceAccounts,
} from '../../src/lib/credentials.js';
import type { StackSpec } from '../../src/lib/spec.js';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

afterEach(() => cleanupTmpDirs());

const mode = (path: string) => statSync(path).mode & 0o777;

describe('service-account credentials', () => {
  it('creates an app credential once, private to this instance', () => {
    const dir = makeTmpDir();
    const first = ensureAppCredential(dir, 'ops-center');
    expect(first).toMatchObject({ name: 'app:ops-center', kind: 'app', created: true });
    expect(first.publicKey).toMatch(/^[0-9a-f]{64}$/);
    expect(first.file).toBe(`${credentialsDir(dir)}/apps/ops-center.json`);
    expect(mode(first.file)).toBe(0o600);
    expect(mode(credentialsDir(dir))).toBe(0o700);

    const body = JSON.parse(readFileSync(first.file, 'utf8'));
    expect(createPrivateKey(body.privateKeyPem).asymmetricKeyType).toBe('ed25519');

    const again = ensureAppCredential(dir, 'ops-center');
    expect(again).toMatchObject({ created: false, publicKey: first.publicKey });
  });

  it('creates, rotates and removes agent credentials', () => {
    const dir = makeTmpDir();
    const agent = createAgentCredential(dir, 'operator-agent');
    expect(agent).toMatchObject({ name: 'operator-agent', kind: 'agent' });
    expect(() => createAgentCredential(dir, 'operator-agent')).toThrow(/already has a credential/);
    expect(() => createAgentCredential(dir, 'app:x')).toThrow(/created by `mdk add app`/);

    const rotated = rotateCredential(dir, 'operator-agent');
    expect(rotated.publicKey).not.toBe(agent.publicKey);
    expect(readCredential(dir, 'operator-agent')?.publicKey).toBe(rotated.publicKey);
    expect(() => rotateCredential(dir, 'ghost')).toThrow(/No credential for "ghost"/);

    expect(removeCredential(dir, 'operator-agent')).toBe(true);
    expect(removeCredential(dir, 'operator-agent')).toBe(false);
    expect(readCredential(dir, 'operator-agent')).toBeNull();
  });

  it('lists apps then agents, and rejects names that are neither', () => {
    const dir = makeTmpDir();
    expect(listCredentials(dir)).toEqual([]);
    createAgentCredential(dir, 'b-agent');
    ensureAppCredential(dir, 'zeta');
    createAgentCredential(dir, 'a-agent');
    expect(listCredentials(dir).map((c) => c.name)).toEqual(['app:zeta', 'a-agent', 'b-agent']);
    for (const bad of ['', 'Agent', 'app:', 'app:Bad', 'a/b', 'app:x:y']) expect(() => parseAccount(bad)).toThrow(/not a service account name/);
    expect(parseAccount('app:ops')).toEqual({ kind: 'app', short: 'ops' });
  });

  it('registers every app in the stack and every agent here, creating missing app credentials', () => {
    const dir = makeTmpDir();
    ensureAppCredential(dir, 'removed-app');
    const agent = createAgentCredential(dir, 'operator-agent');
    const spec = { spec: { apps: [{ name: 'ops-center', package: 'p', config: {} }] } } as unknown as StackSpec;
    const list = stackServiceAccounts(dir, spec);
    expect(list.map((s) => s.name)).toEqual(['app:ops-center', 'mdk-cli', 'mdk-gateway', 'mdk-mcp', 'operator-agent']);
    expect(list[4]!.publicKey).toBe(agent.publicKey);
    expect(readCredential(dir, 'app:ops-center')).not.toBeNull();
  });
});

describe('credential rotation', () => {
  it('signs in with the key on disk at each sign-in; a file that cannot be used keeps the last key and warns', () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const dir = makeTmpDir();
    const agent = createAgentCredential(dir, 'operator-agent');
    const keyOf = () => (JSON.parse(readFileSync(agent.file, 'utf8')) as { privateKeyPem: string }).privateKeyPem;
    const cred = signingCredential(agent);
    expect(cred.privateKey()).toBe(keyOf());
    rotateCredential(dir, 'operator-agent');
    const rotated = keyOf();
    expect(cred.privateKey(), 'a rotated file gives the new key').toBe(rotated);

    const keyLine = rotated.split('\n')[1];
    for (const body of [`{"name":"operator-agent","privateKeyPem":${keyLine}}`, { name: 'operator-agent', privateKeyPem: 'not a key' }, { name: 'other-agent', privateKeyPem: rotated }]) {
      writeFileSync(agent.file, typeof body === 'string' ? body : JSON.stringify(body));
      expect(cred.privateKey()).toBe(rotated);
    }
    const warned = stderr.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('signs in with the last key read'));
    expect(warned).toHaveLength(3);
    expect(warned[0], 'no key text from the JSON error').not.toContain(keyLine.slice(0, 8));
    expect(warned[2]).toContain('"other-agent"');
    stderr.mockRestore();
  });

  it('writes the new key through a fresh 0600 file, never through a wider existing one or a symlink', async () => {
    const { chmodSync, existsSync, lstatSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const dir = makeTmpDir();
    const first = createAgentCredential(dir, 'ops-agent');
    chmodSync(first.file, 0o644); // as if an older version left it readable
    const rotated = rotateCredential(dir, 'ops-agent');
    expect(rotated.publicKey).not.toBe(first.publicKey);
    expect(mode(rotated.file)).toBe(0o600);
    expect(readdirSync(dirname(rotated.file)).filter((f) => f.endsWith('.tmp'))).toEqual([]);

    // A symlink at the credential path is replaced, not written through.
    const victim = join(dir, 'victim.txt');
    writeFileSync(victim, 'untouched');
    unlinkSync(rotated.file);
    symlinkSync(victim, rotated.file);
    rotateCredential(dir, 'ops-agent');
    expect(readFileSync(victim, 'utf8')).toBe('untouched');
    expect(lstatSync(rotated.file).isSymbolicLink()).toBe(false);
    expect(existsSync(rotated.file)).toBe(true);
  });
});
