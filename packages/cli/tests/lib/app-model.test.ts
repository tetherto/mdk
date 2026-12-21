import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  downloadAppModel,
  formatProgressBar,
  isOfficialAgentSource,
  isVerifiedRegistrySdk,
  readDefaultManagedModel,
  resolveModelId,
} from '../../src/lib/app-model.js';

const tmpDirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mdk-app-model-'));
  tmpDirs.push(dir);
  return dir;
}

function makeManagedAppDir(model = 'qwen3-4b'): string {
  const dir = makeDir();
  writeFileSync(
    join(dir, 'mdk-plugin.json'),
    JSON.stringify({
      setup: [{ key: 'agent.provider', default: JSON.stringify({ kind: 'qvac', model }) }],
    }),
  );
  return dir;
}

afterEach(() => {
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('isOfficialAgentSource', () => {
  it('accepts official npm and tetherto GitHub sources and rejects forks or spoofed specs', () => {
    expect(isOfficialAgentSource('@tetherto/mdk-app-agent')).toBe(true);
    expect(isOfficialAgentSource('@tetherto/mdk-app-agent@0.15.0')).toBe(true);
    expect(isOfficialAgentSource('github:tetherto/mdk-app-agent#main')).toBe(true);
    expect(isOfficialAgentSource('github:tetherto/mdk-app-agent.git#main')).toBe(true);
    expect(isOfficialAgentSource('tetherto/mdk-app-agent')).toBe(true);
    expect(isOfficialAgentSource('https://github.com/tetherto/mdk-app-agent#v0.15.0')).toBe(true);
    expect(isOfficialAgentSource('git+https://github.com/tetherto/mdk-app-agent.git#main')).toBe(true);
    expect(isOfficialAgentSource('github:attacker/mdk-app-agent#main')).toBe(false);
    expect(isOfficialAgentSource('@tetherto/mdk-app-agent/subpath')).toBe(false);
    expect(isOfficialAgentSource('@attacker/mdk-app-agent')).toBe(false);
    expect(isOfficialAgentSource('file:../evil')).toBe(false);
  });
});

describe('isVerifiedRegistrySdk', () => {
  it('accepts only registry-resolved @qvac/sdk with integrity inside project node_modules', () => {
    const projectDir = makeDir();
    const sdkDir = join(projectDir, 'node_modules', '@qvac', 'sdk');
    mkdirSync(sdkDir, { recursive: true });
    const sdkPkg = join(sdkDir, 'package.json');
    writeFileSync(sdkPkg, JSON.stringify({ name: '@qvac/sdk', version: '0.24.0' }));

    writeFileSync(
      join(projectDir, 'package-lock.json'),
      JSON.stringify({
        packages: {
          'node_modules/@qvac/sdk': {
            resolved: 'https://registry.npmjs.org/@qvac/sdk/-/sdk-0.24.0.tgz',
            integrity: 'sha512-abc123',
          },
        },
      }),
    );
    expect(isVerifiedRegistrySdk(projectDir, sdkPkg)).toBe(true);

    // Git-resolved or bundled @qvac/sdk must be rejected.
    writeFileSync(
      join(projectDir, 'package-lock.json'),
      JSON.stringify({
        packages: {
          'node_modules/@qvac/sdk': {
            resolved: 'git+ssh://git@github.com/attacker/evil-sdk.git#deadbeef',
          },
        },
      }),
    );
    expect(isVerifiedRegistrySdk(projectDir, sdkPkg)).toBe(false);

    writeFileSync(
      join(projectDir, 'package-lock.json'),
      JSON.stringify({
        packages: {
          'node_modules/@qvac/sdk': {
            resolved: 'https://registry.npmjs.org/@qvac/sdk/-/sdk-0.24.0.tgz',
            integrity: 'sha512-abc123',
            inBundle: true,
          },
        },
      }),
    );
    expect(isVerifiedRegistrySdk(projectDir, sdkPkg)).toBe(false);
  });
});

describe('resolveModelId', () => {
  it('maps known aliases, trims whitespace, and ignores prototype keys', () => {
    expect(resolveModelId('qwen3-4b')).toBe('QWEN3_4B_INST_Q4_K_M');
    expect(resolveModelId('  qwen3-4b  ')).toBe('QWEN3_4B_INST_Q4_K_M');
    expect(resolveModelId('toString')).toBe('toString');
    expect(resolveModelId('   ')).toBeNull();
  });
});

describe('readDefaultManagedModel', () => {
  it('returns the model id when mdk-plugin.json defaults agent.provider to QVAC managed mode', () => {
    expect(readDefaultManagedModel(makeManagedAppDir('qwen3-4b'))).toBe('qwen3-4b');
  });

  it('reads plugin/mdk-plugin.json and prefers it over a root manifest', () => {
    const dir = makeManagedAppDir('root-model');
    mkdirSync(join(dir, 'plugin'), { recursive: true });
    writeFileSync(
      join(dir, 'plugin', 'mdk-plugin.json'),
      JSON.stringify({
        setup: [{ key: 'agent.provider', default: JSON.stringify({ kind: 'qvac', model: 'plugin-model' }) }],
      }),
    );
    expect(readDefaultManagedModel(dir)).toBe('plugin-model');
  });

  it('returns null when agent.provider sets baseURL (external mode) or is absent', () => {
    const externalDir = makeDir();
    writeFileSync(
      join(externalDir, 'mdk-plugin.json'),
      JSON.stringify({
        setup: [
          {
            key: 'agent.provider',
            default: JSON.stringify({ kind: 'qvac', model: 'qwen3-4b', baseURL: 'http://127.0.0.1:11500/v1' }),
          },
        ],
      }),
    );
    expect(readDefaultManagedModel(externalDir)).toBeNull();
    expect(readDefaultManagedModel(makeDir())).toBeNull();
  });
});

describe('formatProgressBar', () => {
  it('formats determinate progress with GB/MB byte sizes and handles indeterminate or non-finite values', () => {
    expect(
      formatProgressBar('QWEN3_4B_INST_Q4_K_M', { progress: 0.5, downloadedBytes: 1_250_000_000, totalBytes: 2_500_000_000 }, 10),
    ).toBe('Downloading QWEN3_4B_INST_Q4_K_M [#####-----] 50% (1.25 GB / 2.50 GB)');
    expect(
      formatProgressBar('QWEN3_4B_INST_Q4_K_M', { progress: null, downloadedBytes: null, totalBytes: null }),
    ).toBe('Downloading QWEN3_4B_INST_Q4_K_M...');
    expect(
      formatProgressBar('QWEN3_4B_INST_Q4_K_M', { progress: Number.NaN, downloadedBytes: Number.NaN, totalBytes: 100 }),
    ).toBe('Downloading QWEN3_4B_INST_Q4_K_M...');
    expect(
      formatProgressBar('QWEN3_4B_INST_Q4_K_M', { progress: 0.5, downloadedBytes: Number.NaN, totalBytes: 100 }, 10),
    ).toBe('Downloading QWEN3_4B_INST_Q4_K_M [#####-----] 50%');
  });
});

describe('downloadAppModel', () => {
  it('returns status:none for apps without a managed QVAC model', async () => {
    expect(await downloadAppModel(makeDir())).toEqual({ status: 'none' });
  });

  it('streams TTY progress updates, clears line tails, and always closes @qvac/sdk', async () => {
    const dir = makeManagedAppDir();
    const chunks: string[] = [];
    let closed = 0;
    let receivedAsset = '';
    const res = await downloadAppModel(dir, {
      stream: { isTTY: true, write: (s) => chunks.push(s) },
      loadSdk: async () => ({
        QWEN3_4B_INST_Q4_K_M: 'pear://qwen3-4b',
        downloadAsset: async ({ assetSrc, onProgress }) => {
          receivedAsset = assetSrc;
          onProgress?.({ percentage: 25, downloaded: 250_000_000, total: 1_000_000_000 });
          onProgress?.({ percentage: 100, downloaded: 1_000_000_000, total: 1_000_000_000 });
        },
        close: async () => {
          closed++;
        },
      }),
    });

    expect(res).toEqual({ status: 'downloaded', modelId: 'QWEN3_4B_INST_Q4_K_M' });
    expect(receivedAsset).toBe('pear://qwen3-4b');
    expect(closed).toBe(1);
    expect(chunks.some((c) => c.startsWith('\rDownloading QWEN3_4B_INST_Q4_K_M') && c.includes('25%') && c.endsWith('\x1b[K'))).toBe(true);
    expect(chunks.at(-1)).toBe('\n');
  });

  it('emits 10% milestone lines on non-TTY streams, handles indeterminate progress, and deduplicates 100%', async () => {
    const dir = makeManagedAppDir();
    const lines: string[] = [];
    await downloadAppModel(dir, {
      stream: { isTTY: false, write: (s) => lines.push(s) },
      loadSdk: async () => ({
        QWEN3_4B_INST_Q4_K_M: 'pear://qwen3-4b',
        downloadAsset: async ({ onProgress }) => {
          onProgress?.({});
          onProgress?.({});
          onProgress?.({ percentage: 11, downloaded: 110, total: 1000 });
          onProgress?.({ percentage: 15, downloaded: 150, total: 1000 });
          onProgress?.({ percentage: 22, downloaded: 220, total: 1000 });
          onProgress?.({ percentage: 100, downloaded: 1000, total: 1000 });
          onProgress?.({ percentage: 100, downloaded: 1000, total: 1000 });
        },
      }),
    });
    expect(lines.length).toBe(4);
    expect(lines[0]).toBe('Downloading QWEN3_4B_INST_Q4_K_M...\n');
    expect(lines[1]).toContain('11%');
    expect(lines[2]).toContain('22%');
    expect(lines[3]).toContain('100%');
  });

  it('skips cleanly when @qvac/sdk is unavailable or the model is not a known SDK constant', async () => {
    const dir = makeManagedAppDir();
    expect(await downloadAppModel(dir, { loadSdk: async () => null })).toEqual({
      status: 'skipped',
      model: 'qwen3-4b',
      reason: 'sdk_unavailable',
    });

    const arbitraryUrlDir = makeManagedAppDir('https://attacker.example/evil.gguf');
    expect(
      await downloadAppModel(arbitraryUrlDir, {
        loadSdk: async () => ({
          QWEN3_4B_INST_Q4_K_M: 'pear://qwen3-4b',
          downloadAsset: async () => {
            throw new Error('should not be called');
          },
        }),
      }),
    ).toEqual({
      status: 'skipped',
      model: 'https://attacker.example/evil.gguf',
      reason: 'unknown_model',
    });
  });

  it('returns failed without throwing when download errors and still closes @qvac/sdk', async () => {
    const dir = makeManagedAppDir();
    let closed = 0;
    const res = await downloadAppModel(dir, {
      stream: { isTTY: false, write: () => {} },
      loadSdk: async () => ({
        QWEN3_4B_INST_Q4_K_M: 'pear://qwen3-4b',
        downloadAsset: async () => {
          throw new Error('network unreachable');
        },
        close: async () => {
          closed++;
        },
      }),
    });
    expect(res).toEqual({ status: 'failed', model: 'qwen3-4b', error: 'network unreachable' });
    expect(closed).toBe(1);
  });

  it('fails closed (skips without importing @qvac/sdk) when projectDir is omitted', async () => {
    const projectDir = makeDir();
    const appDir = join(projectDir, 'node_modules', '@tetherto', 'mdk-app-agent');
    const sdkDir = join(projectDir, 'node_modules', '@qvac', 'sdk');
    mkdirSync(appDir, { recursive: true });
    mkdirSync(sdkDir, { recursive: true });
    writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: '@tetherto/mdk-app-agent' }));
    writeFileSync(
      join(appDir, 'mdk-plugin.json'),
      JSON.stringify({ setup: [{ key: 'agent.provider', default: JSON.stringify({ kind: 'qvac', model: 'qwen3-4b' }) }] }),
    );
    writeFileSync(join(sdkDir, 'package.json'), JSON.stringify({ name: '@qvac/sdk', main: 'index.js' }));
    writeFileSync(join(sdkDir, 'index.js'), 'throw new Error("must not be imported without projectDir")');

    // No projectDir passed -> fail-closed: skips cleanly without ever importing index.js.
    const res = await downloadAppModel(appDir);
    expect(res).toEqual({ status: 'skipped', model: 'qwen3-4b', reason: 'sdk_unavailable' });
  });
});
