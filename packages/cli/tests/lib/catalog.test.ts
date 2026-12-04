import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_CATALOG,
  WORKER_CATALOG,
  findCatalogApp,
  findCatalogWorker,
  resolveCatalogPackage,
  type CatalogWorker,
} from '../../src/lib/catalog.js';
import { storesTelemetry } from '../../src/lib/worker-telemetry.js';

describe('findCatalogWorker', () => {
  it('finds a catalog worker by its package value', () => {
    const [first] = WORKER_CATALOG;
    expect(findCatalogWorker(first.value)).toBe(first);
  });

  it('returns undefined for an unknown package', () => {
    expect(findCatalogWorker('@nope/not-a-worker')).toBeUndefined();
  });
});

describe('resolveCatalogPackage', () => {
  it('resolves a plain (non-bundled) entry with no repoPath as not bundled', () => {
    const entry: CatalogWorker = {
      value: '@org/mdk-worker-stub',
      label: 'mdk-worker-stub',
      hint: 'stub — not published',
    };
    const resolved = resolveCatalogPackage(entry);
    expect(resolved.bundled).toBe(false);
    expect(resolved.unavailable).toBeUndefined();
    expect(resolved.packageName).toBe(entry.value);
  });

  it('resolves the shipped apps from the registry', () => {
    for (const pkg of ['@tetherto/mdk-app-agent', '@tetherto/mdk-app-operation-center', '@tetherto/mdk-app-reporting-tool']) {
      const entry = findCatalogApp(pkg);
      expect(entry).toBeDefined();
      expect(resolveCatalogPackage(entry!)).toEqual({ packageName: pkg, bundled: false });
    }
  });

  it('findCatalogApp returns undefined for an unknown package', () => {
    expect(findCatalogApp('@nope/not-a-plugin')).toBeUndefined();
  });

  it('marks an entry unavailable when its repoPath does not exist in the checkout', () => {
    const entry: CatalogWorker = {
      value: '@tetherto/mdk-worker-nonexistent',
      label: 'mdk-worker-nonexistent',
      hint: 'test fixture',
      repoPath: 'does/not/exist/anywhere',
    };
    const resolved = resolveCatalogPackage(entry);
    expect(resolved.bundled).toBe(false);
    expect(resolved.unavailable).toBe(true);
    expect(resolved.packageName).toBe(entry.value);
  });
});

describe('catalog contents', () => {
  it('exposes non-empty, well-formed worker and app catalogs', () => {
    expect(WORKER_CATALOG.length).toBeGreaterThan(0);
    expect(APP_CATALOG.length).toBeGreaterThan(0);
    for (const entry of [...WORKER_CATALOG, ...APP_CATALOG]) {
      expect(entry.value).toBeTruthy();
      expect(entry.label).toBeTruthy();
      expect(entry.hint).toBeTruthy();
    }
  });

  // Every offered worker has to be something `mdk run` can host: a
  // contract-first package in the checkout, with the mock `mock: true` boots.
  it('points each worker at a contract-first package with a mock in the checkout', () => {
    const root = resolve(__dirname, '..', '..', '..', '..');
    for (const entry of WORKER_CATALOG) {
      expect(entry.repoPath, entry.value).toBeTruthy();
      const dir = join(root, entry.repoPath!);
      expect(existsSync(join(dir, 'mdk-contract.json')), `${entry.value} contract`).toBe(true);
      expect(existsSync(join(dir, 'mock', 'server.js')), `${entry.value} mock`).toBe(true);
      expect(resolveCatalogPackage(entry)).toMatchObject({ packageName: entry.value, bundled: true });
    }
  });

  // An onboarded worker that polls nothing registers and reports healthy, and only
  // the first snapshot/aggregate read says otherwise. Every catalog contract sets its
  // own interval today, so no entry needs the override — this fails the day one does
  // not, rather than letting `mdk onboard` write a silent worker.
  it('gives every worker a sweep interval, from its contract or from the entry', () => {
    const root = resolve(__dirname, '..', '..', '..', '..');
    for (const entry of WORKER_CATALOG) {
      const contract = JSON.parse(readFileSync(join(root, entry.repoPath!, 'mdk-contract.json'), 'utf8'));
      expect(
        storesTelemetry(contract.telemetryPollIntervalMs, { telemetryPollIntervalMs: entry.telemetryPollIntervalMs }),
        `${entry.value}: contract sets no telemetryPollIntervalMs, so the catalog entry must`,
      ).toBe(true);
    }
  });
});

describe('catalogWorkerForSource', () => {
  it('judges first-party by the source given, never by the name a package claims', async () => {
    const { catalogWorkerForSource } = await import('../../src/lib/catalog.js');
    expect(catalogWorkerForSource({ kind: 'npm', installSpec: '@tetherto/mdk-worker-bitdeer', packageName: '@tetherto/mdk-worker-bitdeer' })?.value).toBe('@tetherto/mdk-worker-bitdeer');
    expect(catalogWorkerForSource({ kind: 'npm', installSpec: '@evil/mdk-worker-bitdeer', packageName: '@evil/mdk-worker-bitdeer' })).toBeUndefined();
    // A GitHub source names no package up front; whatever it installs as, it is not the catalog's.
    expect(catalogWorkerForSource({ kind: 'github', installSpec: 'github:evil/rig', packageName: '@tetherto/mdk-worker-bitdeer' })).toBeUndefined();
  });
});
