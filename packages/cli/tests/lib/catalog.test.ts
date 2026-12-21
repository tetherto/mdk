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
import { placeholderDeviceOpts } from '../../src/lib/spec.js';
import { missingDeviceOptKeys, readExampleConfig } from '../../src/lib/worker-example-config.js';
import { INSTALL_SPEC_RE } from '../../src/lib/npm.js';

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

  const root = resolve(__dirname, '..', '..', '..', '..');
  const inRepo = WORKER_CATALOG.filter((entry) => entry.repoPath);
  const vendor = WORKER_CATALOG.filter((entry) => !entry.repoPath);

  // `mdk run` warns about device options the package's smoke.config.js sets
  // and the entry does not: a seed that trips it greets every new project
  // with a warning about the spec onboard just wrote.
  // A seed sets `timeout` only to satisfy that check, so it must be the
  // Worker's own default: a different value would quietly override it.
  it.each(inRepo.filter((entry) => entry.deviceOpts?.timeout !== undefined).map((entry) => [entry.label, entry] as const))(
    '%s: the seeded timeout is the default its README documents',
    (_label, entry) => {
      const readme = readFileSync(join(root, entry.repoPath!, 'README.md'), 'utf8');
      const row = /^\|\s*`timeout`\s*\|.*?Defaults to `(\d+)`/m.exec(readme);
      expect(row, 'README documents a timeout default').not.toBeNull();
      expect(entry.deviceOpts!.timeout).toBe(Number(row![1]));
      // The code constant too, where the Worker names one (others hand `timeout`
      // to their protocol client, so the README is their only statement of it).
      const device = join(root, entry.repoPath!, 'src', 'device.js');
      const constant = existsSync(device) ? /^const DEFAULT_TIMEOUT_MS = (\d+)/m.exec(readFileSync(device, 'utf8')) : null;
      if (constant) expect(entry.deviceOpts!.timeout, 'src/device.js DEFAULT_TIMEOUT_MS').toBe(Number(constant[1]));
    },
  );

  it.each(inRepo.map((entry) => [entry.label, entry] as const))(
    '%s: the onboard seed sets every device option its smoke.config.js names',
    (_label, entry) => {
      const packageDir = join(root, entry.repoPath!);
      // The comparison reads a missing or failing example as "no keys", which
      // would pass vacuously: the example must load and name options first.
      const example = readExampleConfig(packageDir);
      expect(example.ok ? '' : example.error, 'smoke.config.js setup() must succeed').toBe('');
      expect(example.ok && Object.keys(example.config).length, 'smoke.config.js must name device options').toBeGreaterThan(0);
      const opts = { ...placeholderDeviceOpts(entry.label, 10000), ...entry.deviceOpts };
      expect(missingDeviceOptKeys(packageDir, { devices: [{ opts }] })).toEqual([]);
    },
    30_000,
  );

  /** `github:org/repo#ref` (or `git+https://github.com/org/repo.git#ref`) as a lowercased repo and its ref. */
  const parseGitSpec = (spec: string) => {
    const [repo, ref] = spec.split('#');
    const name = repo!
      .replace(/^github:/, '')
      .replace(/^git\+https:\/\/github\.com\//, '')
      .replace(/^https:\/\/github\.com\//, '')
      .replace(/\.git$/, '')
      .toLowerCase();
    return { repo: name, ref };
  };
  const manifest = JSON.parse(readFileSync(join(root, 'backend', 'workers', 'external-workers.json'), 'utf8')) as Array<{
    name: string;
    repoUrl: string;
    ref: string;
  }>;
  const mvpSiteDeps = (
    JSON.parse(readFileSync(join(root, 'examples', 'mvp-site', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    }
  ).dependencies;
  /** The examples/mvp-site dependency that installs the same repo as `entry`: its key and its spec. */
  const mvpSiteDep = (entry: CatalogWorker) =>
    Object.entries(mvpSiteDeps).find(([, spec]) => parseGitSpec(spec).repo === parseGitSpec(entry.source!).repo);

  // Every in-repo worker has to be something `mdk run` can host: a
  // contract-first package in the checkout, with the mock `mock: true` boots.
  // The checkout has the public tetherto/mdk layout and onboarding clones the
  // tag of this CLI's version, which is cut from this tree, so the same
  // `repoPath` resolves in the clone onboarding links from.
  it('points each in-repo worker at a contract-first package with a mock in the checkout', () => {
    expect(inRepo.length).toBeGreaterThan(0);
    for (const entry of inRepo) {
      const dir = join(root, entry.repoPath!);
      expect(existsSync(join(dir, 'mdk-contract.json')), `${entry.value} contract`).toBe(true);
      expect(existsSync(join(dir, 'mock', 'server.js')), `${entry.value} mock`).toBe(true);
      expect(resolveCatalogPackage(entry)).toMatchObject({ packageName: entry.value, bundled: true });
    }
  });

  // A vendor-built worker installs from its own GitHub repo, and the source has to be
  // a spec `installPackages` accepts or onboarding refuses to install it.
  it('installs each vendor-built worker from its own public GitHub repo', () => {
    expect(vendor.map((entry) => entry.value)).toEqual([
      'whatsminer-mdk-worker',
      'antminer-mdk-worker',
      'sealminer-mdk-worker',
      '@ocean-xyz/ocean-mdk-worker',
    ]);
    for (const entry of vendor) {
      // Pinned to a full commit: a vendor repo is third-party, so its default branch is not trusted.
      expect(entry.source, entry.value).toMatch(/^github:[\w.-]+\/[\w.-]+#[0-9a-f]{40}$/);
      expect(INSTALL_SPEC_RE.test(entry.source!), entry.value).toBe(true);
      // A vendor-built worker is offered with a mock, a seeded device or a setup note — never none of them.
      expect(Boolean(entry.mock || entry.deviceOpts || entry.setup), entry.value).toBe(true);
    }
  });

  // One commit per vendor-built worker: the one external-contract-check.yml checks
  // (backend/workers/external-workers.json) and examples/mvp-site installs.
  it('pins each vendor-built worker to the commit the contract check and examples/mvp-site use', () => {
    for (const entry of vendor) {
      const { repo, ref } = parseGitSpec(entry.source!);
      const listed = manifest.find((m) => parseGitSpec(m.repoUrl).repo === repo);
      expect(listed, `${entry.value}: not in backend/workers/external-workers.json`).toBeDefined();
      expect(ref, `${entry.value}: ref differs from external-workers.json`).toBe(listed!.ref);
      const dep = mvpSiteDep(entry);
      expect(dep, `${entry.value}: not a dependency of examples/mvp-site`).toBeDefined();
      expect(parseGitSpec(dep![1]).ref, `${entry.value}: ref differs from examples/mvp-site`).toBe(ref);
    }
  });

  // The monorepo installs the vendor-built workers (examples/mvp-site, a root
  // workspace), so their real name, contract and mock module can be checked
  // against the catalog entry. Missing means the install is incomplete, not
  // that there is nothing to check.
  it('names the package and mock module each vendor-built worker really ships', () => {
    for (const entry of vendor) {
      // Found by the dependency key mvp-site installs it under, which can differ
      // from both the repo name and the package name (Ocean's is an alias).
      const dir = join(root, 'node_modules', mvpSiteDep(entry)![0]);
      expect(existsSync(join(dir, 'package.json')), `${entry.value}: not installed at ${dir}; run npm ci`).toBe(true);
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string };
      expect(pkg.name, `${entry.value}: package name`).toBe(entry.value);
      expect(existsSync(join(dir, 'mdk-contract.json')), `${entry.value} contract`).toBe(true);
      if (entry.mock) {
        const mock = typeof entry.mock === 'string' ? entry.mock : join('mock', 'server.js');
        expect(existsSync(join(dir, mock)), `${entry.value} ${mock}`).toBe(true);
      }
    }
  });

  // An onboarded worker that polls nothing registers and reports healthy, and only
  // the first snapshot/aggregate read says otherwise. Every in-repo contract sets its
  // own interval today; no vendor contract does, so those entries carry one — this
  // fails the day an entry relies on a contract that sets none, rather than letting
  // `mdk onboard` write a silent worker.
  it('gives every worker a sweep interval, from its contract or from the entry', () => {
    for (const entry of WORKER_CATALOG) {
      const contract = entry.repoPath
        ? JSON.parse(readFileSync(join(root, entry.repoPath, 'mdk-contract.json'), 'utf8'))
        : {};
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
    // A vendor-built worker is the catalog's when it comes from the repo the entry names, at any ref.
    expect(catalogWorkerForSource({ kind: 'github', installSpec: 'github:whatsminer/whatsminer-mdk-worker#a47fa82' })?.value).toBe('whatsminer-mdk-worker');
    expect(catalogWorkerForSource({ kind: 'github', installSpec: 'github:evil/whatsminer-mdk-worker', packageName: 'whatsminer-mdk-worker' })).toBeUndefined();
  });
});

describe('catalogAppForSource', () => {
  const REPORTING = '@tetherto/mdk-app-reporting-tool';

  it('matches an npm spec by package name and a GitHub source by repository', async () => {
    const { catalogAppForSource } = await import('../../src/lib/catalog.js');
    expect(catalogAppForSource({ kind: 'npm', installSpec: REPORTING, packageName: REPORTING })?.value).toBe(REPORTING);
    expect(catalogAppForSource({ kind: 'github', installSpec: 'github:tetherto/mdk-app-reporting-tool' })?.value).toBe(REPORTING);
    // The ref is the operator's choice of build, not a different app.
    expect(catalogAppForSource({ kind: 'github', installSpec: 'github:tetherto/mdk-app-reporting-tool#v0.2.0' })?.value).toBe(REPORTING);
  });

  it('refuses a look-alike, whatever name the package claims', async () => {
    const { catalogAppForSource } = await import('../../src/lib/catalog.js');
    expect(catalogAppForSource({ kind: 'npm', installSpec: '@evil/mdk-app-reporting-tool', packageName: '@evil/mdk-app-reporting-tool' })).toBeUndefined();
    expect(catalogAppForSource({ kind: 'github', installSpec: 'github:evil/mdk-app-reporting-tool', packageName: REPORTING })).toBeUndefined();
  });

  // The app's own files are the operator's to write, and nothing in `mdk add
  // app` creates them: without this note its next step is "Run it: mdk run",
  // which used to stop the whole stack.
  it('tells the operator that the reporting tool needs a site config', () => {
    const entry = findCatalogApp(REPORTING);
    expect(entry?.setup).toContain('config/site.json');
    expect(entry?.setup).toContain('config/hardware-catalogue.json');
  });
});
