import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSource } from './package-source.js';

export const AGENT_APP_PACKAGE = '@tetherto/mdk-app-agent';

const OFFICIAL_GITHUB_SPEC = /^github:tetherto\/mdk-app-agent(?:#|$)/i;
const REGISTRY_QVAC_SDK_PREFIX = 'https://registry.npmjs.org/@qvac/sdk/-/';

/**
 * Only official `@tetherto/mdk-app-agent` installs (npm registry or `tetherto/mdk-app-agent`
 * on GitHub) are allowed to trigger automatic model download during `mdk add app`.
 * Delegates to `parseSource` so every supported spelling normalizes identically, while
 * any third-party repo spoofing `"name": "@tetherto/mdk-app-agent"` is rejected.
 */
export function isOfficialAgentSource(source: string): boolean {
  try {
    // `kind` became required in 0.15; this check only ever runs for an app.
    const parsed = parseSource(source, 'app');
    if (parsed.kind === 'npm') {
      return parsed.packageName === AGENT_APP_PACKAGE && !parsed.subpath;
    }
    return OFFICIAL_GITHUB_SPEC.test(parsed.installSpec);
  } catch {
    return false;
  }
}

const MODEL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'qwen3-4b': 'QWEN3_4B_INST_Q4_K_M',
});

export interface ModelProgress {
  progress: number | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
}

export interface QvacSdkModule {
  downloadAsset: (opts: {
    assetSrc: string;
    onProgress?: (p: { percentage?: number; downloaded?: number; total?: number }) => void;
  }) => Promise<unknown>;
  close?: () => Promise<unknown>;
  [modelConstant: string]: unknown;
}

export type ModelDownloadResult =
  | { status: 'none' }
  | { status: 'downloaded'; modelId: string }
  | { status: 'skipped'; model: string; reason: string }
  | { status: 'failed'; model: string; error: string };

export interface DownloadAppModelOptions {
  /** Project directory holding `package-lock.json` and `node_modules`. */
  projectDir?: string;
  model?: string;
  stream?: { write(chunk: string): unknown; isTTY?: boolean };
  loadSdk?: (packageDir: string, projectDir?: string) => Promise<QvacSdkModule | null>;
}

interface PluginManifest {
  setup?: Array<{ key?: string; default?: string }>;
}

export function resolveModelId(model: string): string | null {
  if (typeof model !== 'string') return null;
  const trimmed = model.trim();
  if (!trimmed) return null;
  return Object.hasOwn(MODEL_ALIASES, trimmed) ? MODEL_ALIASES[trimmed]! : trimmed;
}

/**
 * Reads an app's `mdk-plugin.json` (`plugin/mdk-plugin.json` first, matching the
 * scaffolded layout, then root `mdk-plugin.json`) and returns its default QVAC
 * managed-mode model id, or `null` when the app does not declare one.
 */
export function readDefaultManagedModel(packageDir: string): string | null {
  const manifestPath = [join(packageDir, 'plugin', 'mdk-plugin.json'), join(packageDir, 'mdk-plugin.json')].find((p) =>
    existsSync(p),
  );
  if (!manifestPath) return null;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as PluginManifest;
    const entry = manifest.setup?.find((item) => item.key === 'agent.provider');
    if (!entry?.default) return null;
    const provider = JSON.parse(entry.default) as {
      kind?: string;
      mode?: string;
      baseURL?: string;
      model?: string;
    };
    if (provider.kind !== 'qvac' || provider.mode === 'external' || provider.baseURL) return null;
    return typeof provider.model === 'string' && provider.model.trim() ? provider.model.trim() : null;
  } catch {
    return null;
  }
}

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

export function formatProgressBar(modelId: string, p: ModelProgress, width = 20): string {
  if (typeof p.progress !== 'number' || !Number.isFinite(p.progress)) return `Downloading ${modelId}...`;
  const barWidth = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 20;
  const clamped = Math.max(0, Math.min(1, p.progress));
  const filled = Math.round(clamped * barWidth);
  const bar = `${'#'.repeat(filled)}${'-'.repeat(barWidth - filled)}`;
  const pct = `${Math.round(clamped * 100)}%`;
  const hasSize =
    typeof p.downloadedBytes === 'number' &&
    Number.isFinite(p.downloadedBytes) &&
    p.downloadedBytes >= 0 &&
    typeof p.totalBytes === 'number' &&
    Number.isFinite(p.totalBytes) &&
    p.totalBytes > 0;
  const size = hasSize ? ` (${formatBytes(p.downloadedBytes!)} / ${formatBytes(p.totalBytes!)})` : '';
  return `Downloading ${modelId} [${bar}] ${pct}${size}`;
}

function normalizeProgress(p: { percentage?: number; downloaded?: number; total?: number } | undefined): ModelProgress {
  const percentage = typeof p?.percentage === 'number' && Number.isFinite(p.percentage) ? p.percentage : null;
  const downloadedBytes =
    typeof p?.downloaded === 'number' && Number.isFinite(p.downloaded) && p.downloaded >= 0 ? p.downloaded : null;
  const totalBytes = typeof p?.total === 'number' && Number.isFinite(p.total) && p.total > 0 ? p.total : null;
  let progress: number | null = null;
  if (percentage !== null) {
    progress = Math.max(0, Math.min(1, percentage / 100));
  } else if (downloadedBytes !== null && totalBytes !== null) {
    progress = Math.max(0, Math.min(1, downloadedBytes / totalBytes));
  }
  return { progress, downloadedBytes, totalBytes };
}

interface LockfilePackage {
  resolved?: string;
  integrity?: string;
  inBundle?: boolean;
}

/**
 * Verifies that the resolved `@qvac/sdk` package sits inside `<projectDir>/node_modules`
 * and was installed from the official npm registry tarball (not bundled or overridden to
 * a git/local package by an untrusted dependency tree).
 */
export function isVerifiedRegistrySdk(projectDir: string, sdkPkgJsonPath: string): boolean {
  const lockPath = join(projectDir, 'package-lock.json');
  if (!existsSync(lockPath)) return false;
  try {
    const projectReal = realpathSync(resolve(projectDir));
    const sdkDirReal = realpathSync(resolve(sdkPkgJsonPath, '..'));
    const rel = relative(projectReal, sdkDirReal).replaceAll('\\', '/');
    if (!rel || isAbsolute(rel) || rel.startsWith('..') || !rel.startsWith('node_modules/')) return false;
    const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as {
      packages?: Record<string, LockfilePackage>;
    };
    const entry = lock.packages?.[rel];
    return Boolean(
      entry &&
        !entry.inBundle &&
        typeof entry.resolved === 'string' &&
        entry.resolved.startsWith(REGISTRY_QVAC_SDK_PREFIX) &&
        typeof entry.integrity === 'string' &&
        entry.integrity.length > 0,
    );
  } catch {
    return false;
  }
}

/**
 * Resolves `@qvac/sdk` from the installed `@qvac/cli` / project `node_modules`
 * without executing any code shipped by the app package itself, and verifies via
 * `package-lock.json` that `@qvac/sdk` came from the official npm registry.
 */
async function defaultLoadQvacSdk(packageDir: string, projectDir?: string): Promise<QvacSdkModule | null> {
  const anchor = join(packageDir, 'package.json');
  if (!existsSync(anchor)) return null;
  const localRequire = createRequire(anchor);
  let sdkEntry: string;
  let sdkPkgJson: string;
  try {
    sdkEntry = localRequire.resolve('@qvac/sdk');
    sdkPkgJson = localRequire.resolve('@qvac/sdk/package.json');
  } catch {
    try {
      const cliPkg = localRequire.resolve('@qvac/cli/package.json');
      const cliRequire = createRequire(cliPkg);
      sdkEntry = cliRequire.resolve('@qvac/sdk');
      sdkPkgJson = cliRequire.resolve('@qvac/sdk/package.json');
    } catch {
      return null;
    }
  }
  if (!projectDir || !isVerifiedRegistrySdk(projectDir, sdkPkgJson)) {
    return null;
  }
  const mod = (await import(pathToFileURL(sdkEntry).href)) as Partial<QvacSdkModule>;
  return typeof mod.downloadAsset === 'function' ? (mod as QvacSdkModule) : null;
}

/**
 * Downloads the managed QVAC model using `@qvac/sdk` directly (never importing
 * package-supplied scripts) with terminal progress output. Never throws: network
 * or SDK failures return `{ status: 'failed' | 'skipped' }` so the app install
 * still succeeds and `mdk run` can retry at boot.
 */
export async function downloadAppModel(
  packageDir: string,
  opts: DownloadAppModelOptions = {},
): Promise<ModelDownloadResult> {
  const model = opts.model ?? readDefaultManagedModel(packageDir);
  if (!model) return { status: 'none' };

  const modelId = resolveModelId(model);
  if (!modelId) return { status: 'none' };

  const loadSdk = opts.loadSdk ?? defaultLoadQvacSdk;
  const stream = opts.stream ?? process.stderr;
  let sdk: QvacSdkModule | null;
  try {
    sdk = await loadSdk(packageDir, opts.projectDir);
  } catch (error) {
    return { status: 'failed', model, error: error instanceof Error ? error.message : String(error) };
  }
  if (!sdk || typeof sdk.downloadAsset !== 'function') {
    return { status: 'skipped', model, reason: 'sdk_unavailable' };
  }

  // Only allow built-in QVAC SDK catalog constants; never pass arbitrary manifest URLs.
  const assetSrc = Object.hasOwn(sdk, modelId) && typeof sdk[modelId] === 'string' ? sdk[modelId] : null;
  if (!assetSrc) {
    return { status: 'skipped', model, reason: 'unknown_model' };
  }

  const isTTY = Boolean(stream.isTTY);
  let lastBucket: number | null = null;
  let wroteLine = false;

  const onProgress = (raw: { percentage?: number; downloaded?: number; total?: number }): void => {
    const p = normalizeProgress(raw);
    const finite = typeof p.progress === 'number' && Number.isFinite(p.progress);
    const pct = finite ? Math.round(Math.max(0, Math.min(1, p.progress!)) * 100) : null;
    if (isTTY) {
      stream.write(`\r${formatProgressBar(modelId, p)}\x1b[K`);
      wroteLine = true;
      return;
    }
    const bucket = pct === null ? -1 : Math.floor(pct / 10);
    if (bucket !== lastBucket) {
      lastBucket = bucket;
      stream.write(`${formatProgressBar(modelId, p)}\n`);
    }
  };

  try {
    await sdk.downloadAsset({ assetSrc, onProgress });
    if (isTTY && wroteLine) stream.write('\n');
    return { status: 'downloaded', modelId };
  } catch (error) {
    if (isTTY && wroteLine) stream.write('\n');
    return { status: 'failed', model, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (typeof sdk.close === 'function') {
      await sdk.close().catch(() => {});
    }
  }
}
