import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { checkoutRoot } from './checkout.js';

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
}

/**
 * Worker plugins offered by `mdk onboard`: the in-repo workers, all on the
 * contract-first shape `mdk run` hosts (an `mdk-contract.json` at the package
 * root). Each is linked from the checkout via `repoPath` and seeded with one
 * mock device; `deviceOpts` mirror the worker README's `mdk.yaml` example.
 */
export const WORKER_CATALOG: CatalogWorker[] = [
  {
    value: '@tetherto/mdk-worker-avalon',
    label: 'mdk-worker-avalon',
    hint: 'Avalon A1346 miner (CGMiner TCP API), with mock',
    repoPath: 'backend/workers/miners/avalon',
    mock: true,
    deviceOpts: { password: 'root', type: 'miner-av-a1346' },
  },
  {
    value: '@tetherto/mdk-worker-satec',
    label: 'mdk-worker-satec',
    hint: 'SATEC PM180 power meter (Modbus TCP), with mock',
    repoPath: 'backend/workers/power-meter/satec',
    mock: true,
    deviceOpts: { unitId: 1 },
  },
  {
    value: '@tetherto/mdk-worker-abb',
    label: 'mdk-worker-abb',
    hint: 'ABB B23 power meter (Modbus TCP), with mock',
    repoPath: 'backend/workers/power-meter/abb',
    mock: true,
    deviceOpts: { unitId: 0, model: 'b23' },
  },
  {
    value: '@tetherto/mdk-worker-schneider',
    label: 'mdk-worker-schneider',
    hint: 'Schneider PM5340 power meter (Modbus TCP), with mock',
    repoPath: 'backend/workers/power-meter/schneider',
    mock: true,
    deviceOpts: { unitId: 1, model: 'pm5340' },
  },
  {
    value: '@tetherto/mdk-worker-seneca',
    label: 'mdk-worker-seneca',
    hint: 'Seneca Z-4RTD-2 temperature sensor (Modbus TCP), with mock',
    repoPath: 'backend/workers/temperature/seneca',
    mock: true,
    deviceOpts: { unitId: 0, register: 3 },
  },
  {
    value: '@tetherto/mdk-worker-antspace',
    label: 'mdk-worker-antspace',
    hint: 'Antspace HK3 container cooling (HTTP API), with mock',
    repoPath: 'backend/workers/containers/antspace',
    mock: true,
    deviceOpts: { model: 'hk3' },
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
    hint: 'site and fleet reports from a Gateway plugin and a dashboard UI',
    source: 'github:tetherto/mdk-app-reporting-tool',
  },
];

export function findCatalogWorker(pkg: string): CatalogWorker | undefined {
  return WORKER_CATALOG.find((entry) => entry.value === pkg);
}

/**
 * The catalog worker an `mdk add` source is, judged by the source the operator
 * gave, never by the name the installed package claims for itself: a GitHub
 * repo can put any `name` in its package.json, `@tetherto/mdk-worker-bitdeer`
 * included. First-party means an npm spec naming a catalog package (the
 * registry ties that name to its owner), or the exact GitHub source a catalog
 * entry installs from (any `#ref` aside).
 */
export function catalogWorkerForSource(source: { kind: 'npm' | 'github'; installSpec: string; packageName?: string }): CatalogWorker | undefined {
  if (source.kind === 'npm') return source.packageName ? findCatalogWorker(source.packageName) : undefined;
  const repo = (spec: string) => spec.split('#')[0]!.toLowerCase();
  return WORKER_CATALOG.find((entry) => entry.source !== undefined && repo(entry.source) === repo(source.installSpec));
}

export function findCatalogApp(pkg: string): CatalogApp | undefined {
  return APP_CATALOG.find((entry) => entry.value === pkg);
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
