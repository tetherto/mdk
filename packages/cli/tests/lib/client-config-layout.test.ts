import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgentCredential, ensureAppCredential } from '../../src/lib/credentials.js';
import { kernelKeyFile, networkFile, trustedKeysDir } from '../../src/lib/runtime.js';
import { useStackFile } from '../../src/lib/spec.js';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

// mdk-core's clientConfigFromProject reads the state `mdk run` and `mdk sa add`
// write, by path. These tests write that state with the CLI's own path
// functions, so moving a path in the CLI fails here rather than in a user's script.

const require = createRequire(import.meta.url);
const { clientConfigFromProject } = require('@tetherto/mdk-core/lib/project-client') as {
  clientConfigFromProject(
    projectDir: string,
    opts: { account?: string; credential?: string; stack?: string; admitWaitMs?: number },
  ): Promise<{ kernelKey: string; kernelCredential: { name: string }; kernelBootstrap?: string[]; kernelDhtHost?: string }>;
};
const { readTrustedKeys } = require('@tetherto/mdk-core/lib/local-discovery') as {
  readTrustedKeys(dir: string): Array<{ name: string; key: string }>;
};

afterEach(() => {
  useStackFile(undefined);
  cleanupTmpDirs();
});

function writeRunState(projectDir: string, kernelKey: string, port: number): void {
  for (const [file, body] of [
    [kernelKeyFile(projectDir), kernelKey],
    [networkFile(projectDir), JSON.stringify({ bootstrap: [`127.0.0.1:${port}`], dhtHost: '127.0.0.1' })],
  ] as const) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
}

describe('clientConfigFromProject reads the layout the CLI writes', () => {
  it('for the default stack: Kernel key, network file, trusted keys, and agent and app credentials', async () => {
    const dir = makeTmpDir();
    writeRunState(dir, 'ab'.repeat(32), 49737);
    createAgentCredential(dir, 'reader');
    ensureAppCredential(dir, 'ops');

    const agent = await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 });
    expect(agent).toMatchObject({
      kernelKey: 'ab'.repeat(32),
      kernelCredential: { name: 'reader' },
      kernelBootstrap: ['127.0.0.1:49737'],
      kernelDhtHost: '127.0.0.1',
    });
    expect((await clientConfigFromProject(dir, { account: 'app:ops', admitWaitMs: 0 })).kernelCredential.name).toBe('app:ops');
    expect(readTrustedKeys(trustedKeysDir(dir)).map((k) => k.name)).toEqual(['script-script']);
  });

  it('for a --file stack, through the stack option', async () => {
    const dir = makeTmpDir();
    useStackFile(join(dir, 'lab.yaml'));
    writeRunState(dir, 'cd'.repeat(32), 49800);
    createAgentCredential(dir, 'reader');
    const labTrusted = trustedKeysDir(dir);
    useStackFile(undefined);

    const config = await clientConfigFromProject(dir, { account: 'reader', stack: 'lab', admitWaitMs: 0 });
    expect(config).toMatchObject({ kernelKey: 'cd'.repeat(32), kernelBootstrap: ['127.0.0.1:49800'] });
    expect(readTrustedKeys(labTrusted).map((k) => k.name)).toEqual(['script-script']);
    await expect(clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 })).rejects.toThrow(
      /ERR_KERNEL_KEY_FILE_NOT_FOUND: .*lab/,
    );
  });
});
