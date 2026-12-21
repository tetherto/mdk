import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { checkoutRoot } from './checkout.js';
import { DEFAULT_TELEMETRY_POLL_INTERVAL_MS } from './worker-telemetry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Package root of the CLI itself — the anchor for finding the MDK checkout. */
const CLI_ROOT = resolve(__dirname, '..', '..');

export interface CatalogEntry {
  /** npm package name — what `mdk.yaml` references when it resolves from the registry. */
  value: string;
  label: string;
  hint: string;
  /**
   * Location inside the MDK checkout, for a package that ships with MDK but is
   * not on npm yet. When the CLI runs from the checkout, the project depends on
   * it via `addFileDependency`: a relative `file:` link to the checkout
   * path (whether that path sits inside the project folder or elsewhere in the
   * monorepo) — never by appending the path to `workspaces`, and never via bare
   * `*` (npm would treat that as a registry range outside a parent workspace).
   * `npm install` links it into `node_modules/<package>`, exactly as it would a
   * published package. No project folder is created for it: `workers/*` and
   * `apps/*` are reserved for packages the user actually owns
   * (`mdk create ...`).
   *
   * Linking (rather than copying) also keeps in-checkout relative resolution
   * working: Node resolves a symlinked package from its real location, so a
   * device mock finds its shared framework and an app finds the deps
   * in its own node_modules.
   */
  repoPath?: string;
  /** What `npm install` fetches when the package is not on npm, e.g. `github:<owner>/<repo>`. */
  source?: string;
}

export interface CatalogApp extends CatalogEntry {
  /** `spec.apps[].mount` to write, when the app's clients call it somewhere other than `/apps/<name>`. */
  mount?: string;
  /**
   * What the operator still has to do before this app does anything, printed
   * once it is installed (`mdk add app`, `mdk onboard`). Only for an app that
   * needs something installing it cannot write — files in the project, a
   * credential — never for a restatement of what the app is.
   */
  setup?: string;
}

export interface CatalogWorker extends CatalogEntry {
  /** Worker-level config the plugin reads, beyond its device list. */
  config?: Record<string, unknown>;
  /**
   * Per-device opts beyond the `host`/`port`/`serial` every seed device gets.
   *
   * One object is handed to both the plugin's `connect()` and the device mock,
   * so it has to satisfy both at once.
   */
  deviceOpts?: Record<string, unknown>;
  /**
   * Boot a device simulator so no hardware is needed: `true` for the
   * conventional `<pkg>/mock/server.js`, or the path of the mock module inside
   * the package when it ships under another name (`mock/cgi-server.js`).
   */
  mock?: boolean | string;
  /**
   * Sweep interval to write into the onboarded `spec.workers[].config`, for a package
   * whose `mdk-contract.json` declares none of its own. Every worker in the catalog
   * today declares one, so no entry sets this — but a package that does not would
   * otherwise be onboarded storing no telemetry, exactly as `mdk add worker` used to
   * leave one. `catalog.test.ts` cross-checks each entry against its real contract.
   */
  telemetryPollIntervalMs?: number;
  /**
   * What the operator still has to do before this worker runs, printed once it
   * is installed — for a worker `mdk.yaml` alone cannot configure.
   */
  setup?: string;
}

/**
 * Worker plugins offered by `mdk onboard`: the in-repo workers, all on the
 * contract-first shape `mdk run` hosts (an `mdk-contract.json` at the package
 * root). An in-repo worker (`repoPath`) is not on npm, so onboard installs it
 * from a clone of the public MDK repo (`MDK_REPO_URL`) at this CLI's release
 * tag (worker-clone.ts), linked into the project with a `file:` dep. A vendor-built worker (`source`) is
 * installed from its own public GitHub repo. Each worker with a mock is seeded
 * with one mock device; `deviceOpts` mirror the worker's documented example.
 */
export const WORKER_CATALOG: CatalogWorker[] = [
  {
    value: '@tetherto/mdk-worker-avalon',
    label: 'mdk-worker-avalon',
    hint: 'Avalon A1346 miner (CGMiner TCP API), with mock',
    repoPath: 'backend/workers/miners/avalon',
    mock: true,
    deviceOpts: { password: 'root', type: 'miner-av-a1346', timeout: 10000 },
  },
  {
    value: '@tetherto/mdk-worker-satec',
    label: 'mdk-worker-satec',
    hint: 'SATEC PM180 power meter (Modbus TCP), with mock',
    repoPath: 'backend/workers/power-meter/satec',
    mock: true,
    deviceOpts: { unitId: 1, timeout: 10000 },
  },
  {
    value: '@tetherto/mdk-worker-abb',
    label: 'mdk-worker-abb',
    hint: 'ABB B23 power meter (Modbus TCP), with mock',
    repoPath: 'backend/workers/power-meter/abb',
    mock: true,
    deviceOpts: { unitId: 0, model: 'b23', timeout: 10000 },
  },
  {
    value: '@tetherto/mdk-worker-schneider',
    label: 'mdk-worker-schneider',
    hint: 'Schneider PM5340 power meter (Modbus TCP), with mock',
    repoPath: 'backend/workers/power-meter/schneider',
    mock: true,
    deviceOpts: { unitId: 1, model: 'pm5340', timeout: 10000 },
  },
  {
    value: '@tetherto/mdk-worker-seneca',
    label: 'mdk-worker-seneca',
    hint: 'Seneca Z-4RTD-2 temperature sensor (Modbus TCP), with mock',
    repoPath: 'backend/workers/temperature/seneca',
    mock: true,
    deviceOpts: { unitId: 0, register: 3, timeout: 5000 },
  },
  {
    value: '@tetherto/mdk-worker-antspace',
    label: 'mdk-worker-antspace',
    hint: 'Antspace HK3 container cooling (HTTP API), with mock',
    repoPath: 'backend/workers/containers/antspace',
    mock: true,
    deviceOpts: { model: 'hk3', timeout: 10000 },
  },
  {
    value: '@tetherto/mdk-worker-bitdeer',
    label: 'mdk-worker-bitdeer',
    hint: 'Bitdeer D40 container (embedded MQTT broker), with mock',
    repoPath: 'backend/workers/containers/bitdeer',
    mock: true,
    // The device's port is the broker the Worker serves; the mock dials it as the D40.
    deviceOpts: { containerId: 'C024_D40', model: 'm56' },
  },
  {
    value: '@tetherto/mdk-worker-f2pool',
    label: 'mdk-worker-f2pool',
    hint: 'F2Pool account stats (HTTP API), with mock',
    repoPath: 'backend/workers/minerpools/f2pool',
    mock: true,
    // The mock only accepts this secret; set F2POOL_API_SECRET for the real API.
    deviceOpts: { accounts: ['mdk-demo'], apiSecret: 'secret-key' },
  },
  // Vendor-built workers: each installs from its own public GitHub repo
  // (`source`), as `mdk add worker` would. These repos belong to third parties
  // (the whatsminer, bitmain-official, sealminer and OCEAN-xyz orgs), not MDK, so
  // onboarding runs `npm install` against code MDK does not control: install
  // scripts are off (ADD_INSTALL_ARGS), and each source is pinned to the commit
  // backend/workers/external-workers.json names, which external-contract-check.yml
  // checks and examples/mvp-site installs. Bump all three together;
  // catalog.test.ts fails while they disagree.
  // None of their contracts sets a sweep interval, so each gets the one
  // `mdk add worker` writes; without it the worker would store no telemetry.
  // Not offered: the SpiderPool, EMCD and Foundry pool workers. Each declares a
  // peer dependency on `@tetherto/mdk`, which is not on npm (so installing one
  // fails the whole `npm install`), and its `connect()` takes a live `pool`
  // object only its own `start…Worker()` builds, which `mdk.yaml` cannot express.
  {
    value: 'whatsminer-mdk-worker',
    label: 'whatsminer-mdk-worker',
    hint: 'Whatsminer miner (API v3), from github.com/whatsminer, with mock',
    source: 'github:whatsminer/whatsminer-mdk-worker#a47fa82020454f9bfa9963ccaaa319b7948e8aa2',
    telemetryPollIntervalMs: DEFAULT_TELEMETRY_POLL_INTERVAL_MS,
    mock: 'mock/api-v3-server.js',
    // As docs/guides/miners/run-whatsminer-worker.md runs it against the mock.
    deviceOpts: { address: '127.0.0.1', apiVersion: '3.0.3', account: 'admin', password: 'super', type: 'miner-wm-m56s' },
  },
  {
    value: 'antminer-mdk-worker',
    label: 'antminer-mdk-worker',
    hint: 'Antminer miner (CGI API), from github.com/bitmain-official, with mock',
    source: 'github:bitmain-official/antminer-mdk-worker#4fd776b4a048a1bc8284ec2eceed82b4631f960c',
    telemetryPollIntervalMs: DEFAULT_TELEMETRY_POLL_INTERVAL_MS,
    mock: 'mock/cgi-server.js',
    // As docs/guides/miners/run-antminer-worker.md runs it against the mock.
    deviceOpts: { address: '127.0.0.1', username: 'root', password: 'test' },
  },
  {
    value: 'sealminer-mdk-worker',
    label: 'sealminer-mdk-worker',
    hint: 'SealMiner miner (CGMiner-style API), from github.com/sealminer, with mock',
    source: 'github:sealminer/sealminer-mdk-worker#63211a12245482cffb2d09f8cbeaa4c6411e51a3',
    telemetryPollIntervalMs: DEFAULT_TELEMETRY_POLL_INTERVAL_MS,
    mock: true,
    // As the package's smoke.config.js runs it against the mock.
    deviceOpts: { address: '127.0.0.1', series: 'A2' },
  },
  {
    value: '@ocean-xyz/ocean-mdk-worker',
    label: 'ocean-mdk-worker',
    hint: 'Ocean.xyz pool account stats (public HTTP API), from github.com/OCEAN-xyz',
    source: 'github:OCEAN-xyz/mdk-wrk-minerpool-ocean#0e7e2def62bc923c6252dc946d4f602aae8bc0b0',
    telemetryPollIntervalMs: DEFAULT_TELEMETRY_POLL_INTERVAL_MS,
    // No mock: the package's mock needs its devDependencies (fastify, yargs),
    // which an install does not bring. The public API needs no credential.
    deviceOpts: { accounts: ['<your Ocean payout address>'] },
    setup: 'set `accounts` under its device in mdk.yaml to your Ocean payout address(es); until then its readings fail.',
  },
];

/**
 * Apps offered by `mdk onboard`. Each lives in its own repo and installs from
 * `source` until it is published, then by package name; `mdk add app
 * github:<owner>/<repo>` installs one from GitHub and still picks up its `mount` here.
 */
export const APP_CATALOG: CatalogApp[] = [
  {
    value: '@tetherto/mdk-app-agent',
    label: 'mdk-app-agent',
    hint: 'auth-gated operator agent chat (sessions, SSE, approvals)',
    source: 'github:tetherto/mdk-app-agent',
    // The UI's agent transport (ui/packages/ui-agent) calls /agent/... at the Gateway root.
    mount: '/',
  },
  {
    value: '@tetherto/mdk-app-operation-center',
    label: 'mdk-app-operation-center',
    hint: 'container layout, power control and heatmaps for one site',
    source: 'github:tetherto/mdk-app-operation-center',
  },
  {
    value: '@tetherto/mdk-app-reporting-tool',
    label: 'mdk-app-reporting-tool',
    hint: 'site and fleet reports from a Gateway plugin and a dashboard UI (needs a site config)',
    source: 'github:tetherto/mdk-app-reporting-tool',
    setup:
      'this app reports on a site you describe to it: write `config/site.json` and `config/hardware-catalogue.json` ' +
      'in this project, on the model of `dev/config/` in its repo (github.com/tetherto/mdk-app-reporting-tool; ' +
      'the installed package does not ship them), and see its README, "Run it on a real site". ' +
      'Until you do, it does not start (ERR_CONFIG_MISSING) and its routes answer 503; the rest of the stack runs.',
  },
];

export function findCatalogWorker(pkg: string): CatalogWorker | undefined {
  return WORKER_CATALOG.find((entry) => entry.value === pkg);
}

/** An `mdk add` source as `parseSource` resolved it, which is all either lookup below needs. */
export interface AddSource {
  kind: 'npm' | 'github';
  installSpec: string;
  packageName?: string;
}

/** The catalog entry a source is, by package name from npm and by repository from GitHub. */
function catalogEntryForSource<T extends CatalogEntry>(
  catalog: T[],
  byName: (pkg: string) => T | undefined,
  source: AddSource,
): T | undefined {
  if (source.kind === 'npm') return source.packageName ? byName(source.packageName) : undefined;
  const repo = (spec: string) => spec.split('#')[0]!.toLowerCase();
  return catalog.find((entry) => entry.source !== undefined && repo(entry.source) === repo(source.installSpec));
}

/**
 * The catalog worker an `mdk add` source is, judged by the source the operator
 * gave, never by the name the installed package claims for itself: a GitHub
 * repo can put any `name` in its package.json, `@tetherto/mdk-worker-bitdeer`
 * included. First-party means an npm spec naming a catalog package (the
 * registry ties that name to its owner), or the exact GitHub source a catalog
 * entry installs from (any `#ref` aside).
 */
export function catalogWorkerForSource(source: AddSource): CatalogWorker | undefined {
  return catalogEntryForSource(WORKER_CATALOG, findCatalogWorker, source);
}

export function findCatalogApp(pkg: string): CatalogApp | undefined {
  return APP_CATALOG.find((entry) => entry.value === pkg);
}

/** The catalog app an `mdk add app` source is, on the same terms as `catalogWorkerForSource`. */
export function catalogAppForSource(source: AddSource): CatalogApp | undefined {
  return catalogEntryForSource(APP_CATALOG, findCatalogApp, source);
}

/**
 * Absolute path to `repoPath` in the MDK checkout the CLI runs from (only the
 * `<root>/packages/cli` layout counts, see `checkoutRoot`). Returns null when
 * the CLI is installed standalone from npm, where there is no checkout to point at.
 */
function findInCheckout(repoPath: string): string | null {
  const root = checkoutRoot(CLI_ROOT);
  if (!root) return null;
  const candidate = join(root, repoPath);
  return existsSync(join(candidate, 'package.json')) ? candidate : null;
}

export interface ResolvedCatalogPackage {
  /** npm package name — what `mdk.yaml` references and what lands in node_modules. */
  packageName: string;
  /** True when the package is linked from the checkout rather than the registry. */
  bundled: boolean;
  /** Set when the entry wanted the checkout but the CLI is running standalone. */
  unavailable?: boolean;
  /** Absolute checkout path — present when bundled and resolvable. */
  checkoutDir?: string;
}

/**
 * Decides how a selected catalog entry (worker or app) should be
 * installed. A bundled package is path-backed with a relative `file:` dep to
 * its checkout directory; everything else is installed from the registry.
 */
export function resolveCatalogPackage(entry: CatalogEntry): ResolvedCatalogPackage {
  const packageName = entry.value;
  if (!entry.repoPath) return { packageName, bundled: false };

  const dir = findInCheckout(entry.repoPath);
  if (dir) return { packageName, bundled: true, checkoutDir: dir };
  return { packageName, bundled: false, unavailable: true };
}
