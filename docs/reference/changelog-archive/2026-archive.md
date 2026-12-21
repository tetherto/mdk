# Changelog archive 2026

## v0.0.1

The first release labels used a pre-SemVer `V-0.0.x-beta` scheme. These were realigned to SemVer
(0.0.2 -> v0.2.0, 0.0.3 -> v0.3.0); see CHANGELOG.md for the current entries.

## v0.2.0

MDK v0.2.0 is a major architectural overhaul release. The monorepo has been restructured into three fully federated domains (`backend/core`, `backend/workers`, `ui`), the Worker layer has been promoted to a first-class package with a formal protocol contract, the UI state layer has been rewritten around Zustand and React 19, and a new agent-first CLI and MCP endpoint land as net-new additions.

### Breaking changes

#### Node.js minimum version bumped to `>=24`

All packages now require Node.js 24+. The previous minimum was Node.js 20.

#### Monorepo directory layout restructured

| 0.0.1 path | 0.2.0 path |
|---|---|
| `core/` | `backend/core/` |
| `ui-client/` | `ui/` |
| `core/packages/miners/` | `backend/workers/miners/` |
| `core/packages/containers/` | `backend/workers/containers/` |
| `core/packages/powermeters/` | `backend/workers/power-meter/` |
| `core/packages/sensors/` | `backend/workers/temperature/` |
| `core/packages/minerpools/` | `backend/workers/minerpools/` |
| `core/packages/mdk/ork/` | `backend/core/ork/` |
| `core/packages/mdk/app-node/` | `backend/core/app-node/` |

Workers are no longer nested inside `core/packages/`. They live in a standalone `backend/workers/` domain
with their own install and test lifecycle.

#### `LIB_TYPES` path constants updated

Worker type identifiers changed:

| 0.0.1 | 0.2.0 |
|---|---|
| `'mdk/ork'` | `'core/ork'` |
| `'mdk/app-node'` | `'core/app-node'` |

Worker-specific paths follow the new `'workers/<category>/<provider>'` pattern (e.g. `'workers/miners/antminer'`, `'workers/containers/bitdeer'`).

#### UI package manager switched from pnpm to npm

`pnpm-lock.yaml` has been replaced by `package-lock.json`. All `catalog:` dependency references have been removed and replaced with explicit version ranges. The workspace root package name changed from `@tetherto/mdk-core-ui` to `mdk-ui`.

#### UI package structure replaced

The `packages/core` and `packages/foundation` packages have been removed and replaced by four new packages:

| Removed (0.0.1) | Replacement (0.2.0) |
|---|---|
| `packages/core` (monolithic component lib) | `@tetherto/mdk-react-devkit` |
| `packages/foundation` (domain components) | `@tetherto/mdk-react-devkit` (foundation/) |
| — | `@tetherto/mdk-ui-core` (framework-agnostic state) |
| — | `@tetherto/mdk-react-adapter` (React bindings) |
| — | `@tetherto/mdk-ui-cli` (`mdk-ui` CLI) |

#### State management migrated from Redux Toolkit to Zustand

Redux slices (`auth`, `notification`, `actions`, `devices`, `timezone`) have been removed and replaced by Zustand vanilla stores in `@tetherto/mdk-ui-core`.

#### React upgraded from 18 to 19

All UI packages now target React 19.

#### Core MDK API replaced

`core/lib/mdk.js` (exporting `initType`, `startApi`, `initialize`) is replaced by `backend/core/mdk/index.js` with an explicit async API:

```js
// 0.0.1
const { initType, startApi } = require('@tetherto/mdk-core')
await startApi(port)
await initType(MyMinerClass, rack)

// 0.2.0
const { getOrk, startWorker, startAppNode, waitForDiscovery } = require('@tetherto/mdk-core/mdk')
const ork = await getOrk()
await startWorker(MyMinerClass, { ork, rack })
await startAppNode({ ork, port: 3000 })
await waitForDiscovery(ork)
```

### Added

#### Federated root orchestrator

A new root `package.json` wires all three domains with unified scripts that fan out to each domain:

```bash
npm run setup       # install all domains
npm run build       # build all domains
npm run test        # test all domains
npm run lint        # lint all domains
npm run typecheck   # typecheck all domains
npm run ci          # CI-mode (lockfile-faithful) install
npm run clean       # tear down artifacts and node_modules
npm run link-check  # validate all markdown links
```

Per-domain variants available as `:ui`, `:core`, `:workers` suffixes.

#### Backend: Orchestration Kernel (`backend/core/ork/`)

Full rewrite of the ORK as a structured `OrkManager` class with discrete internal modules:

| Module | Responsibility |
|---|---|
| `discovery/dht-listener` | Joins Hyperswarm DHT; finds Workers by topic key |
| `transport/hrpc-gateway` | Opens HRPC channels to each discovered Worker |
| `transport/ipc-gateway` | UNIX socket gateway for app-node consumers |
| `transport/worker-channel` | Per-Worker channel management |
| `modules/worker-registry` | Strict device-to-Worker ownership mapping |
| `modules/telemetry-collector` | Pull-only telemetry collection |
| `modules/command-dispatcher` | Routes commands by `deviceId` to the correct Worker |
| `modules/health-monitor` | Tracks Worker and device health states |
| `modules/scheduler` | Coordinates pull intervals to prevent overload |
| `protocol/envelope` | Binary envelope codec (`serialize` / `deserialize`) |
| `protocol/actions` | Canonical action catalogue |
| `protocol/schemas` | Hyperschema-based envelope validation |
| `storage/stores` | Persistent registry between restarts |
| `storage/wal` | Write-ahead log for command state |

#### Backend: new MDK API (`backend/core/mdk/index.js`)

| Export | Description |
|---|---|
| `getOrk(opts)` | Initialize and return an `OrkManager`; reads DHT topic from `DEFAULT_TOPIC_FILE` by default |
| `startOrk(opts)` | Explicit ORKstartup (backward-compatible form) |
| `startWorker(ManagerClass, opts)` | Start a Worker; auto-generates and persists DHT topic; loads `mdk-contract.json` |
| `startAppNode(opts)` | Start the app-node HTTP server programmatically with config-file bootstrapping |
| `waitForDiscovery(ork, timeout)` | Poll until at least one Worker reaches `READY` state |
| `startServices(config)` | Orchestrate multiple services via PM2 or Docker |
| `DEFAULT_TOPIC_FILE` | Well-known path for the persisted DHT topic |
| `DEFAULT_IPC_SOCK` | Well-known UNIX socket path for ORK ↔ app-node IPC |

#### Backend: services module (`backend/core/mdk/services.js`)

`startServices(config)` supports two runtimes:

- **PM2** — generates `ecosystem.config.js` with optional auto-start
- **Docker** — generates `docker-compose.generated.yml` (Compose v3.8) with volume mounts and environment injection

Config shape:
```js
{
  runtime: 'pm2' | 'docker',
  env: 'development' | 'production',
  services: [
    { kind: 'app-node', name, port },
    { kind: 'worker', name, worker, type, rack }
  ],
  shouldAutoStart: boolean,
  image?: string   // docker only
}
```

#### Backend: MDK Worker adapter (`backend/workers/base/lib/mdk-worker-adapter.js`)

New `MDKWorkerAdapter` class manages every Worker's Hyperswarm RPC server and DHT peer discovery:

- Listens on the `'mdk'` protocol channel
- Routes telemetry pull and command requests via `handleRequest(envelope)`
- Manages persistent DHT/RPC keypairs in Hyperbee (`_getOrCreateSeed()`)
- `start()` / `stop()` / `getPublicKey()` / `_joinDiscoveryTopic()`

#### Backend: Worker contract system (`mdk-contract.json`)

Every Worker now ships a machine-readable `mdk-contract.json` declaring its full surface:

| Section | What it declares |
|---|---|
| `metadata` | Provider, deviceFamily, brand, modelsSupported, overview |
| `devices` | Device instance descriptors |
| `capabilities.telemetry` | Named metrics with units (hashrate_rt/avg, power, temperature, fan speeds, uptime, shares, efficiency, power_mode) |
| `capabilities.commands` | Named commands with input constraints (reboot, setPowerMode, setLED, setupPools, setPowerPct, registerThing, updateThing, forgetThings) |
| `capabilities.config` | Configuration schema |
| `capabilities.health` | States, alerts, and troubleshooting entries |
| `capabilities.errors` | Error catalogue |

A JSON Schema for validating contracts ships at `backend/workers/base/mdk-contract.schema.json`.

#### Backend: new Worker packages

Workers promoted to `backend/workers/` with `base` templates for each category:

| Category | Workers |
|---|---|
| `miners/` | antminer (S19XP, S19XPH, S21, S21PRO), avalon, whatsminer (M56S) |
| `containers/` | antspace, bitdeer, microbt |
| `minerpools/` | ocean, f2pool |
| `power-meter/` | abb, satec, schneider, **electricity** (new) |
| `temperature/` | seneca |

Each Worker ships: `mdk-contract.json`, `README.md`, `USAGE.md` (where applicable), `examples/`, and a mock server.

New `base` templates added per category: `miners/base`, `containers/base`, `minerpools/base`, `power-meter/base`, `temperature/base`, and the universal `base/`.

#### Backend: `electricity` power meter (new)

New `power-meter/electricity` Worker for electricity utility data sources.

#### Backend: App-Node improvements

- Fleet aggregation: computes site-level hashrate, average temperature, and cross-rack efficiency
- **MCP (Model Context Protocol) server endpoint** — AI agents can query fleet state and issue commands
- `setup-config.sh` — one-shot config file bootstrapping for first-run deployments
- Comprehensive test suite: unit tests for all handlers, routes, and lib utilities; integration tests for HTTP API and WebSocket

#### Backend: config bootstrapping

- `ensureConfigFromExamples(packageDir)` — auto-copies `.example` config files to runtime locations on first start
- `findRepoRoot()` — resolves monorepo root from any nested package path

#### UI: `@tetherto/mdk-ui-core` (new package)

Framework-agnostic, pure TypeScript state layer:

- **Zustand vanilla stores**: `authStore`, `devicesStore`, `notificationStore`, `timezoneStore`, `actionsStore`
- `TanStack QueryClient` factory with environment-aware base URL resolution
- Entry points: `.` (main), `./store`, `./query`, `./types`, `./stores.json` (machine-readable registry)

#### UI: `@tetherto/mdk-react-adapter` (new package)

React bindings for `mdk-ui-core`:

- `<MdkProvider>` — top-level React context wrapper
- Hooks: `useAuth()`, `useDevices()`, `useNotifications()`, `useTimezone()`, `useActions()`
- Re-exports `useQuery` and `useMutation` from TanStack Query v5
- Entry points: `.`, `./hooks`, `./provider`, `./hooks.json`

#### UI: `@tetherto/mdk-react-devkit` (new package)

Full React component library replacing `packages/core` and `packages/foundation`:

**Core UI primitives** (`src/core/`): accordion, alert, avatar, button, checkbox, dialog, input, label, multi-level-select, separator, skeleton, slider, spinner, switch, tabs, Toast, and more.

**Domain components** (`src/foundation/`): active-incidents-card, alarm, alerts, chart-wrapper, container, dashboard, device-explorer; financial report widgets (hash-balance, cost, EBITDA, energy-balance, subsidy-fee, efficiency); explorer views for Bitdeer, Bitmain, Bitmain Immersion, MicroBT; line-chart-card, pool-details, pool-manager, reporting-tool, settings, stats-export, timeline-chart, widget-top-row.

**New interactive visualization dependencies**:
- `react-selecto@1.26.3` — drag-to-select across chart elements
- `react-zoom-pan-pinch@4.0.3` — zoom/pan/pinch for dashboards and charts

Entry points: `.`, `./core`, `./foundation`, `./domain`, `./feature`, `./registry.json`, `./blueprints.json`, `./styles.css`, `./tokens.scss`.

#### UI: `@tetherto/mdk-ui-cli` (`mdk-ui`) (new package)

Agent-first CLI for the UI toolkit:

- Binary: `mdk-ui`
- Built with `commander@12.1.0`
- Commands: registry discovery, doc/example fetching, page scaffolding, typecheck helpers
- Ships `dist/cli-manifest.json` for tooling discovery

#### UI: new scripts

| Script | What it does |
|---|---|
| `build:registry` | Generates `registry.json` (component metadata for agent consumption) |
| `check:agent-ready` | Validates workspace compliance with the agent-ready contract |
| `api:surface` | Generates the public API surface documentation |
| `lint:scss` | Dedicated SCSS linting via Stylelint |

#### UI: new dev dependencies

- `stylelint@^17.11.1` — CSS/SCSS linting
- `typedoc@^0.28.19` — API documentation generation
- `zod@^3.24.0` — runtime schema validation
- `@tetherto/mdk-ui-cli@*` — MDK UI CLI tooling
- `vite@^7.3.2`

#### UI: agent-first docs

- `ui/AGENTS.md` — contract overview and quick recipe for LLM consumers
- `ui/docs/AGENT_FIRST.md` — manifests, blueprints, registry, and `mdk-ui-shell` end-to-end recipe

#### Documentation (`docs/`)

New root-level `docs/` directory with role-based navigation:

| Section | Contents |
|---|---|
| `docs/concepts/` | `about.md`, `architecture.md`, `terminology.md`, `deployment-topologies.md` |
| `docs/tutorials/` | `get-started/` — three-rung onboarding (observe → interact → build) |
| `docs/reference/` | `release-notes/`, `maintainers/` |
| `backend/workers/docs/` | `architecture.md`, `install-pattern.md`, `agent-ready.md`, `supported-hardware.md`, `catalogue.json`, `workers-manifest.yaml`, `orchestrator.md` |

#### CI/CD

- Replaced separate `ui.yaml` + `core.yaml` workflows with a unified `ci.yml`
- Added `link-check.yml` workflow
- Added composite actions: `node-setup-cache` and `node-restore-cache` for faster CI installs
- Moved `audit-ci.jsonc` to `.github/scripts/`

#### Repo-level additions

- Root `.gitignore`
- `CHANGELOG.md` in project root
- `linkinator.config.json` for markdown link validation (`npm run link-check`)
- `.claude/settings.local.json`: Claude Code project settings

### Changed

#### Backend

- `initialize()` path resolution updated for new monorepo nesting depth
- Root `core/package.json` simplified — external runtime dependencies moved to individual sub-package
manifests; only `standard@17.1.0` remains as a root dev dependency
- Test and install lifecycle managed via `install-packages.sh` and `test-packages.sh` workspace shell scripts

#### UI

- Package manager: pnpm → npm (engine constraint: `npm >=11.0.0`)
- Node.js engine constraint: `node >=20.0.0` → `node >=24.0.0`
- Demo app renamed from `mdk-demo-ui` to `mdk-catalog-ui` (scripts updated: `build:demo` → `build:catalog`, `dev:demo` → `dev:catalog`, `preview:demo` → `preview:catalog`)
- `turbo` upgraded from catalog pin to `^2.9.14`
- `eslint` upgraded to `^9.39.2`; `@antfu/eslint-config` to `^6.7.3`

### Removed

- `core/` top-level directory (replaced by `backend/core/`)
- `ui-client/` top-level directory (replaced by `ui/`)
- `core/packages/` Worker packages (promoted to `backend/workers/`)
- `core/packages/mdk/ork/` and `core/packages/mdk/app-node/` (promoted to `backend/core/ork/` and `backend/core/app-node/`)
- `core/packages/mdk/mock-control-service/` (functionality absorbed into `backend/core/examples/`)
- `RELEASE_NOTES/` root directory (release notes moved to `docs/reference/release-notes/`)
- `scripts/` root directory (CI scripts moved to `.github/scripts/`)
- `.github/actions/setup-runtime/` (replaced by `node-setup-cache` + `node-restore-cache`)
- `ui-client/docs/COVERAGE.md`, `BUILD_SYSTEM.md`, `BUILD_SCRIPTS.md`, `WATCH_MODE_GUIDE.md`, `SCSS_SETUP.md` (consolidated into `ui/docs/BUILD.md` and `ui/docs/STYLING.md`)
- `ui-client/pnpm-lock.yaml` and `pnpm-workspace.yaml` (pnpm removed)
- `ui-client/packages/core` and `packages/foundation` (replaced by new package split)

## v0.3.0

### Overview

MDK v0.3.0 focuses on extensibility, multi-host deployments, and a richer UI data layer. The headline additions are:

- A formal plugin system for App Node routes (`@tetherto/mdk-plugins`)
- A local-discovery mode that bypasses DHT for same-machine setups
- An HRPC client transport for cross-host App Node connections
- A unified lifecycle API (`onShutdown` / `shutdown`)
- A wave of new UI components covering alerts, inventory, repairs, and operational reporting

### Breaking changes

#### Node.js minimum version bumped to `>=24`

All packages previously requiring `>=22` now require Node.js 24+. Update your runtime before upgrading.

#### App-node HTTP routes moved to the plugin system

`metricsRoutes` and `devicesRoutes` are no longer registered directly in `backend/core/app-node/workers/lib/server/index.js`. Auth and telemetry endpoints are now delivered by the built-in plugins in `backend/core/plugins/`. Code that patched or monkey-patched these route registrations must be migrated to the plugin manifest format.

#### `waitForDiscovery()` signature changed

The second argument is now an options object instead of a bare timeout number:

```js
// 0.2.0
await waitForDiscovery(ork, 30000)

// 0.3.0
await waitForDiscovery(ork, { timeoutMs: 30000, minWorkers: 1, requireDevices: true })
```

A bare numeric second argument is still accepted as `timeoutMs` for backward compatibility, but the old positional form is deprecated.

### Added

#### Plugin system

(`backend/core/plugins/`)

A new `@tetherto/mdk-plugins` package introduces a declarative, file-based plugin format for App Node routes.

**Plugin manifest** (`mdk-plugin.json`):

Each plugin directory ships a manifest that describes its HTTP surface:

| Field | Description |
|---|---|
| `name`, `version`, `description` | Plugin identity |
| `routes[].id` | Unique route identifier |
| `routes[].handler` | JS file + optional named export (`./controllers/foo.js#namedExport`) |
| `routes[].auth` | Whether the route requires authentication |
| `routes[].cache` | Cache key parts extracted from the request (`query.start`, `params.id`, etc.) |
| `routes[].http` | Method, path (using `{param}` syntax), parameters, and response descriptors |

**Built-in plugins**:

| Plugin | Routes |
|---|---|
| `auth` | `GET /auth/userinfo`, `POST /auth/token`, `GET /auth/permissions`, `GET /auth/ext-data` |
| `telemetry` | `GET /auth/metrics/hashrate`, `consumption`, `efficiency`, `miner-status`, `power-mode`, `power-mode/timeline`, `temperature`, `containers/{id}`, `containers/{id}/history` |
| `site-hashrate` | Site-level hashrate metrics (placeholder, expanded in a later release) |

**Plugin loader** (`backend/core/app-node/workers/lib/plugin-loader.js`):
- `loadPlugin(pluginDir)` — loads manifest + handler files; validates route structure and uniqueness.
- Normalizes path parameters from `{id}` to `:id` (Fastify format).

**Plugin adapter** (`backend/core/app-node/workers/lib/plugin-adapter.js`):
- `buildFastifyRoutes(plugin, ctx)` — converts plugin routes to Fastify handlers, wires `authCheck` / `capCheck` for `auth: true` routes, and applies request-level caching.

**App-node integration**:

`startAppNode()` now accepts an `extraPluginDirs` option — an array of plugin package directory paths to load at boot alongside the built-in plugins.

```js
await startAppNode({ port: 3000, extraPluginDirs: ['/my-site/plugins/custom-metrics'] })
```

#### Local Worker discovery

(`backend/core/mdk/lib/local-discovery.js`)

A new same-machine discovery mode lets Workers publish their RPC public key to a shared directory instead of joining the DHT. This eliminates DHT round-trip latency for local deployments.

| Function | Description |
|---|---|
| `publishWorkerKey(dir, workerId, rpcKeyHex)` | Worker side: writes the stable RPC key to `<dir>/<workerId>.key` |
| `discoverWorkerKeys(ork, dir, opts)` | ORK side: watches `dir` for `.key` files, offers each to `ork.dhtListener.discoverWorker(key)`, rescans every 4 s |

Both `getOrk()` and `startWorker()` now accept a `discovery` option:

```js
// DHT (default, works cross-network)
await getOrk({ discovery: { mode: 'dht' } })

// Local file handoff (same machine only, no DHT join)
await getOrk({ discovery: { mode: 'local', dir: '/var/run/mdk/keys' } })
await startWorker(MyMinerClass, { discovery: { mode: 'local', dir: '/var/run/mdk/keys' } })
```

In `'local'` mode no DHT topic file is written and no Hyperswarm DHT join occurs.

#### HRPC client transport

(`backend/core/client/`)

The client package now supports two transports: the existing UNIX socket IPC and a new Holepunch RPC (HRPC) gateway transport for connecting to remote App Nodes.

**New dependencies**: `@hyperswarm/rpc ^3.5.0`, `hyperdht ^6.32.0`.

**`HRPCClient`** (`backend/core/client/lib/hrpc-client.js`):
- Connects to the ORK HRPC gateway using the gateway's public key.
- Serializes/deserializes MDK protocol envelopes via `@hyperswarm/rpc`.
- Accepts optional DHT seed/bootstrap overrides for test isolation.

**`createMdkClient()` transport selection**:

```js
// IPC (unchanged default)
const client = createMdkClient({ ipc: '/var/run/mdk.sock' })

// HRPC (new — cross-host app-node)
const client = createMdkClient({ hrpc: { key: '<gateway-public-key-hex>' } })
```

**`createWorkerClient(rpcKey, hrpcOpts)`** — new factory that binds a client directly to a specific Worker's RPC key without going through the ORK gateway.

#### Enhanced Client methods

`createMdkClient()` returns several new methods for waiting on infrastructure readiness:

| Method | Description |
|---|---|
| `connect({ warmup?, warmupRetries?, warmupDelayMs? })` | Optional post-connect warmup with configurable retries |
| `getStatus({ retries?, retryDelayMs?, timeoutMs? })` | Aggregate `WORKER_LIST` with built-in retries |
| `waitForWorkers({ count?, requireDevices?, timeoutMs?, intervalMs? })` | Poll until `count` Workers (with or without registered devices) are ready |
| `waitForDevice(deviceId, { workerId?, timeoutMs?, intervalMs? })` | Poll until a specific device is registered in the ORK registry |
| `getWorkerKey(workerId)` | Resolve a Worker's RPC public key from the registry |
| `sendWorkerCommand(workerId, deviceId, command, params, { hrpc? })` | Issue a command directly to a Worker, bypassing the App Node HTTP layer |

`pullTelemetry()` now accepts a full query object in addition to a bare type string.

#### MDK lifecycle API

(`backend/core/mdk/index.js`)

Two new exports simplify service teardown:

**`onShutdown(cleanupFn, opts?)`**
- Registers a one-shot handler for `SIGINT` / `SIGTERM`.
- Force-exits after `opts.forceMs` (default 3 s) if the cleanup function hangs.
- Idempotent; returns a handle for manual invocation in tests.

**`shutdown(handle)`**
- Unified async teardown for any MDK boot handle (ORK, App Node, or Worker).
- Drains the handle's `_cleanup` array and calls `.stop()` or the manager→adapter chain.
- Idempotent via an internal `__mdkShutdownDone` flag.

#### Enhanced `waitForDiscovery()`

| New option | Default | Description |
|---|---|---|
| `minWorkers` | `1` | Minimum number of ready Workers required |
| `requireDevices` | `true` | Whether Workers must have registered devices |
| `timeoutMs` | `30000` | Total wait timeout in ms |
| `intervalMs` | `500` | Poll interval in ms |

Returns the full Worker list (not just the ready subset).

#### Extended `startAppNode()` options

| New option | Description |
|---|---|
| `tmpdir` | Explicit corestore directory; defaults to `root` in test environments for hermetic isolation |
| `orkKey` | ORK HRPC gateway public key (hex or Buffer); selects HRPC transport instead of IPC |
| `extraPluginDirs` | External plugin directories to load at boot |

#### ORK integration tests & fixtures

New out-of-process test coverage for DHT-based discovery:

- `backend/core/ork/tests/integration/dht-topic-discovery.test.js` — spawns separate ORK and Workers processes, shares only a topic file, asserts the Workers reaches `READY` within 30 s.
- `backend/core/ork/tests/fixtures/repro-ork.js` / `repro-worker.js` — standalone fixture processes for DHT integration testing.

#### Whatsminer Workers restart test

`backend/workers/miners/whatsminer/tests/integration/manager-restart.test.js` — new integration test verifying that the `WhatsminerManager` reconnects correctly after a restart cycle.

#### MDK core unit tests

New unit tests covering the new lifecycle functions:

- `backend/core/mdk/tests/unit/shutdown.test.js`
- `backend/core/mdk/tests/unit/wait-for-discovery.test.js`
- `backend/core/mdk/tests/integration/local-discovery.test.js`

#### UI: alert utilities

(`@tetherto/mdk-ui-core`)

**`ui/packages/ui-core/src/utils/alert-queries.ts`**:

| Export | Description |
|---|---|
| `ONE_DAY_MS` | 24-hour constant |
| `DEFAULT_HISTORICAL_WINDOW_MS` | 14-day default look-back |
| `getDefaultHistoricalAlertsRange(now?)` | Seed range for alert queries |
| `buildCurrentAlertDevicesParams(filterTags?)` | `list-things` query params for current-alert devices (1 000 limit) |
| `buildHistoricalAlertsParams(range)` | `history-log` query params for a given alert window |

**`ui/packages/ui-core/src/utils/historical-log-chunks.ts`**:

| Export | Description |
|---|---|
| `breakTimeIntoIntervals(start, end, intervalMs?)` | Split a time range into 24-hour windows |
| `mergeAlertsByUuid(prev, next)` | Deduplicate alerts by `uuid` (later entry wins) |
| `fetchHistoricalAlertsInChunks(range, fetchWindow, opts?)` | Paginate + merge, honours `AbortSignal` for early exit |

#### UI: alert hooks

(`@tetherto/mdk-react-adapter`)

**`useCurrentAlertDevices(options?)`** - queries the current set of devices carrying active alerts via `list-things`. Returns `ListThingsDevice[][]` (table-row format). Refreshes every 20 s by default; accepts `filterTags` and a custom `refetchInterval`.

**`useHistoricalAlerts({ start, end, intervalMs?, enabled? })`** - fetches historical alert logs over a date range, fanning out into 24-hour chunks. Merges results client-side; aborts in-flight requests when the range changes.

#### UI: new core chart components

(`@tetherto/mdk-react-devkit`)

| Component | Location | Description |
|---|---|---|
| `AverageDowntimeChart` | `src/core/components/average-downtime-chart/` | Downtime metrics visualization |
| `ThresholdLineChart` | `src/core/components/threshold-line-chart/` | Line chart with configurable threshold bands |
| `OperationsEnergyCostChart` | `src/core/components/operations-energy-cost-chart/` | Energy cost over time |
| `MinMaxAvg` | `src/core/components/min-max-avg/` | Min/max/average display primitive |

#### UI: new foundation domain components

(`@tetherto/mdk-react-devkit`)

**Alerts** (`src/foundation/components/alerts/`):
- Alert table with dedicated column styles.
- Powered by the new `useCurrentAlertDevices` and `useHistoricalAlerts` hooks.

**Inventory** (`src/foundation/components/inventory/`):
- Device inventory management table.
- `MovementDetailsModal` tracks device movements between racks and containers.

**Repairs** (`src/foundation/components/repairs/`):
- Device repair and maintenance log tracking.
- `RepairLogChanges` page component.

#### UI: reporting tool

(`@tetherto/mdk-react-devkit`)

The reporting tool is the SDK's analytics surface. It presents financial and operational reports over a user-selected timeframe, each report reading from `@tetherto/mdk-ui-core` query helpers and rendering through shared chart primitives. The 0.3.0 release adds a revenue report, a consolidated operational dashboard, deeper hashrate views, and shared charting improvements.

**Financial reports**:
- `reporting-tool/financial/revenue-chart/` - new revenue report across the selected period, joining the existing cost, EBITDA, energy balance, and subsidy fee reports.
- Energy balance now renders downtime through the `AverageDowntimeChart` core primitive in place of its former bespoke chart.

**Operational reports**:
- `reporting-tool/operational/dashboard/` - new composite report backed by the `useOperationsDashboard` hook, summarizing fleet operations in a single view.
- `reporting-tool/operational/hashrate/` - adds a site-view tab alongside the existing mining-unit and miner-type views, with polished charts and shared axis scaling.
- `reporting-tool/operational/efficiency/` - chart legends and MDK tooltips added to the efficiency bars.

**Shared reporting infrastructure**:
- `MinMaxAvg` primitive for min/max/average summaries across reports.
- `headerAction` and `titleExtra` slots on `ChartContainer` and `LineChartCard` for mounting controls and context beside a chart title.
- `use-single-series-bar-legend` hook consolidating single-series bar chart legends.
- Reporting panels render transparent, and doughnut tooltips report values through `UNITS.PERCENT` for consistent formatting.

Timeframe selection runs through the `timeframe-controls` and `report-time-frame-selector` components and the `use-financial-date-range` hook, so every report shares one date-range model.

#### UI: catalog demo pages

(`ui/apps/catalog`)

New demo pages added to `mdk-catalog-ui`:

| Page | File |
|---|---|
| Average Downtime Chart | `average-downtime-chart-page.tsx` |
| Threshold Line Chart | `threshold-line-chart-page.tsx` |
| Operations Energy Cost Chart | `operations-energy-cost-chart-page.tsx` |
| Repair Log Changes | `repair-log-changes-page.tsx` |
| Movement Details Modal | `inventory/movement-details-modal/` |
| Operational Dashboard | `reporting-tool/operational-dashboard/` |
| Revenue Chart | `reporting-tool/financial/revenue-chart/` |

#### UI: CLI shell template

(`@tetherto/mdk-ui-cli`)

`ui/packages/cli/templates/mdk-ui-shell/src/pages/Alerts.tsx` - `Alerts` page added to the scaffold template generated by `mdk-ui scaffold`.

#### Examples

(`examples/`)

All backend examples have been consolidated and expanded under `examples/backend/`:

| Example | Description |
|---|---|
| `examples/backend/site/` | Multi-process deployment (ORK + App Node + Workers); includes `Dockerfile`, `docker-entrypoint.sh`, and client scripts for PM2 and Docker modes |
| `examples/backend/site-single-process/` | Single-process deployment for same-machine demos and development |
| `examples/backend/ork/auth-whitelist.js` | HRPC firewall allowlist setup with key pair generation and `hp-rpc-cli` usage examples |
| `examples/backend/ork/command-flow.js` | End-to-end command dispatch flow |
| `examples/backend/ork/telemetry-flow.js` | Telemetry pull flow |
| `examples/backend/ork/ork-shell.js` | Interactive ORK REPL |
| `examples/backend/miners/` | Per-miner Worker examples |
| `examples/backend/containers/` | Container Worker examples |
| `examples/backend/minerpools/` | Pool Worker examples |
| `examples/backend/powermeters/` | Power-meter Worker examples |
| `examples/backend/sensors/` | Sensor (temperature) Worker examples |
| `examples/backend/mdk-e2e/` | End-to-end MDK lifecycle example |
| `examples/backend/mdk-site/` | Full-site MDK example |
| `examples/full-site/` | Monorepo-level full site example |

#### `.nvmrc`

A `.nvmrc` file has been added to the repository root pinning the Node.js version for `nvm` users.

#### CI/CD: docs-only path detection

`.github/workflows/ci.yml` now detects whether a PR touches only documentation (`docs/`, `*.md`, `LICENSE`, `linkinator.config.json`). When the condition is true the domain build and test pipelines are skipped, cutting CI time for documentation-only changes.

### Changed

#### Node.js engine requirement

All `backend/` packages have updated their `engines.node` constraint from `>=22` to `>=24`.

#### `backend/core/client/` — dual-transport support

The client description updated to "IPC and HRPC (RPC gateway) transports for ORK". Transport is now selected at construction time via `{ ipc }` or `{ hrpc }`.

#### App Node server routes

`workers/lib/server/index.js` no longer imports or registers `metricsRoutes` or `devicesRoutes` directly. Route coverage is now provided by the built-in plugin packages. The `auth.routes.js` file has been simplified — handler imports and helper utilities (`createAuthRoute`, `createCachedAuthRoute`) have been removed; auth callbacks now delegate fully to the plugin layer.

#### `startAppNode()` test isolation

When `env === 'test'` and no explicit `tmpdir` is provided, the corestore directory defaults to `root`, giving each test run a hermetic, independent store without manual path wiring.

### Removed

- `backend/core/examples/` — moved to `examples/backend/`.
- `backend/core/ork/examples/` — moved to `examples/backend/ork/`.
- `examples/core/` — replaced by `examples/backend/`.
- `ui/packages/react-devkit/src/foundation/components/reporting-tool/financial/energy-balance/components/downtime-chart.tsx` and `downtime-chart.example.tsx` - superseded by the new `AverageDowntimeChart` primitive in `src/core/components/`.
- Direct `metricsRoutes` and `devicesRoutes` registrations from the App Node server (functionality now lives in the plugin system).

### Security

- Pinned `esbuild` to `>=0.28.1` in the UI workspace via a `ui/package.json` override, clearing advisory GHSA-gv7w-rqvm-qjhr.
- Pinned `undici` to `^7.28.0` via a `ui/package.json` override (the vulnerable version was pulled in transitively by `jsdom`), clearing seven advisories including the high-severity TLS certificate validation bypass GHSA-vmh5-mc38-953g.

## v0.4.0

### Overview

- Delivers the write path to complement 0.3.0's read-heavy plugin/discovery work
- Adds a full **Pool Manager** UI feature, **inventory & spare-parts management**, four new chart primitives
- Implements a **CSS split** of `@tetherto/mdk-react-devkit` into core and foundation stylesheets (breaking)
- Adds a much richer local dev story — a shared worker **mock framework** and an expanded `examples/full-site` fleet

### Breaking changes

#### `@tetherto/mdk-react-devkit` CSS split into core + foundation stylesheets

`@tetherto/mdk-react-devkit/styles.css` no longer contains mining-domain (foundation) component styles — it now ships only design tokens + core primitives (Button, Card, Input, charts, …), ~18 KB gzipped. Foundation component styles (explorer, containers, pool-manager, reporting-tool, settings, …) moved to a new `@tetherto/mdk-react-devkit/styles-foundation.css`, ~70 KB gzipped.

**Action required** if you use any foundation (mining-domain) components — add a second import after `styles.css`:

```ts
import "@tetherto/mdk-react-devkit/styles.css"
import "@tetherto/mdk-react-devkit/styles-foundation.css" // only if using foundation components
```

`styles.css` must be imported **first** — it defines the `--mdk-*` design tokens the foundation styles reference. Apps using only core primitives need no change and ship ~70 KB less CSS. No JS API changed; failure is silent (foundation components render unstyled), which is why this is called out as a required upgrade step rather than a runtime error. See `ui/docs/STYLING.md#core-and-foundation-stylesheets`.

The package's `exports` map gained `"./styles-foundation.css"` and a `"./package.json"` self-export; `files` now explicitly lists `src/**/*.scss` and `src/**/*.webp` to support the split.

### Added

#### Write-action flow (end-to-end)

A full approve/reject/cancel lifecycle for write commands, from the kernel down to the UI:
- End-to-end **write-action approval flow** (kernel `action-manager`/`action-caller` + permissions + a batch of React write hooks)
- A durable **command state machine with a write-ahead log** for crash-recoverable command dispatch

**Kernel** (`backend/core/kernel/lib/modules/`):

| Module | Responsibility |
|---|---|
| `action-manager/index.js` (`ActionManager`) | Handles the action approval lifecycle — `pushAction()`, batch push, vote counting against `ACTION_NEG_VOTES_THRESHOLD`, and delegating writes to workers once quorum is reached. Wraps the legacy `@tetherto/svc-facs-action-approver` (pinned git dependency `#v1.0.0`) behind MDK protocol envelopes instead of legacy worker RPC handlers. |
| `action-manager/caller-proxy.js` | Adapts `ActionCaller` into the shape `svc-facs-action-approver` expects. |
| `action-caller/index.js` | Resolves an action into per-worker write calls (`getWriteCalls()`) and required permissions. |
| `permissions/index.js` | `PERMISSION_LEVELS` (`r`/`w`/`rw`) and `hasWritePermission(permissions, baseType)` / `hasPermission()` — colon-delimited device-family permission strings (e.g. `miner:w`, `container:w`). |

New protocol actions (`backend/core/kernel/lib/protocol/actions.js`, protocol version bumped `0.1.0` → `0.2.0`):

```text
action.push, action.push-batch, action.get, action.get-batch,
action.query, action.vote, action.cancel-batch,
write.calls.request, write.calls.response
```

New dependencies: `async ^3.2.6`, `mingo ^6.4.15` (MongoDB-style query matching, used for action/permission filtering), `@bitfinex/lib-js-util-base`.

**`@tetherto/mdk-react-adapter`** — new write hooks (`ui/packages/react-adapter/src/hooks/`), all gated on the `actions:w` permission via `useCheckPerm`:

| Hook | Description |
|---|---|
| `useSubmitSingleAction()` | Submits one staged action from the local `actionsStore` queue by id; inspects the 200 response body for embedded errors before treating the call as successful. |
| `useSubmitPendingActions()` | Drains the entire staged queue, `POST`s each action, clears the queue, invalidates pool/miner/actions caches. |
| `useVoteOnAction()` | Casts an approve/reject vote via `PUT /auth/actions/voting/:id/vote`. |
| `useCancelAction()` | Cancels one or more pending voting actions via `DELETE /auth/actions/voting/cancel?ids=…`. |
| `usePendingActions({ params?, refetchInterval?, enabled? })` | Fetches the server-side voting/approval queue via `GET /auth/actions` (distinct from the local staging buffer). |
| `useLiveActions()` | Queries live actions and partitions them into `[mine, others]` by comparing the submitter's email against the current user; polls every `LIVE_ACTIONS_POLL_INTERVAL_MS`. |

`action-write-utils.ts` centralizes `ACTIONS_WRITE_PERM`, `invalidateAfterActionWrite()`, `extractSubmitError()`, and `toVotingPayload()` shared by the hooks above.

**`@tetherto/mdk-ui-foundation`** — new query/mutation factories in `pool-factories.ts`: `actionsQuery`, `liveActionsQuery`, `submitActionMutation`, `submitBatchActionMutation`, `voteActionMutation`, `cancelActionsMutation`.

New integration coverage: `backend/core/kernel/tests/integration/actions.test.js` and `actions-stress.test.js` (a stress-test harness exercising the push/vote/cancel flow under load).

#### Command state machine and write-ahead log

A durable state machine now backs every dispatched command, replacing fire-and-forget dispatch with a recoverable lifecycle.

**`backend/core/kernel/lib/modules/command-state-machine/`**:
- States: `QUEUED → DISPATCHED → EXECUTING → SUCCESS | FAILED | TIMEOUT` (`TIMEOUT` is semi-terminal — re-queued if retry budget remains). `isValidTransition(from, to)` enforces the transition table
- `CommandStateMachine` is wired into `KernelManager._initModules()` with `wal`, `workerChannel`, `registry`, `maxRetries` (default 3, `kernel.commandMaxRetries`), and `timeoutMs` (default 30000, `kernel.commandTimeoutMs`)

**`backend/core/kernel/lib/storage/wal.js`** — append-only Write-Ahead Log for command state transitions. Every transition is persisted before it takes effect; on restart the state machine sweeps the WAL: `DISPATCHED`/`EXECUTING` are forced to `TIMEOUT`, `TIMEOUT` is re-queued if retries remain, `QUEUED` is left alone, and terminal entries (`SUCCESS`/`FAILED`) are eligible for compaction.

**New gateway actions** (`gateway-handler.js`): `COMMAND_STATUS` → `dispatcher.getStatus(commandId)`, `COMMAND_CANCEL` → `dispatcher.cancel(commandId)`.

**Command scopes** (`COMMAND_SCOPES`: `device` | `worker` | `rack`) let a single command target a device, an entire worker, or a rack, resolved in `command-dispatcher`. `MAX_TARGETS` (1024) caps fan-out per command.

#### Pool Manager (UI feature)

New `pool-manager` foundation feature (`ui/packages/react-devkit/src/domain/features/pool-manager/` and `.../components/pool-manager/`) covering pool configuration, a sites overview, a miner explorer, site-overview-details, an actions sidebar (review tray for pending write-actions), and an assign-pool modal. Ships with a CLI shell-template page and a `PoolManager.tsx` scaffold entry, each sub-feature documented with a `USAGE.md` and `.example.tsx`.

**Pool data layer** (`@tetherto/mdk-ui-foundation`, `ui/packages/ui-foundation/src/`):
- `types/pool.types.ts` — pool/miner/site type definitions
- `query/pool-factories.ts` — `poolConfigsQuery`, `poolConfigForDeviceQuery`, `poolsQuery`, `poolBalanceHistoryQuery`, `minersQuery`, `siteStatusLiveQuery`, `containerPoolStatsQuery`, `userInfoQuery`

**`@tetherto/mdk-react-adapter`** — new consuming hooks: `usePools`, `usePoolConfigs`, `usePoolConfigsData`, `usePoolStats`, `usePoolRows`, `usePoolBalanceHistory`, `useContainerPoolStats`, `useSitesOverview`, `useSitesOverviewData`, `useSiteStatusLive`, `useSiteMinerCounts`, `useSiteMinerStats`, `useSiteDetailMiners`, `useSiteEfficiency`, `useSiteHashrate`, `useSiteConsumption`, `useSiteConsumptionChartData`, `useSiteContainerCapacity`, `useSitePowerMeter`, `useMiners`, `useMinerDevices`, `useMinerDuplicateValidation`, `useStaticMinerIpAssignment`, `usePoolManagerDashboard`

#### Inventory & Spare-Parts Management (UI)

`MovementDetailsModal` (`inventory/movement-details-modal/`) tracks device movements between racks and containers.

`ui/packages/react-devkit/src/domain/components/inventory/spare-parts/` — a full spare-parts CRUD surface: `AddSparePartModal`, `BulkAddSparePartsModal` (CSV upload via `use-bulk-csv-upload.ts`), `BatchMoveSparePartsModal`, `MoveSparePartModal`, `ConfirmDeleteSparePartModal`, and `SparePartSubTypesModal`. Each ships a `USAGE.md`, SCSS module, and example.

#### New Core Chart Primitives (`@tetherto/mdk-react-devkit`)

| Component | Location |
|---|---|
| `AreaChart` | `src/primitives/components/area-chart/` |
| `BarChart` | `src/primitives/components/bar-chart/` |
| `DoughnutChart` | `src/primitives/components/doughnut-chart/` |
| `GaugeChart` | `src/primitives/components/gauge-chart/` |
| `LineChart` | `src/primitives/components/line-chart/` |
| `MultiSelect` | `src/primitives/components/multi-select/` |
| `ChartContainer` / `ChartStatsFooter` | `src/primitives/components/chart-container/`, `chart-stats-footer/` — shared chart chrome |

#### Worker mock framework and mock control service

A shared framework for running fake devices locally, replacing ad-hoc per-worker mocks.

- **`backend/workers/mock/`** — `base.mock.js` (`BaseMock` + transport contract) plus per-device-type mocks (`miner.mock.js`, `container.mock.js`, `minerpool.mock.js`, `powermeter.mock.js`, `sensor.mock.js`) and a `transports/` directory (`http`, `modbus`, `mqtt`, `tcp`, plus a shared `base` transport)
- **`backend/workers/scripts/run-mocks.js`** — parallel mock-device runner behind `npm run mock` (root script: `"mock": "npm --prefix backend/workers run mock"`); accepts a comma-delimited device list and per-mock flags, and prints the available device/type list when run with no arguments
- **`backend/core/mock-control-service/`** — new `@tetherto/mdk-mock-control-service` package (`routes.js`, `mock-control-agent.js`) for controlling mock device behavior at runtime (e.g. simulating faults) rather than only static fixtures
- Every miner/container/sensor worker package (`antminer`, `avalon`, `whatsminer`, `f2pool`, `ocean`, `abb`, `satec`, `schneider`, `seneca`) was reworked to plug into the shared mock/transport framework, with `mock/server.js` rewritten and a short `README.md`/`USAGE.md` added per package

#### Documentation

- **`docs/concepts/stack/`** (new) — `app-node.md`, `app-toolkit.md`, `kernel.md`, `workers.md`: a structured per-layer breakdown of the stack, replacing the older `docs/concepts/worker-discovery.md`
- **`docs/how-to/gateway/`** (new) — `index.md`, `plugins.md` (plugin authoring), `run.md`, `teardown.md` (lifecycle/shutdown guidance for the 0.3.0 `onShutdown`/`shutdown` API)
- **`docs/scripts/generate-plugin-reference.js`** — regenerates the route tables in `backend/core/plugins/README.md` from each plugin's `mdk-plugin.json`, run via `npm run generate:plugin-reference`, so published plugin docs can't drift from the manifests
- `docs/concepts/architecture.md`, `about.md`, `deployment-topologies.md`, and `terminology.md` received substantial rewrites consistent with the stack-doc restructuring
- **`RELEASING.md`** — release-process guide, plus a GitHub pull-request template
- **`docs/reference/release-notes/0.4.0-release.md`** — new release-notes stub for this version

#### Tooling

- **`check-registry-completeness`** (`ui/packages/react-devkit/scripts/check-registry-completeness.mts`, with `registry-completeness-exceptions.json`) — verifies every exported component is registered in the component catalog/registry
- **`treeshake-check`** (`ui/scripts/treeshake-check.mjs`) — verifies package exports remain tree-shakeable

### Changed

#### `@tetherto/mdk-react-devkit` bundle footprint

Dependency and bundle-size reductions accompany the core/foundation stylesheet split (see Breaking Changes), so core-only consumers ship roughly the design-tokens-plus-primitives subset instead of the full stylesheet.

#### Test file naming convention

Unit test files under `backend/workers/base/tests/` and `backend/workers/miners/base/tests/` were renamed to the `*.test.js` suffix (e.g. `thing.js` → `thing.test.js`, `miner.manager.js` → `miner.manager.test.js`), matching the `NODE_ENV=test brittle 'tests/**/*.test.js'` glob now standardized across backend packages' `test`/`test:coverage`/`test:integration` scripts.

#### Dependency bumps

- `@vitejs/plugin-react` `^5.1.4` → `^6.0.2` across UI packages.
- All `backend/core`, `backend/workers`, and `ui/packages` package versions synced to `0.3.0`

### Removed

- The JetBrains Mono **Thin** font weight (`ui/packages/fonts/src/fonts/JetBrainsMono-Thin.woff2`) from `@tetherto/mdk-fonts`
- Legacy `backend/workers/base` and miner scaffolding files (cleanup)

### Fixed

- Console errors in the catalog / full-site UI (#132)
- Full-site miners local-discovery watch (#129) and example setup (#99)
- Documentation port/link fixes (#117)

## v0.5.0

### Overview

- Completes the control-plane **rename**: **ORK → Kernel** and **App Node → Gateway**, across backend, UI, examples, and docs (breaking)
- **Retires the IPC transport** — HRPC is now the only client transport, with a zero-config Kernel **key-file** bootstrap (breaking)
- Extracts the Worker runtime into a standalone **`@tetherto/mdk-worker`** package and migrates every worker onto the `WorkerRuntime` plugin model, deleting the legacy `base/`/`ThingManager` packages (breaking)
- Renames the UI foundation package **`@tetherto/mdk-ui-core` → `@tetherto/mdk-ui-foundation`** and restructures `@tetherto/mdk-react-devkit` into **`primitives`/`domain`** layers (breaking)
- Renames every worker package to a uniform **`@tetherto/mdk-worker-*`** scheme, and removes the microbt and electricity workers (breaking)
- Adds **paginated, searchable** pools and containers listings
- Ships a **third-party Worker developer guide**, a docs-generation pipeline, a full-site **dashboard + MCP server** example, and a large **test-coverage** push

### Breaking changes

#### ORK renamed to Kernel

The orchestration runtime called **ORK** is now the **Kernel** throughout the codebase, matching the docs and protocol terminology.

- `backend/core/ork/` → `backend/core/kernel/`; package `@tetherto/mdk-ork` → **`@tetherto/mdk-kernel`**
- Internal module `lib/ork.manager.js` → `lib/kernel.manager.js`; class `ORKManager` → `KernelManager`
- The UI nomenclature was swept in lockstep (`ork` → `kernel`) across `@tetherto/mdk-ui-foundation`, `@tetherto/mdk-react-adapter`, and `@tetherto/mdk-react-devkit`; the JSDoc capability tag `@orkCapability` / `ork-capabilities` → `@kernelCapability` / `kernel-capabilities`

**Not affected**: the MDK protocol action names are unchanged — only doc comments moved from "ORK"/"App Node" to "Kernel"/"Gateway". Envelope string values (`identity.request`, `command.request`, `worker.list`, …) are identical, so a 0.4.x peer still speaks the same wire protocol.

**Action required**: replace imports of `@tetherto/mdk-ork` with `@tetherto/mdk-kernel` and path references to `backend/core/ork` with `backend/core/kernel`.

#### App Node renamed to Gateway

- `backend/core/app-node/` → `backend/core/gateway/`; package `@tetherto/mdk-app-node` → **`@tetherto/mdk-gateway`**
- The bootstrap export **`startAppNode()` → `startGateway()`** (`backend/core/mdk`)
- The client envelope `sender`/`requesterId` value `'app-node'` → `'gateway'`
- `@tetherto/mdk-plugins` is now described as "MDK Gateway Plugins" (was "MDK App Node Plugins")

**Action required**: rename `startAppNode` call sites to `startGateway`, and update the `@tetherto/mdk-app-node` dependency to `@tetherto/mdk-gateway`.

#### IPC transport removed — HRPC only

The Unix-socket IPC transport is gone; HRPC (RPC listener) is the sole client transport.

- **Client**: `backend/core/client/lib/ipc-client.js` deleted; `createMdkClient` no longer accepts `opts.ipc`; `_createTransport` now throws `ERR_MDK_CLIENT_TRANSPORT_REQUIRED` when neither `hrpc` nor `transport` is supplied
- **Kernel**: `IPCListener` and its `KernelManager` lifecycle wiring removed, along with the `listeners.ipc` option on `createKernel`
- **Zero-config bootstrap replacement**: `getKernel` now writes the Kernel's HRPC public key (hex) to a **key file** — `DEFAULT_KEY_FILE` = `<tmpdir>/mdk/.kernel-key` — after start, so out-of-process clients connect without any hand-passed key. `startGateway` resolves the key from that file (order documented); `opts.keyFile` (`string | boolean`) overrides, and `keyFile: false` disables it. New error `ERR_KERNEL_KEY_FILE_NOT_FOUND`.

#### `@tetherto/mdk-ui-core` renamed to `@tetherto/mdk-ui-foundation`

The core UI data/state package is now published as **`@tetherto/mdk-ui-foundation`** (`ui/packages/ui-core/` → `ui/packages/ui-foundation/`). Update the dependency name and imports; the API surface is unchanged by the rename itself.

#### `@tetherto/mdk-react-devkit` layer restructure and export-map changes (`core`/`foundation` → `primitives`/`domain`)

The devkit source layers were renamed — `src/core/` → **`src/primitives/`** (alias `@core` → `@primitives`), `src/foundation/` → **`src/domain/`** (alias `@foundation` → `@domain`), and the inner `components/domain/` → `components/composite/`. This moved **193 component `USAGE.md`** files and their sources; update any deep imports into `@tetherto/mdk-react-devkit/src/...` accordingly.

The package `exports` map changed:

- `"./core"` **removed** → use `"./primitives"`
- `"./foundation"` and `"./feature"` **removed** (unused convenience exports); `"./domain"` retained but now resolves to `./dist/domain/index`
- Stylesheet `"./styles-foundation.css"` **renamed to `"./styles-domain.css"`** (source `styles-foundation.scss` → `styles-domain.scss`). **Action required** for anyone who adopted the 0.4.0 core/foundation CSS split: rename the second import to `@tetherto/mdk-react-devkit/styles-domain.css`.

#### Registry & docs-data schema bumped to `2.0.0` (ORK → Kernel field rename)

`REGISTRY_SCHEMA_VERSION` (`1.4.0` → `2.0.0`) and `DOCS_DATA_SCHEMA_VERSION` (`1.3.0` → `2.0.0`) both moved, because the capability fields consumers read were renamed: `orkCapabilities` → `kernelCapabilities`, type `OrkCapability` → `KernelCapability`, the required JSDoc tag `@orkCapability` → `@kernelCapability`, and the index keys `componentsByOrkCapability`/`hooksByOrkCapability`/blueprint `byOrkCapability` → `…ByKernelCapability`. The `find`/`docs`/`blueprints` CLI commands emit the renamed field.

#### Worker packages renamed to `@tetherto/mdk-worker-*`

Every worker package moved to a uniform scheme, e.g. `@tetherto/miner-antminer` → **`@tetherto/mdk-worker-antminer`**, `@tetherto/container-bitdeer` → **`@tetherto/mdk-worker-bitdeer`**, and the demo `@tetherto/sample-demo-worker` → **`@tetherto/mdk-worker-demo`** (also across antspace, avalon, whatsminer, f2pool, ocean, abb, satec, schneider, seneca).

#### Worker runtime extracted; legacy `base/` packages removed

`WorkerRuntime` now ships in the new `@tetherto/mdk-worker` package (see Added), and every worker was migrated onto the `WorkerRuntime` plugin model (`plugin/` with `boot.js`, `index.js`, `mdk-contract.json`, `src/commands/*`, `src/telemetry/*`). The shared `base/` packages were deleted: `backend/workers/base/` (`ThingManager`, `thing.js`, `mdk-worker-adapter.js`, `lib/services/*`, `facs/*`, contract schema) and the per-family `miners/base`, `containers/base`, `power-meter/base`, `temperature/base`, `minerpools/base`. Consumers no longer import `ThingManager`, the family managers, or the device bases.

### Added

#### `@tetherto/mdk-worker` — Worker Runtime package

New package (`backend/core/mdk-worker/`, v0.1.0) — "hosts a Worker Plugin's devices behind one HRPC channel to the Kernel."

| Export / feature | Description |
|---|---|
| `WorkerRuntime` (`lib/worker-runtime.js`) | Hosts N same-type devices behind one HRPC channel; `getPublicKey()`, `getDeviceContext(deviceId)`; handlers invoked as `(ctx, params)` with `ctx = { deviceId, device, config }`, results wrapped in MDK protocol envelopes. Generalizes/replaces the former `MDKWorkerAdapter` (persistent seeds, single HRPC respond loop, DHT topic announce carried over; `ThingManager` delegation replaced by per-device handler dispatch). |
| `loadPlugin` (`lib/plugin-loader.js`) | Plugin loader with eager handler loading. |
| `service-builtins.js` | `telemetryBuiltin`, `commandBuiltin`, `mergeBuiltinCommands` — serves the legacy worker-infra surface (logs/count/config, pool `ext_data` queries, write-action approval) from injected `opts.services`. |
| `mdk-contract.schema.json` | Formal JSON Schema (draft 2020-12) for the device-lib contract, re-homed with the runtime. |
| `opts.allowEmptyDevices` | Opt-in zero-device boot for provisioning-first bootstrap; default still throws `ERR_DEVICES_REQUIRED`. |

Dependencies: `@hyperswarm/rpc` 3.5.0, `hyperdht` 6.32.0, `hyperswarm` 4.17.0, `debug` 4.4.1.

#### Gateway — paginated, searchable listings

- **Pools list pagination + search** (`server/handlers/pools.handlers.js`): `getPools` accepts `search`, `offset`, `limit`. `search` matches `name`/`pool`/`account` (case-insensitive); `total` counts the matched set before the page slice; `summary` still covers the full pool set. Response is `{ pools, summary, total }`. Schema adds `search` (string), `offset` (int ≥ 0), `limit` (int 1–100).
- **Containers list server-side filter/sort/pagination** (`server/handlers/devices.handlers.js`): `getContainers` pushes tag + filter + search to `listThings`, takes the global `total` from `getThingsCount`, then merges/sorts/slices (matching the miners handler).

#### `@tetherto/mdk` — absorbed worker-infra services

The former `mdk-utils` package was absorbed into `@tetherto/mdk`: new `lib/services/` (actions, alerts, comments, log-history, logs, pool, provisioning, settings, snaps, stats + `pool-utils/`), `lib/things/` device layer (thing, miner, container, powermeter, sensor + constants), `lib/templates/` (alerts, stats), `lib/worker-infra.js`, `lib/utils.js`, with extensive new unit coverage. New deps pulled in: `@bitfinex/bfx-facs-http`, `@bitfinex/bfx-facs-scheduler`, `@bitfinex/lib-js-util-base`, `@bitfinex/lib-js-util-promise`, `async` 3.2.6, `mingo` 6.5.6, `uuid` 14.0.0.

#### Per-worker runtime plugins + contract-declared handlers

Each surviving worker gained a `plugin/` package (`boot.js`, `index.js`, `mdk-contract.json`, `src/commands/*`, `src/telemetry/*`) with matching integration + unit test suites — antminer, avalon, whatsminer (miners); antspace, bitdeer (containers); f2pool, ocean (minerpools); abb, satec, schneider (power-meter); seneca (temperature). Example: antminer telemetry (accepted/rejected shares, hashrate-avg, power, power-mode, efficiency, status, temperature, uptime, snap) and commands (reboot, set-led, set-power-mode, setup-pools). A `whatsminer/examples/run-runtime-parity.js` e2e runs the runtime against mock devices.

#### Documentation

- **Worker developer guides**: `docs/guides/workers/build-a-worker.md` (build a third-party Worker end-to-end, from your own repo) and `docs/tutorials/quickstart/build-a-dashboard.md` (one Worker + one Gateway route + one static page, no build step).
- **HRPC**: `examples/backend/inspect-over-hrpc.md` (inspect MDK over HRPC with `hp-rpc-cli`); the IPC transport docs were replaced with the HRPC key-file flow across the top-level README and core/worker READMEs.
- **MCP**: `examples/full-site/docs/mcp-server.md` documents a full-site MCP server that connects to the Kernel directly over HRPC (no Gateway) and exposes registry/telemetry/command tools over HTTP.
- **New stack/reference pages**: `docs/concepts/stack/kernel.md` and `stack/gateway.md` (replacing the ORK/app-node pages); `docs/reference/glossary.md` (replacing `docs/concepts/terminology.md`), with an HRPC section.
- **Docs-generation pipeline**: `mdk-ui docs:generate` with package-grouped versioned reference nav (`ui/packages/cli`), documented in `ui/docs/extending-docs-to-backend.md` and a rewritten `ui/docs/docs-sync-how-to.html`.

#### Examples

- **full-site dashboard + MCP**: a new `DashboardPage.tsx` and supporting UI (`AppSidebar`, `ContainerGrid`, `Containers`/`Control`/`Monitoring`/`Pools` pages, chart components), plus an MCP server (`backend/proc/mcp-server.js`, `.mcp.json`) and new dep `@modelcontextprotocol/sdk ^1.29.0`.
- **`examples/site-backend/`** (new) — boots every worker family as its own OS process against mock hardware, coordinated by a Kernel and exposed via the Gateway HTTP API; runnable under PM2 or Docker (Dockerfile, docker-compose, PM2 ecosystem).
- **`examples/backend/mdk-plugin-e2e/`** (new) — plugin-authoring e2e: `WorkerRuntime` hosting mock devices + Kernel + Gateway Plugin aggregation.
- **`examples/backend/demo-worker-caller/index.js`** (new) — a single-file "caller" showing how a host constructs `WorkerRuntime` around the shipped demo-worker plugin and runs a telemetry sampler loop.
- **`examples/backend/kernel/`** (new) and per-family example test packages (`@tetherto/mdk-backend-*-examples`) with a shared `examples/backend/utils/test-harness.js` (`runAutoExit`).

#### CI / tooling

- A new **`examples` CI pipeline** (`.github/workflows/ci.yml`): `list-examples`, `setup-examples`, and `test-examples` matrix jobs discovering every `examples/**/package.json`, plus an "Examples" row in the summary (no coverage threshold enforced for examples).
- **`.mailmap`** (new) — maps contributor commit emails to non-routable `example.com` placeholders for this public repo (no history rewrite).

### Changed

- **full-site realigned to the "11-family" site**: description now "3 miner families + 2 containers + 3 powermeters + 2 sensors + 2 pools over the RPC listener"; test expectations moved from 12 families/13 workers to the current 11 after the wm-v3 demo family and microbt containers were removed. The seed was made effective under the Worker runtime (unique-id default `pos`, restart-and-wait for registry visibility), taking e2e to 14/14.
- **CI worker dependency install** rewritten to install shared core deps (`backend/core/{kernel,client,mdk,mdk-worker}`, `backend/workers/mock`, `backend/core/mock-control-service`) instead of the deleted `base/` packages.
- **Nomenclature** propagated through examples and CI: `proc/ork.js` → `kernel.js`, `proc/app-node.js` → `gateway.js`; `ui-core` → `ui-foundation` in CI and issue templates.
- **Information-architecture restructure** in docs: `how-to/` collapsed into `guides/` (deployment, gateway, miners); `docs/concepts/stack` files renamed; `terminology.md` → `reference/glossary.md`.
- All release-line `package.json` versions across `backend/core`, `backend/workers`, `ui/packages`, and `examples/` synced to `0.5.0`; independently-versioned newcomers (`@tetherto/mdk-worker`, the demo/sample workers, the mock, and two examples) keep their own `0.1.0`/`0.0.1` versions.

### Removed

- **microbt container workers** — the entire `backend/workers/containers/microbt/` tree, plus its catalogue/manifest/supported-hardware/mock-runner entries and the mdk constants/bootstrap references.
- **electricity power-meter worker** (`backend/workers/power-meter/electricity/`).
- All worker **`base/` packages** (`ThingManager`, device bases, family managers) after the runtime migration.
- Client **`ipc-client.js`**, Kernel **`IPCListener`**, and the Gateway IPC transport.
- The **`mdk-utils`** package (absorbed into `@tetherto/mdk`).
- Deleted docs: `docs/concepts/terminology.md`, `stack/ork.md`, `stack/app-node.md`, `docs/how-to/**` (moved to `guides/`), `backend/core/ork/README.md` + `docs/phase-bootstrap-api.md`, `backend/workers/docs/orchestrator.md`.

### Fixed

- **Containers list truncation / wrong total**: `getContainers` previously fetched only a tag-filtered page and re-filtered in memory (offset:0/limit:0), so user filters saw a truncated set and `total` was the page length; now uses a server-side query + global `getThingsCount`.
- **MQTT mock determinism** (`backend/workers/mock/transports/mqtt.transport.js`): `close()` now force-closes (`client.end(true)`) and runs an idempotent `_runCleanup()` directly rather than waiting on the `'end'` event (which may never fire when the broker is gone), preventing leaked publish intervals that held the event loop open.
- **bitdeer MQTT broker per worker** (`containers/bitdeer/plugin/boot.js`): the shared module-level `svc-facs-mqtt` aedes broker meant the first worker's `stop()` killed every later worker's broker; boot now creates its own `Aedes` broker + `net` server per worker and closes both in `stop()`. `svc-facs-mqtt` dropped; `aedes 1.0.2` and `mqtt 5.15.2` promoted to direct deps. (An earlier lazy-`require` fix so bare requires can exit was superseded by this.)
- **UI** — log the user out and redirect on session expiry (`@tetherto/mdk-ui-foundation`) (#180); abort in-flight requests on unmount; guard the power-adjustment insert against a missing PDU tab; carry device-action targeting fields through the voting payload; restore Op Centre factory exports dropped in a query-barrel refactor.
- **full-site** — seed effective under the Worker runtime; local-discovery watch and example setup corrections.
- **schneider** — corrected a "Terher" typo in the package author field.
- Numerous documentation link repairs (404s flagged by the markdown link checker), including the stale worker-guide anchor fixed in the 0.5.0 changeset.

#### Tests

A large coverage push lifted each flagged backend package above the 80% per-package gate. Highlights (before → after, statements/branches/functions/lines):

| Package | Coverage | Added unit tests (selected) |
|---|---|---|
| bitdeer | 74% br → ~97% | D40 command handlers, `optimizeSocketCalls` PDU collapse, boot arg validation, alert templates |
| antminer | 76% → ~99% | device getters/setters (injected fake fetch), error maps, DHCP/static conf, power modes, pools; mock router; plugin handlers |
| whatsminer | 79% br → ~97% | write-action wrappers, AES-ECB token handshake + 135/136 retry paths, firmware header parsing, mock utils |
| f2pool | 77% br → ~95% | mock router validation/error + auth-hook 401s, `fetchStats` fallbacks + cached-month refresh + rate-limit path |
| abb | 52% fns → ~99% | B2X/M1M20/M4M20/REU615 `_readValues`/`_prepSnap` vs fake Modbus, per-channel telemetry incl. `?? 0` fallbacks, `ERR_MODEL_INVALID` |

Plus `@tetherto/mdk-client` typed request-wrapper tests, new Kernel suites (`kernel-manager`, `actions-stress`, key-file integration), and `@tetherto/mdk-react-devkit` branch-coverage additions.

## v0.6.0

### Overview

- Reduces the **Gateway to a thin plugin host**: The entire built-in HTTP API (auth/OAuth2, WebSocket, alerts, users, audit log, and ~20 route/handler/schema modules) is deleted, and routes now come only from plugins (breaking)
- Replaces the mock-control-service package with **`@tetherto/mdk-mcp`**, an MCP server that exposes MDK data to agents as declarative tools (breaking)
- Ships **`@tetherto/mdk-skill`**, an Agent Skills bundle versioned against the MDK release line
- Turns the UI shell template into a **runnable example** and slims `mdk-ui create` to a bare backbone whose feature pages are added on demand (breaking)
- Consolidates the examples around a new **`examples/mvp-site`** single-container site, and makes the repo root an **npm workspaces** monorepo
- Adds **versioned Whatsminer API protocol handlers** (v2/v3) and a `site-monitor` Gateway plugin
- Moves every UI surface from the discontinued `react-router-dom` shim to **`react-router` v8**, clearing a high-severity advisory that no override could resolve (breaking for scaffolded apps)

### Breaking changes

#### Gateway reduced to a plugin host — built-in HTTP API removed

`@tetherto/mdk-gateway` no longer ships an application API of its own. Every route module, handler, schema, and supporting library behind the old `workers/lib/server/` tree is deleted; the worker now boots the httpd facility, registers plugins, and serves whatever those plugins declare. What went away:

| Area | Removed |
|---|---|
| Auth / identity | `lib/auth.js`, `lib/users.js`, `lib/server/lib/authCheck.js`, `capCheck.js`, the `svc-facs-auth` + two `svc-facs-httpd-oauth2` facilities, the `auth` sqlite facility, and the periodic `cleanupTokens` interval |
| Realtime | `@fastify/websocket` registration, `routes/ws.routes.js`, `lib/alerts.js` and the 5-second `broadcastAlerts` loop |
| Data / state | `lib/globalData.js` and the `global-data` hyperbee, `lib/dcs.utils.js`, `lib/metrics.utils.js`, `lib/period.utils.js`, `lib/server/lib/queryUtils.js`, `routeHelpers.js` |
| Audit | `lib/server/lib/auditLogger.js` and the optional `audit.logger.json` config |
| Routes / handlers | `actions`, `alerts`, `auth`, `configs`, `coolingSystem`, `devices`, `energySystem`, `explorer`, `finance`, `global`, `groups`, `logs`, `metrics`, `miners`, `pools`, `settings`, `site`, `site-monitor`, `things`, `users`, `ws` — plus every `schemas/*.js` |

The `_pluginServices` object handed to plugins lost `authLib`; it now exposes only `dataProxy`, `mdkClient`, and `conf`. The example config files `config/facs/auth.config.json.example`, `config/facs/httpd-oauth2.config.json.example`, and `config/audit.logger.json.example` are gone.

Dependencies dropped from the package: `@fastify/websocket`, `@bitfinex/bfx-facs-db-sqlite`, `@bitfinex/bfx-facs-http`, `@bitfinex/bfx-facs-interval`, `@bitfinex/lib-js-util-base`, `@tetherto/hp-svc-facs-store`, `@tetherto/svc-facs-auth`, `@tetherto/svc-facs-httpd-oauth2`, `mingo`, and the `@tetherto/mdk` self-dependency. `@tetherto/svc-facs-httpd` moved **v1.0.0 → v2.0.0**.

**Action required**: anything that called a built-in Gateway endpoint must now supply it as a plugin. The three default plugins the worker registers are `telemetry`, `site-hashrate`, and the new `site-monitor`; register your own with `extraPluginDirs`.

**Note on `@tetherto/mdk-plugin-auth`**: the plugin still ships inside `@tetherto/mdk-plugins`, but the Gateway no longer auto-registers it, and its `permissions`/`token` controllers read `services.authLib` — which the Gateway no longer provides. Treat the bundled auth plugin as unwired in 0.6.0 and bring your own identity layer.

#### `startGateway()` auth options removed

In `@tetherto/mdk`, the Gateway bootstrap no longer knows about authentication:

- `opts.noAuth`, `opts.auth`, and `opts.httpdOauth2` are **removed** (as is the internal no-auth OAuth2 stub used to satisfy facility validation)
- `auth.config.json` and `httpd-oauth2.config.json` are no longer materialised into the run directory — the config mapping is now just `httpd`, `net`, `store`, and `logging`
- `ctx.noauth` is no longer set on the worker context

`startKernel()` is now a thin alias for `getKernel()` rather than a second, divergent bootstrap path.

#### `@tetherto/mdk-mock-control-service` removed

The standalone mock-control-service package is gone. Its `mock-control-agent.js` now lives in `@tetherto/mdk-worker-mock` (`backend/workers/mock/mock-control-agent.js`), and the nine per-worker `mock/mock-control-agent.js` copies (antspace, bitdeer, f2pool, antminer, avalon, whatsminer, abb, satec, schneider, seneca) were deleted in favour of that single shared implementation. The package's `routes.js` and its HTTP agent integration test were dropped with it.

**Action required**: import the mock control agent from `@tetherto/mdk-worker-mock` and drop any dependency on `@tetherto/mdk-mock-control-service`.

#### UI shell template moved out of the CLI and slimmed to a backbone

The `mdk-ui-shell` template is no longer a scaffold-only tree inside `@tetherto/mdk-ui-cli`. It now lives at **`examples/mdk-ui-shell-template/`** as a real Vite app you can `npm run dev` in place, and the CLI's build step copies it into `dist/templates/mdk-ui-shell-template` (filtering local artifacts like `node_modules`, `dist`, `.env`, `package-lock.json`, and renaming `.gitignore` → `_gitignore`, which `create` restores at scaffold time).

`mdk-ui create` now produces a **bare backbone** — Google OAuth sign-in, the token lifecycle, and the app frame (header, user menu, sidebar) around a Home landing page — with no feature pages. The reference pages (Dashboard, Alerts, Pool Manager, Explorer, Site Overview) ship in the template under `_managed/pages/`, which `create` strips; they are restored individually with `mdk-ui add page <Name>`.

Template resolution changed from filesystem discovery to an explicit registry, because templates now span two source roots (the runnable `examples/` app and the bundled `packages/cli/templates/starter` scaffold) that only reunite under `dist/templates/` once published.

**Action required**: expect a scaffolded app to contain no feature pages; add the ones you want with `mdk-ui add page`. Anyone reading templates out of the CLI package tree should read `dist/templates/<id>` instead.

#### Examples restructured

- **`examples/e2e/` removed** — its UI became `examples/mvp-site/ui/`
- **`examples/site-backend/` removed** — its site Gateway plugin became `examples/mvp-site/backend/gateway-plugins/site/` (controllers `command`, `history`, `overview`, plus `utils`)
- **`examples/backend/` de-packaged** — every nested `package.json` under it is gone (containers, minerpools, miners, powermeters, sensors, site, site-single-process, mdk-e2e, mdk-plugin-e2e), taking the tree from 131 to 57 tracked files. The remaining examples are plain scripts run from the parent rather than installable packages, and the per-family device scripts were folded into per-vendor entry points (e.g. `containers/mdk.client.container.js` → `containers/antspace/index.js`, `miners/mdk.client.miner.js` → `miners/whatsminer/index.js`).

### Added

#### `@tetherto/mdk-mcp` — MCP server

New package at `backend/core/mcp/` exposing MDK data to agents over the Model Context Protocol.

| Piece | Description |
|---|---|
| `createMcpServer(root, port, client, pluginDirs)` (`server.js`) | Starts a `StreamableHTTPServerTransport` MCP server on `127.0.0.1:<port>`, answering `POST /mcp` only; validates `root`/`port` with `ERR_INVALID_MCP_ROOT` / `ERR_INVALID_MCP_PORT`, and installs SIGINT/SIGTERM shutdown that closes the MDK client first |
| `loadPlugin` (`lib/plugin-loader.js`) | Loads `mcp-plugin.json` manifests and returns their `tools[]`; each tool declares `id`, `description`, `handler`, and an optional JSON-Schema `schema` that the SDK enforces before dispatch |
| Tool handlers | Invoked as `(args, services)` with `services.mdkClient`, so a tool reaches the fleet through the ordinary MDK protocol client |

A fresh server instance is constructed per request (stateless transport, no session id). Dependencies: `@modelcontextprotocol/sdk` ^1.29.0, `async` 3.2.6, `debug` 4.4.1. `examples/full-site/` gained an `mcp-client.js` driver alongside its updated `docs/mcp-server.md`.

#### `@tetherto/mdk-skill` — MDK Developer Skill Suite

New package at `packages/mdk-skill/` — an Agent Skills (`SKILL.md`) bundle assembled from the monorepo's real artifacts and versioned to track the MDK release line. It is a copy-only assembler: each library owns its artifacts, and this package curates them into `dist/skills/` and installs them flat into `.cursor/skills/` or `.claude/skills/` (`npm run install:skills`; `assemble` also runs on `prepack`).

Five skills ship: `mdk` (with `architecture`, `glossary`, `package-index`, and `protocol` references), `mdk-device-worker` (contract-authoring, device-families, local-testing and worker-base-api references, an `mdk-contract.template.json` asset, plus `validate-contract.mjs` and `worker-smoke.mjs` scripts), `mdk-app-plugin`, `mdk-deployment`, and `mdk-ui-component`. A top-level `mdk-contract.schema.json` and a `sources.map.json` describing the copy graph are included.

#### `site-monitor` Gateway plugin

New built-in plugin (`backend/core/plugins/site-monitor/`) — "site identity, feature configuration, and live per-device hashrate via the MDK protocol client" — registered by default alongside `telemetry` and `site-hashrate`.

| Route | Method + path | Description |
|---|---|---|
| `site.info` | `GET /auth/site` | Site name from the Gateway config (`common.json` `site`) |
| `site.feature-config` | `GET /auth/featureConfig` | The `featureConfig` object from the Gateway config |
| `site.hashrate` | `GET /site-monitor/hashrate` | Live per-device hashrate and power with site totals |

All three are declared `auth: false` and `safety: "read-only"`.

#### Whatsminer versioned API protocol handlers

`@tetherto/mdk-worker-whatsminer` gained a protocol layer at `lib/protocols/` that adapts to the device's API generation instead of assuming one wire format.

- `ApiHandlerFactory` resolves a handler from any version string by **major** version (`'2.2.2'` → the v2 handler), with `normalizeVersion`, `getSupportedVersions`, `getHandlerClass`, `getDefaultPort`, and `isVersionSupported` helpers; an unknown major throws `ERR_UNSUPPORTED_API_VERSION`.
- Two handlers over a shared `wm-api-base`: **v2** (canonical `2.0.5`, port `4028`, auth command `get_token`) and **v3** (canonical `3.0.3`, port `4433`, auth command `get.device.info`), with a `COMMAND_MAP_V3` translating v2 underscore commands to v3 dot notation. v2 remains the default.
- Five new unit suites cover the factory, constants, base handler, and both version handlers

#### UI — container detail, system info, and clickable table rows

- **`ContainerDetail`** (`@tetherto/mdk-react-devkit`, `domain/features/container-detail/`) — the presentational page shell every container tab mounts into: a back link, the container name, and a per-model tab strip. The page owns routing and the active tab and supplies the body as `children`; a `ContainerDetailPlaceholder` covers not-yet-built tabs. Exported from `domain/features`, with `USAGE.md`, an example, and specs. A matching `container-detail-page.tsx` was added to the catalog app.
- **`useSystemInfo`** (`@tetherto/mdk-react-adapter`) — composes `GET /auth/site`, `GET /auth/userinfo`, and `GET /auth/featureConfig` into one page-ready `SystemInfo` payload (`site`, `email`, `roles`, `featureCount`) with a single `refetch`. Exported with its `SystemInfo` and `UseSystemInfoResult` types.
- **`DataTable` row clicks** — new `onRowClick` on the `DataTable` primitive, threaded through `DeviceExplorer` and `DeviceExplorerTable`. Rows become `role="button"`, focusable, and activatable with Enter/Space; clicks originating inside a `button`, `a`, `input`, `label`, `[role="checkbox"]`, or anything marked `data-no-row-click` are ignored, so selection checkboxes and expand toggles keep working.
- **Hashrate helpers** — `getHashrateString` and `getHashrateUnit` are now exported from the devkit `domain` entry point
- **Header stat boxes** — `HeaderHashrateBox` gained `fractionDigits` prop (default `3`) for controlling decimal precision.

#### `examples/mvp-site`

A new minimal single-container site demo: Kernel, Gateway, a Whatsminer worker, an Ocean pool worker, a SATEC powermeter worker, and the MDK React UI, with an MCP server via `@tetherto/mdk-mcp`. Devices are seeded from a gitignored `config/devices.json` (keyed by `miners` / `powermeters`, copied from the checked-in `.example`), each mock device getting its own port. Ships PM2 deployment under `deploy/`, a `setup-config.js` generator, `start.js`, unit tests, and its own UI workspace with pool setup, dynamic hashrate units, and site hashrate history.

#### Documentation

- **Container worker guides** (new): `docs/guides/containers/index.md`, `run-antspace-worker.md`, and `run-bitdeer-worker.md`
- **New reference pages**: `docs/reference/kernel/modules.md` and `docs/reference/protocol/messages.md`
- Refreshed worker/deployment/gateway guides, the get-started and quickstart tutorials, `docs/concepts/security-boundaries.md`, `docs/concepts/stack/workers.md`, and the glossary to match the plugin-host Gateway and the new example layout

#### CI / tooling

- **`.github/scripts/workspace-context.sh`** resolves, per package directory, whether the authoritative install is a single root `npm ci` (workspace member) or an in-place install (standalone package such as `ui`, `backend/core/plugins`, or the example UIs), and prints the install dir, cache slug, and `node_modules` path the cache actions consume. Members share one `workspace-root` cache slug keyed on the root lockfile, which fixes members failing to link dev bins (e.g. `standard`) under a partial single-workspace install.
- **`.github/actions/test-with-coverage`** (new) enforces the ≥80% per-package coverage gate; the `mdk` package is sharded across parallel runners (fast unit vs. the slow actions-flow integration suites) with a `coverage-mdk` job merging shard coverage before gating.
- Changes under `.github/scripts/` are now classified as CI-infra and run every suite

### Changed

- **The repo root is now an npm workspaces monorepo.** Root `package.json` declares 21 workspace members — `backend/core/{client,gateway,kernel,mdk,mdk-worker,mcp,plugins}`, every `backend/workers/*` package, and `examples/mvp-site` — plus a root `overrides` block. `ui/`, `backend/core/plugins`, and the example UI apps stay standalone. Install workspace members with one `npm ci` at the root, not per package.
- **Gateway internal dependencies moved from `file:` links to registry ranges** — `@tetherto/mdk-client` and `@tetherto/mdk-plugins` are now `^0.6.0` rather than `file:../client` / `file:../plugins`. `examples/mvp-site` likewise consumes `@tetherto/mdk-*` at `^0.6.0`.
- **Managed pages gained Dashboard and hidden-page support.** `Dashboard` (hashrate + consumption charts, active incidents, mining pools) is now a managed page restorable with `mdk-ui add page Dashboard`. `navIcon`/`navEntry` became optional so deep-link-only pages can be managed without a sidebar entry, and `add`/`remove page` skip nav patching for them.
- **Mock initial states and utilities reworked** across antspace (default + immersion), bitdeer (D40), f2pool, ocean, whatsminer (M56S), and the shared `base.mock.js`, with new unit suites for `base.mock`, device mocks, miner mocks, and a `cli-mock` fixture set
- **Dependency bumps**: `fastify` 5.8.5 → 5.10.0 and `@fastify/static` 9.1.3 → 10.1.2 (Gateway + root overrides); `@tetherto/svc-facs-httpd` v1.0.0 → v2.0.0; `aedes` 1.0.2 → 1.1.1; `mingo` 6.4.6 → 6.4.15; `svgo` ^3.0.0 → ^3.3.4. The router move is covered under Security — `react-router-dom` is replaced outright, not bumped.
- **Doc generators now extract TypeScript types** via a shared `ui/scripts/ts-morph-utils.mts`, used by the react-adapter hook generator, the devkit registry generator and its `registry-types`, and the ui-foundation store generator
- All package versions across `backend/core`, `backend/workers`, `ui/`, `examples/`, and `packages/mdk-skill` are synced to **`0.6.0`**, including `examples/mdk-ui-shell-template`, which moves off its `0.0.0` scaffold default onto the shared release line

### Removed

- The Gateway's entire built-in HTTP API surface — see Breaking changes for the module-by-module list, plus the `ws` integration test and the ~40 unit suites covering the deleted routes, handlers, and libraries
- **`@tetherto/mdk-mock-control-service`**, and the nine duplicated per-worker `mock/mock-control-agent.js` copies
- **`examples/e2e/`** and **`examples/site-backend/`**, and every nested `package.json` under `examples/backend/`
- The **`mdk-ui-shell` template tree** inside `@tetherto/mdk-ui-cli` (relocated to `examples/mdk-ui-shell-template/`), including the template's `_meta.json` and its `constants/dashboard.ts` / `constants/routes.ts`
- The **`generate:shell`** script from `ui/package.json`, and the `!apps/mdk-ui-shell` workspace exclusion — the shell is no longer generated into `ui/apps/`
- The Gateway's **`test:ws`** npm script

### Security

#### UI — Header stat box prop renames

**`HeaderHashrateBox` and `HeaderMinersBox` props renamed** from MOS terminology to App terminology:

- `HeaderHashrateBox`:
  - `mosPhs` → `appPhs`
  - `mosLabel` → `appLabel` (default changed from `'MOS'` to `'APP'`)
  
- `HeaderMinersBox`:
  - `mosTotal` → `appTotal`  
  - `mosLabel` → `appLabel` (default changed from `'MOS'` to `'APP'`)

**Action required**: Update all `HeaderHashrateBox` and `HeaderMinersBox` usage to use the new prop names. The functionality is identical; only the prop names have changed.

**Migration example**:
```tsx
// Before (0.5.x)
<HeaderHashrateBox mosPhs={1234.5} mosLabel="MOS" />
<HeaderMinersBox mosTotal={50} mosLabel="MOS" />

// After (0.6.0)
<HeaderHashrateBox appPhs={1234.5} appLabel="APP" />
<HeaderMinersBox appTotal={50} appLabel="APP" />
```

#### `react-router-dom` replaced by `react-router` v8 (breaking for scaffolded apps)

`react-router-dom@7` is affected by GHSA-qwww-vcr4-c8h2 (high), and the fix exists only in `react-router@8.3.0` — a release that discontinued the `react-router-dom` package entirely (its last version, `7.18.1`, hard-pins `react-router: 7.18.1`, so no override can resolve it). Every UI surface therefore moved off the shim:

| Package | Before | After |
|---|---|---|
| `ui/apps/catalog` | `react-router-dom@^7.13.0` | `react-router@^8.3.0` |
| `examples/mdk-ui-shell-template` | `react-router-dom@^7.13.0` | `react-router@^8.3.0` |
| `examples/mvp-site/ui` | `react-router-dom@^7.18.1` | `react-router@^8.3.0` |
| `examples/full-site/ui` | `react-router-dom@^7.18.1` | `react-router@^8.3.0` |

26 files changed their import specifier from `react-router-dom` to `react-router`; no router API changed, since v7's `react-router-dom` was already a re-export of `react-router` and every symbol in use (`createBrowserRouter`, `RouterProvider`, `HashRouter`, `Navigate`, `Route`, `Routes`, `Link`, `Outlet`, `useNavigate`, `useParams`, `useSearchParams`, `useLocation`) is exported unchanged by 8.3.0.

**Action required** for anyone with an app scaffolded from an earlier shell template: replace the `react-router-dom` dependency with `react-router@^8.3.0` and rewrite the import specifier. Note `react-router@8` raises its peers to `react`/`react-dom` `>= 19.2.7` and `engines.node` to `>= 22.22.0`.

**Not affected**: `@tetherto/mdk-react-devkit`, `@tetherto/mdk-react-adapter`, and `@tetherto/mdk-ui-foundation` declare no router dependency — `RequireAuth` is router-agnostic by design. The bundled `templates/starter` scaffold stays on `react-router-dom@^6`, which neither advisory affects.

#### Dependency overrides and bumps

- `ajv` `8.17.1` → **`8.20.0`** in `backend/workers` (direct devDependency), clearing GHSA-2g4f-4pwh-qvx6 (ReDoS via the `$data` option; affected `>= 7.0.0-alpha.0, < 8.18.0`).
- `brace-expansion` forced to **`>= 5.0.8`** (GHSA-mh99-v99m-4gvg, DoS via unbounded expansion; the advisory marks every version `<= 5.0.7` vulnerable) via `overrides` in the repo root, `ui/`, `backend/core`, `backend/workers`, `examples/full-site`, and `examples/mdk-ui-shell-template`. This clears it wherever a modern `glob`/`minimatch` is present. It remains reachable through the dev-only `standard` → eslint@8 → minimatch@3 chain, which accepts only `brace-expansion@^1.1.7` and for which upstream published no patched 1.x — documented against the `audit-ci` allowlist entry rather than silently suppressed.
- Removed a dead `@isaacs/brace-expansion` override pinned to `5.0.5`, **a version that was never published** (only 5.0.0 and 5.0.1 exist). It appeared in no lockfile, so it never resolved — but it would have failed any install that needed the package.

The remaining advisory-clearing overrides, in `ui/package.json` and the root `overrides` block:

| Override | Resolution |
|---|---|
| `brace-expansion` (`>=1.0.0 <1.1.13`, `>=2.0.0 <2.0.3`, `>=5.0.0 <5.0.7`) | all pinned to `>=5.0.7` |
| `immutable` (`>=5.0.0 <5.1.8`) | `>=5.1.8` |
| `js-yaml` (`>=4.0.0 <4.3.0`) | `>=4.3.0 <5.0.0` |
| `linkify-it` (`<=5.0.1`) | `>=5.0.2 <6.0.0` |
| `shell-quote` (`<1.9.0`) | `>=1.9.0` |
| `ws` (`>=8.0.0 <=8.20.0`) | `>=8.20.1` |
| `@hono/node-server` | `2.0.12` |
| `svgo` | `^3.3.4` |

One advisory was added to the `audit-ci` allowlist (`.github/scripts/audit-ci.jsonc`): `GHSA-mh99-v99m-4gvg`, with an inline rationale recording why no override or upgrade can reach it and what removing it would take. `GHSA-qwww-vcr4-c8h2` is **not** allowlisted — it is fixed outright by the `react-router` v8 move above.

### Fixed

- **Device actions were rejected with a 400.** `toVotingPayload` posted the staged `tags` and `crossThing` fields, which the `POST /auth/actions/voting` body schema does not recognise, and sent no `query` — so every device-targeted action failed its `required: ['query','action','params']` check. Targeting now reaches the backend solely through `query`, built from the staged tags as `{ tags: { $in: tags } }`; an action can opt out with `overrideQuery: false` to submit an explicit `query` as-is (pool assignment targets by device id, not tags). `PendingSubmissionAction` gained typed `overrideQuery` and `crossThing` fields documenting that both are client-only queue metadata and never posted.
- **One bad pool account no longer breaks the whole Ocean stats cycle.** Unknown or inactive accounts return an error body with no `result`; `fetchStats` now wraps each account's earnings/hashrate/balance reads, raises `ERR_ACCOUNT_DATA_MISSING` when earnings or hashrate are absent, logs `ERR_STATS_FETCH <username>`, and continues to the next account instead of failing the entire fetch.

## v0.7.0

### Overview

- Gives every plugin runtime — Gateway, MCP, and Worker — the same **per-plugin context**: plugins run together in one host process, but each imports
  its own config from the host module (`require('@tetherto/mdk-<host>/plugin')`) rather than the host passing it a `services` object — so a plugin
  sees only what the host puts in its context (breaking)
- Ships **`@tetherto/mdk-cli`**, the `mdk` command-line tool: an onboarding wizard, `create worker` / `plugin` / `dashboard` scaffolds, and `run` /
  `status` for the whole stack — `create dashboard` scaffolds a standalone Vite/React app from `examples/mdk-ui-shell-template`, and `run dashboard`
  runs it with `npm run dev`
- Ships **`@tetherto/mdk-agent`**, a conversational operator agent that runs a local model, calls fleet tools over MCP, and gates writes behind human
  approval — deployed behind the Gateway by **`@tetherto/mdk-plugin-agent`**, so enabling the agent brings its SSE (Server-Sent Events) chat API with
  it
- Separates **MDK's backend-agnostic UI core from the mining Gateway's vocabulary**: tags, selectors, query keys and the mining factories move to
  `@tetherto/mdk-ui-foundation/presets/mining`, and what remains on the root barrel is a promise that it works against any API (breaking)
- Replaces the ad-hoc session handling in the UI with a single replaceable **`AuthProvider`** seam, and makes the data source injectable so the same
  adapter hooks can drive a different backend
- Adds **`WorkerRuntimeV2`**: a Worker Plugin is now a package directory (`mdk-contract.json` + handler files) with no module to export and no
  `connect()` to call (breaking)
- Deletes the Gateway's **Kernel data proxy**: the Gateway keeps no Kernel connection of its own; its plugins talk to the Kernel and the Gateway
  aggregates what they return, and telemetry history comes from the Workers that own it (breaking)
- Adds a **performance and scalability benchmark harness** (a first pass) that boots a real multi-process fleet, drives load, runs failure drills and
  fills in the deployment sizing template from measurements

### Breaking changes

#### Gateway plugins get a per-plugin context

`loadPlugin(dir, context)` gives each plugin a private module registry whereby `require('@tetherto/mdk-gateway/plugin')` resolves to that plugin's
own context. All plugins still run in the same Gateway process, but each sees only the context the Gateway hands it:

| Before | After |
|---|---|
| `module.exports = (req, services) => …` | `module.exports = (req) => …` |
| `services.conf` | `config` from `require('@tetherto/mdk-gateway/plugin')` |
| `services.mdkClient` | The plugin builds its own from `config.kernelKey` / `config.kernelBootstrap` |
| `services.dataProxy` | Removed with the data proxy |
| `services.authLib` | Removed in 0.6.0 |

The context is `{ config }`, where `config` is the Gateway conf with `kernelKey` and `kernelBootstrap` folded in, and the plugin's own config block
layered over the top key-by-key. Requiring the stub outside a plugin load throws `ERR_NO_PLUGIN_CONTEXT` with a pointer at `registerPlugin()`, rather
than leaving a handler with `undefined` where its context should be.

`@tetherto/mdk-gateway` now declares an `exports` map — `./plugin`, `./workers/lib/plugin-loader`, `./workers/lib/plugin-gateway`. Deep, relative
reaches into the package tree no longer resolve.

**Action required**: drop the second handler parameter; read `config` from the context module (the Gateway gives each plugin only the config it needs,
not blanket access to everything it holds); build your own MDK client for Kernel access (the bundled `site-monitor`, `site-hashrate`, and `telemetry`
plugins each ship a `lib/client.js` showing the pattern).

#### Gateway Kernel data proxy removed

`workers/lib/data.proxy.js` — the RPC fan-out over `conf.kernels` to the legacy store nodes — is deleted, along with the shared `dataProxy`,
`isRpcMode`, and the in-process Kernel handle. The Gateway is a container that holds plugins; it no longer keeps a Kernel connection of its own. Each
plugin talks to the Kernel through its own MDK client, and the Gateway aggregates what the plugins return.

This backed a `conf.kernels` RPC plane that MDK deployments don't rely on. The telemetry itself lives in the Workers' own stores, and those history
routes are now served from there instead (see **Changed**).

#### MCP plugins get a per-plugin context, and `createMcpServer` changed

`createMcpServer(root, port, config, pluginDirs)` takes `{ kernelKey, kernelBootstrap }` where it previously took a pre-built client. Each plugin
directory loads through a private module context in which `require('@tetherto/mdk-mcp/plugin')` resolves to a frozen `{ config, logger }`, and tool
handlers are plain `(args)` functions that author their own Kernel client. Shutdown no longer closes a client the server does not own.

Manifests may now declare optional `annotations` and `agent` objects per tool: `annotations` lands on the descriptor's own `annotations` field, and
`agent` is carried verbatim into the MCP descriptor's `_meta`. The loader validates their shape only — what the fields must contain belongs to the
consuming agent and is checked at admission, so the two definitions cannot drift.

**Action required**: pass the Kernel key/bootstrap instead of a client, and drop the `services` parameter from tool handlers.

#### `createMdkClient` is now auto-connecting

`createMdkClient(config, opts)` takes the plugin's context config and returns a client whose methods connect on first use —
`await mdkClient.listWorkers()` just works, with no `connect()` / `ready()` step. The connect is memoized; a failure maps to `opts.errorCode` (default
`ERR_MDK_CLIENT_UNAVAILABLE`) and resets so the next request retries, which keeps a Gateway booted without a reachable Kernel serving its routes with
per-request errors rather than failing to boot.

The former function — explicit transport options, caller-owned `connect()` — is renamed **`createRawMdkClient`** and stays exported.

**Action required**: call sites that built a client with explicit transport options and connected it by hand should import `createRawMdkClient`;
everything else can drop its connect step.

#### Worker Plugins are loaded from a package directory (`WorkerRuntimeV2`)

A Worker Plugin no longer exports a module. `mdk-contract.json` declares each handler by path, `src/` holds the handler modules, and the host points
the runtime at the directory:

```js
const runtime = new WorkerRuntimeV2(pkgDir, { workerId, kernelTopic, devices, env, config })
```

Each device gets its own plugin instance, so handlers are plain `(params)` functions that read `{ id, opts, env, config, workerId, logger }` from
their device context module (`require('@tetherto/mdk-worker/device')`) instead of taking a `ctx` argument. One HRPC server and one DHT identity per
process, as before; what fans out per device is the plugin's module registry.

Two behaviour differences from `WorkerRuntime`: there is no boot-time probe, so every declared device reports `online` and an unreachable one surfaces
as an error inside the telemetry payload rather than `ERR_DEVICE_UNAVAILABLE`; and there is no `disconnect`, so whatever a plugin opens at load time
lives until the process exits.

`WorkerRuntime` (v1) is unchanged and still exported — `WorkerRuntimeV2` extends it. New exports from `@tetherto/mdk-worker`: `WorkerRuntimeV2`,
`loadContract`, `createInstance`, `createModuleContext`.

The bundled sample Worker was restructured onto this model: `plugin/index.js`, `plugin/lib/device-client.js` and the `plugin/src/**` tree are gone,
replaced by a top-level `mdk-contract.json` and `src/{client,db,commands,telemetry}`. `@tetherto/mdk-worker-demo` therefore no longer exports `plugin`
or `openDb`, and its host no longer runs a sampler loop or owns a SQLite handle.

**Note**: `docs/guides/workers/build-a-worker.md` still documents the older model and now carries a warning saying so. Read the sample Worker and its
caller for the current shape.

#### UI — the mining dialect, key registry and factories move to a preset

`@tetherto/mdk-ui-foundation` no longer exports one backend's vocabulary from its root or `./query` barrels. Everything specific to the mining Gateway
is reachable at the new **`@tetherto/mdk-ui-foundation/presets/mining`** subpath:

| Moved | Examples |
|---|---|
| Dialect | `t-*` device-tag helpers, `*_aggr` aggregate field names, `*_FIELDS` projections, Mongo selector composers, alert/dashboard mappers, container-tab and container-widget derivations |
| Query keys | `queryKeys`, `QueryKeyMap` |
| Factories | every read/write factory in `factories.ts` and `pool-factories.ts`, including `tailLogQuery`, `authTokenMutation` and the pool voting/approval writes |
| Gateway session flow | `gatewayRedirectAuth` |

What stays in the core is the engine: the client factory, the runtime it carries, the resource builders, the transport and the URL helpers.
`API_ENDPOINTS` deliberately stays too — it is the bundled default map the core falls back to, so a consumer must be able to read it and override it
selectively.

**Action required**: repoint imports of any moved name to `@tetherto/mdk-ui-foundation/presets/mining`. Nothing was renamed and no signature changed,
so the fix is the specifier only.

#### UI — `Alerts` and `CurrentAlerts` take a flat row list

`Alerts.devices`, `CurrentAlerts.devices`, `getAlertsForDevices` and `getCurrentAlerts` take `Device[]` where they took `Device[][]`, and
`useCurrentAlertDevices` resolves a flat `ListThingsDevice[]` instead of the raw per-Kernel envelope.

The prop was the mining Gateway's nested response envelope, so a consumer on another backend had to wrap their rows in an extra array to satisfy a
component that renders a table. Unwrapping now happens once, in the data layer, where the envelope is known about.

**Action required**: pass rows straight through instead of wrapping them; each row carries its alerts at `last.alerts`.

#### UI — header preference keys and `SiteMinerStats` field renamed

The legacy reference-app codename is gone from the public UI surface.

| Type | Before | After |
|---|---|---|
| `HeaderPreferences` (and `DEFAULT_HEADER_PREFERENCES`, `HEADER_ITEMS`) | `mosMiners`, `mosHashrate` | `appMiners`, `appHashrate` |
| `SiteMinerStats` | `mosTotal` | `appTotal` |

Stored preferences are now merged over the defaults, so a persisted object written under the old keys falls back to the default value rather than
leaving the renamed toggles `undefined`.

`WEBAPP_NAME`, `WEBAPP_SHORT_NAME` and `WEBAPP_DISPLAY_NAME` now originate in `@tetherto/mdk-ui-foundation` (`constants/app-constants.ts`) and are
re-exported by `@tetherto/mdk-react-devkit`, so a rebrand changes three values in one place.

#### UI — `VITE_API_BASE_URL` deprecated in favour of `VITE_MDK_API_URL`

The same value had two names that worked in different layers: the shell template read `VITE_API_BASE_URL`, while `resolveApiBaseUrl` only ever looked
at `VITE_MDK_API_URL` — so setting either one worked in one place and silently did nothing in the other.

`VITE_MDK_API_URL` / `MDK_API_URL` is now the canonical pair, exported as `API_BASE_URL_ENV` so nothing has to hardcode the string.
`VITE_API_BASE_URL` / `API_BASE_URL` are still read for one more major and warn once per process, naming their replacement. The `VITE_MDK_` prefix
matters: a host app very often has its own `API_BASE_URL`, and MDK silently reading that is a hard bug to see.

`VITE_OAUTH_BASE_URL` is unchanged — it names a different value and has only ever had one name.

### Added

#### `@tetherto/mdk-cli` — the `mdk` command-line tool

New package at `packages/cli/`, exposing an `mdk` binary. The full command tree is wired up; the lifecycle spine is implemented and the remaining
commands mark themselves `(stub)` in help.

| Group | Commands |
|---|---|
| Onboarding | `mdk onboard` — a guided wizard that detects the environment, asks the setup questions, and writes `mdk.yaml`, the root `package.json`, `.gitignore` and a project `README.md` |
| Scaffold | `mdk create worker <name>`, `mdk create plugin <name>`, `mdk create dashboard [name]` — each self-registering in the spec |
| Run & manage | `mdk run [target] [name]`, `mdk status`; `mdk get` / `describe` / `logs` are stubs |
| Discover | `mdk discover` (stub) |
| Agent enablement | `mdk skill add`; `mdk mcp register` (stub) |
| Meta | `mdk version`; `mdk manifest` (stub) |

A project is one role-grouped layout — `workers/<name>/` for Worker plugins, `plugins/<name>/` for gateway plugins, `apps/dashboard/` for the UI, and
a disposable `.mdk/` holding each component's data root plus the two cross-process handoff artifacts (`kernel.key`, `keys/`). Workers and gateway
plugins are npm workspaces because the runtime resolves them out of the project's `node_modules`; `apps/*` deliberately is not, so the dashboard's
React is never hoisted alongside the `file:`-linked MDK packages.

Notable behaviour:

- **`mdk run`** boots the Kernel, every Worker and the Gateway in one process by default, or one component at a time. It owns Ctrl+C and `SIGTERM`,
  stops components in reverse boot order, and exits regardless of how that goes — a stop that throws is skipped, a stop that wedges is abandoned after
  5s, and a second Ctrl+C exits immediately, so a run always releases its ports. `mdk run dashboard` starts the scaffolded UI's dev server as its own
  child process.
- **Mock ports are resolved at boot.** A configured port is used when free and relocated to the next free one when not, since it is a private contract
  between a simulator and the plugin that dials it. The Gateway port is never relocated — it is a published endpoint, so a conflict there fails fast
  before anything boots. Scaffolded Workers get a stack-unique port and device id, and `mdk run` rejects a spec that repeats a Worker name or device
  id, naming both offenders.
- **Gateway plugins install from a catalog with setup questions.** A plugin manifest's `setup` block drives typed questions (`string` / `secret` /
  `boolean` / `json`) asked up front, and the answers land under that plugin's `spec.gateway.plugins[].config` in `mdk.yaml`.
- **`mdk status`** is a one-shot read-only report covering the environment (Node version, package manager, `mdk.yaml` validity, package resolution)
  and the stack (Kernel, Gateway, each Worker with state, health and device count). Liveness is probed over HRPC and HTTP, never inferred from files,
  since the key files survive a shutdown by design. Exit codes make it scriptable: `0` healthy, `2` usage error, `4` precondition not met, `5` stack
  not fully up.
- **`mdk create dashboard`** scaffolds the UI shell from `examples/mdk-ui-shell-template` — copied locally inside the monorepo with MDK deps rewritten
  to workspace links, or downloaded from GitHub and pinned to a published range when standalone.

Bundled templates for `create worker` and `create plugin` ship in the package. Test suites cover the commands and libraries.

#### `@tetherto/mdk-agent` — conversational operator agent

New package at `backend/core/agent/`: a library plus CLI that answers plain-language questions about a fleet. It runs a **local** model and calls MDK
fleet tools **over MCP** — the model routes and narrates, the tools compute, and nothing leaves the machine. Write actions stop and ask for human
approval.

| Piece | Description |
|---|---|
| `createAgent(config)` | Entry point; takes a provider, an optional MCP connection and an optional session store |
| `docs/CONTRACT.md` | The stable event contract every consumer (CLI, gateway, UI) builds against |
| `docs/TOOLS.md` | The tool-authoring contract an MCP tool must satisfy to be shown to the model |
| `bin/mdk-agent.js` | REPL and eval-battery runner |
| `bin/qvac-cache-reaper.js` | TTL eviction for the model server's KV cache, run beside the server |

**The tool authoring contract.** A tool is reliable for a small model only if the model never has to compute, classify or invent a value.
`validateTool` / `admitTools` make that checkable: a closed `verb_entity` taxonomy, parameters restricted to enums, bounded integers or id references,
routing metadata the model matches operator phrasings against, and a declared capability floor so a tool is withheld from a model too weak to use it.
Validation never throws and admission reports why a tool was skipped, so one non-compliant tool cannot take down the rest. The contract travels in the
MCP descriptor's `_meta`, because the SDK parses `annotations` with a closed schema and a client silently drops unknown keys there.

**Sessions live in a store.** A `SessionStore` interface a Redis or SQL implementation can satisfy, with a documented contract: every method async;
records handed out are copies; an expired session is indistinguishable from one that never existed, from `get` and `delete` alike, while `save`
against an expired id fails with `code: 'SESSION_GONE'`; and expiry is lazy on read, so correctness never depends on `sweep()` having run. Left
unconfigured the agent creates a `MemorySessionStore`. `resumeSession(id, { userId })` requires the caller's user id and has no default — a session id
travels in URLs an operator can see, so an id alone is not authority to read the conversation behind it.

**Measurement is part of the package.** An eval battery scores routing, the answer, the result contract and the approval gate on each question,
reading its expectations from the live fleet at run time so it works against any site. Separate runners cover multi-turn conversations (pronouns,
back-references, an action following a question, drifting out of scope) and per-turn latency; the conversation runner flags device ids an answer names
that the turn's tools never returned — a concrete hallucination check.

#### `@tetherto/mdk-plugin-agent` — the agent behind the Gateway

New plugin at `backend/plugins/agent/` — the deployment path that mounts `@tetherto/mdk-agent` behind the Gateway as a chat API. It isn't a separate
product to adopt: enabling the agent brings these routes with it.

| Route | Method + path | Notes |
|---|---|---|
| `agent.session.create` | `POST /agent/sessions` | |
| `agent.session.message` | `POST /agent/sessions/:id/messages` | `text/event-stream`; events carry `turnId`, `seq`, and `approvalId` on `pending_approval` |
| `agent.approval.decide` | `POST /agent/sessions/:id/approvals/:approvalId` | Fail-safe timeout resolves to reject |
| `agent.session.delete` | `DELETE /agent/sessions/:id` | |

Its manifest `setup` block asks for the model provider and the approval timeout, so the CLI can configure it at onboarding. The plugin runs without
auth: when no auth plugin stamps the request, the Gateway serves a single `local` operator, so a perimeter-trusted deployment gets the full chat and
approval flow. A missing `config.agent` block answers `503 ERR_AGENT_UNAVAILABLE` per request rather than failing to load.

#### Gateway — auto-generated MCP tools, stream routes, per-plugin config

- **Auto-generated MCP tools.** Exposing a plugin's HTTP routes to the agent used to mean hand-building a matching MCP tool per endpoint — duplicated
  effort against a route that already exists. Now an `extraPluginDirs` entry may be `{ dir, autoGenerateMcp: true }` instead of a plain path, which
  exposes that plugin's HTTP routes as MCP tools with no separate manifest. Each route becomes a tool named after its `id` (non-alphanumerics become
  underscores), with description, safety hint and input schema derived from the route's `http` block: path, query and header parameters plus the
  `requestBody`'s top-level properties become input fields, and the same bound handler serves both interfaces. The Gateway starts one in-process MCP
  server (Streamable HTTP, default port `opts.port + 100`) covering every auto-generated tool; configure it with `opts.mcp`.
- **Stream routes.** A route declaring `stream: true` owns the raw `ServerResponse` — the reply is hijacked so Fastify never serializes it. The
  boundary catch maps a pre-header throw to a JSON error carrying `err.statusCode`, while a mid-stream throw ends the socket instead of leaving it
  open.
- **Per-plugin config.** A stack spec can carry a `config` block per plugin (`spec.gateway.plugins[].config`); it is spread over the Gateway conf in
  that plugin's context, so a plugin's settings live with the plugin.
- `onError` now carries the handler's `statusCode` instead of flattening everything to 400.

#### Worker — built-in `health` telemetry channel, Worker-scoped telemetry pulls

- Every device instance under `WorkerRuntimeV2` gets a `health` telemetry channel registered automatically, answering
  `TELEMETRY_PULL { query: { type: 'health' } }` with no contract changes. It routes through the same dispatch as any declared channel, and a contract
  that declares its own `health` channel wins.
- **`pullWorkerTelemetry(workerId, query)`** (`@tetherto/mdk-client`) resolves the Worker key from the registry and pulls telemetry Worker-direct over
  a short-lived client — the path for Worker-infra queries (`logs`, `logs_multi`, `list`, `stats`, `ext_data`) that aggregate over a Worker's own
  store rather than one device. It resolves with the bare payload, like the Kernel-side helpers.

#### UI — the authentication seam

`AuthProvider` gathers into one replaceable object the four places that each reached for the same singleton: the QueryClient's 401 handling, the
transport's token read, the refresh cadence, and the host app's `?authToken=` capture.

| Export | From | Role |
|---|---|---|
| `AuthProvider`, `AuthTokenStore` | root, `./auth` | The seam itself; only `getToken` and `signOut` are required |
| `bearerTokenAuth()` | root, `./auth` | Generic default — bearer token in `authStore`, 401 ends the session |
| `noAuth()` | root, `./auth` | For an open API or a fixture-backed demo |
| `applySession`, `isSessionExpiredError`, `SESSION_EXPIRED_STATUS` | root, `./auth` | Shared session helpers |
| `gatewayRedirectAuth(options)` | `./presets/mining` | The mining Gateway flow: Google redirect, `?authToken=` capture and scrub, 250 s token refresh, role parsing |

`MdkProvider` gains `auth`, `endpoints`, `fetcher` and `onSessionExpired` props, runs `bootstrap()` before children render (so no route guard sees a
tokenless first paint), and publishes the provider through the new **`useMdkAuth()`** hook, which also works outside a provider.

#### UI — declarative resources and an injectable data source

- **`createResourceQuery` / `createResourceMutation`** turn an endpoint plus a few mapping rules into a factory, with URL assembly, param
  serialisation, path encoding, abort-signal threading and transport selection all coming from the client's runtime. Most of the mining mutations (all
  but one) are converted onto it with signatures unchanged.
- **`createMdkQueryClient({ apiBaseUrl, endpoints, fetcher })`** repoints the same mining factories, and the adapter hooks above them, at another API.
  Mining stays the default and produces byte-identical URLs.
- New `query/runtime.ts` holds the domain-agnostic engine — `Fetcher`, `EndpointMap`, `MdkRuntime`, `resolvePath`, `buildUrl`, `appendQuery`,
  `createGetQueryFn`, and the readers that pull the runtime back off the `QueryClient`'s `meta`. Endpoints are `:name` path templates: `resolvePath`
  encodes every value and throws on a missing segment, where the four dynamic paths were previously string-concatenated at their call sites with
  encoding left to each caller.
- **`resourceKey(name, params?, scope?)`** is the generic key convention for resources declared this way; the mining preset keeps its hand-written
  keys, which mirror Gateway URL paths and decide what an invalidation reaches.
- **`AuthProvider`-aware exports** `API_BASE_URL_ENV` and `DEPRECATED_API_BASE_URL_ENV` so nothing hardcodes an env var name.

#### UI — the bring-your-own-backend proof, and two new gates

- **A catalog page driven by a non-mining API.** `DataTable`, `LineChartCard` and `Alerts` are fed over a real HTTP GET from a response with nothing
  in common with the mining Gateway — a `page` envelope, `records[]` instead of a per-node array-of-arrays, nested `health.notices[]` instead of
  `last.alerts[]`, `atMs`/`value` samples, severities on a `level` field — using plain TanStack `useQuery`. The entire integration surface is ~40
  lines of pure mapping in `fleet-adapter.ts`: no `createMdkQueryClient`, no endpoint map, no adapter hook, no preset import.
- **`npm run check:byob`** walks that directory and fails on any import from `@tetherto/mdk-react-adapter` or `@tetherto/mdk-ui-foundation`, and fails
  if the directory disappears, so the "works with any backend" claim can't silently rot.
- **`npm run check:api-surface`** reads the built `.d.ts` for every subpath in `ui-foundation` and `react-adapter`'s `exports` maps and diffs the
  exported names against committed baselines in `ui/api-surface/`. Removals and kind changes are reported as breaking, additions as additive, and both
  fail the gate, so a moving surface stays a deliberate choice; `-- --update` accepts a change and the baseline diff becomes the record of what a
  release breaks.

Both are wired into `npm run fullcheck`.

#### Performance and scalability benchmark harness

New at `backend/tests/benchmark/` — a first-pass performance and scalability harness — filling in the new
`docs/guides/deployment/capacity-metrics-template.md` from measured runs instead of by hand. It boots real Kernel, Gateway, Worker and mock-device
processes — every role its own OS process, as under a real deployment, never blended into one Node process — drives read/action/Gateway-request load,
samples CPU/RSS/open-FDs per process, runs failure drills (Worker restart, Kernel restart, a fleet-wide unreachable-device outage), and writes a
filled profile (JSON + Markdown) per run plus a comparison matrix across a sweep.

A single JSON config declares the fleet; `npm run benchmark` sweeps the Cartesian product of every family's device-count range, lowest total first,
stopping at the first combination that goes red. A fast 5-device correctness check is wired into `npm test`. Generated Markdown mirrors the template's
own headings and table shapes, using the template's `_` placeholder wherever the harness has no measurement.

#### Elsewhere

- **`packages/` is its own npm workspace root** (`@tetherto/mdk-packages`), so the CLI and the skill suite can depend on each other locally and be
  published individually. It includes `backend/core/{client,mdk,mdk-worker}` as workspace members.
- **`@tetherto/mdk-skill` gained a programmatic entry point** — `installSkills()`, `assemble()`, `canAssemble()`, `isAssembled()`, `CLIENT_DIRS` —
  which is how `mdk skill add` resolves and installs the suite without path walking. A new **`mdk-gateway-plugin`** skill ships with
  `plugin-authoring` and `controller-patterns` references, and `mdk-ui-component` gained a `page-recipe` reference and a `ui-registry.json`.
- **Shell template**: `src/constants/permissions.ts` — a worked example of a permission policy, built from `USER_ROLE` / `AUTH_PERMISSIONS` /
  `AUTH_LEVELS`, plugged in through the provider's `getPermissions` seam. Plus `VITE_AUTH_BYPASS` (dev-only: skips the sign-in gate, seeds a stub
  token and disables refresh polling, so the shell runs with no OAuth backend) and `VITE_GATEWAY_URL` (what the Vite dev server proxies to, set by
  `mdk create dashboard` from the stack's Gateway port).
- **Hook contract tests**: a provider-backed `mdk-harness` plus contract suites in `react-adapter` that assert on the transport rather than on
  internals, so a hook may change how it fetches and still satisfy the contract.
- **`useNominalConfig`** and its `NominalConfig` type are exported through the `react-adapter` hooks barrel.

### Changed

- **Built-in Gateway plugins moved onto the per-plugin context.** `telemetry` reads its data access from the plugin module; `site-monitor` and
  `site-hashrate` author their own Kernel client in `lib/client.js` from `config.kernelKey` / `config.kernelBootstrap`, connecting lazily so a missing
  Kernel still degrades to `ERR_KERNEL_CLIENT_NOT_CONNECTED` / `ERR_MDK_CLIENT_UNAVAILABLE` per request. The bundled `auth` plugin is left unmigrated
  — it needs `ctx.authLib`, which no runtime supplies.
- **Telemetry history is sourced from the Workers.** The history routes read from the legacy store nodes over `conf.kernels` RPC, a plane MDK
  deployments don't rely on; the Kernel intentionally stores no telemetry. A plugin-local `site-data` module keeps the controllers' `requestData`
  surface and fans `telemetry.pull` Worker-infra queries across the registry via the plugin's own client. The Workers' `tailLog` speaks the same
  key/tag/range/`groupRange` vocabulary the store did, and store-era `<field>_aggr` names are aliased onto the Workers' base stat fields — one
  aggregation level now, same numbers. Workers without the queried bee answer error payloads and are skipped; an unreachable Kernel degrades to the
  routes' zero shapes.
- **The example site's MCP plugin follows the agent tool contract.** Six tools — `summarize_site`, `count_devices`, `list_devices`, `get_device`,
  `rank_devices`, `act_device` — with closed enums over shared axis vocabularies, device references, bounded limits with defaults, summary-first
  results, and `readOnlyHint` annotations. `act_device` validates the requested mode against the device before dispatch. The earlier hand-rolled tool
  set is replaced, and the example's HTTP plugin can now auto-generate its MCP surface instead.
- **Mock data scales with the seeded fleet.** The example site sizes its power-meter reading off the actual seeded miner count rather than a flat
  number, and the pool and temperature mocks derive their state from the device count instead of fixed values.
- **The skill suite was renamed and re-scoped**: `mdk-device-worker` → **`mdk-worker-plugin`** (references, assets and scripts move with it), and
  `mdk-app-plugin` is replaced by the fuller `mdk-gateway-plugin`.
- **`@tetherto/mdk-agent` joined `install-packages.sh`**, so a core install covers it.
- **Comment and documentation sweep**: residual references to the legacy reference-app codename in comments, SCSS notes, USAGE docs and guides are
  replaced with neutral wording. No runtime behaviour changes.
- **Link checking treats `401` as reachable** (`warn`, alongside `403` and `429`) — the server answered, so the link is not broken; auth-walled pages
  401 the unauthenticated CI crawler. Each status code now carries an inline rationale.
- **Dependency changes**: `@modelcontextprotocol/sdk` `^1.29.0` → `^1.30.0`, plus `zod` `^4` and `@tetherto/mdk-worker` added to `@tetherto/mdk-mcp`;
  `@tetherto/mdk-gateway` drops its direct `@tetherto/mdk-client` dependency and adds `@tetherto/mdk-mcp` and `@tetherto/mdk-worker`.

### Removed

- **The Gateway's Kernel data proxy** — `workers/lib/data.proxy.js`, the shared `dataProxy`, `isRpcMode`, the in-process Kernel handle, and the
  `conf.kernels` fan-out, plus their unit suite
- **The sample Worker's `plugin/` module tree** — `index.js`, `lib/device-client.js` and `src/**` — superseded by the contract-plus-`src/` directory
  layout, along with the caller's sampler loop and SQLite handle
- **The `mdk-app-plugin` skill**, superseded by `mdk-gateway-plugin`
- Four dead placeholder query factories (`authQuery`, `devicesQuery`, `deviceQuery`, `telemetryQuery`) and the bare-`Error` `defaultFetcher` that was
  their only user, plus the duplicate `appendQuery` / `appendCommaQuery` serialisers, collapsed into one
- `Session.warmup` in the agent, which prefilled a prompt prefix no real turn ever sends verbatim — it cost a model call per session and could never
  hit the cache

### Security

- **`brace-expansion` raised to `>= 5.0.9`.** The tree already pinned `>= 5.0.7`, which satisfied the advisory fixed in 5.0.8 — but a second advisory
  bypasses that mitigation and needs `>= 5.0.9`. The three override selectors move to `>= 5.0.9`, and the `<5.0.7` selector widens to `<5.0.9` so the
  5.0.7 and 5.0.8 copies already in the tree are caught. Everything now dedupes to a single 5.0.9.
- **`undici` and `fast-uri` high advisories cleared.** Both resolved from the existing overrides once the lockfile was regenerated; the `fast-uri`
  selectors are now split per major (`>=3.0.0 <3.1.5` → `3.1.5`, `>=4.0.0 <4.1.2` → `4.1.2`) and applied consistently across the root, `ui/`, the
  Gateway and the MCP server.
- **`js-yaml` pinned to `4.3.1`** in the root and `ui/` overrides, replacing the open `>=4.3.1 <5.0.0` range that let a fresh install drift.
- **`@hono/node-server` pinned to `2.0.12`** in the root overrides, matching the MCP server's own pin.
- A dependency-audit sweep regenerated every backend package lockfile against these overrides.

Note that the UI audit job runs on pull requests only, so the default branch is never audited and an advisory published mid-cycle surfaces on every
open PR at once rather than on the branch that introduced it.

### Fixed

- **Dashboard read hooks fetched while signed out.** They passed no `enabled`, unlike the rest, so they fired on mount with no token — and since the
  Gateway answers 401, the QueryClient's session guard read that as "the session ended", cleared the auth store and fired `onSessionExpired`. A
  dashboard mounting before sign-in completed could therefore bounce the user out of the sign-in flow they were halfway through. Gated:
  `useActiveIncidents`, `useConsumptionChartData`, `useHashrateChartData` (both queries), `usePoolRows`, `usePoolStats`, `usePowerModeTimelineData`,
  `useSiteConsumptionChartData`, `useSiteContainerCapacity`, `useSiteHashrate`, `useSiteMinerCounts`, `useSiteMinerStats`, `useSitePowerMeter`, each
  also gaining the `enabled?: boolean` option the others already carried.
- **List hooks returned rows from only the first responding Kernel.** They used `headOrEmpty` where their siblings used `flattenKernelEnvelope`, so a
  rack-sharded deployment silently lost every node after the first. Now flattened: `useActiveIncidents`, `useContainerUnits`, `useMinerDevices`,
  `usePoolManagerDashboard` (two sites), `useSiteMinerCounts`, `useSitePowerMeter`. The same first-node-only truncation inside `getAlertsForDevices`
  is fixed by the flat alerts contract above.
- **`flattenKernelEnvelope` threw on a non-array body.** It did `(envelope ?? []).filter(...)`, so an error envelope or a bare object reached
  `.filter` and threw where `headOrEmpty` returned `[]`. It now checks `Array.isArray` at both levels and returns `[]` for anything it cannot walk.
- **Two hooks passed a non-array payload straight through.** `data ?? []` only covers null and undefined, so an object arrived under a key typed as a
  row array and any component mapping over it threw. `useContainerPoolStats` and `usePoolConfigsData` now guard with `Array.isArray`.
- **`site-hashrate` read `.payload` off MDK client results**, which resolve with the bare payload.
- **The agent re-serialised assistant turns when replaying history**, so the conversation it sent differed from what the model produced and missed the
  model server's KV cache entirely — a verbatim replay costs 44% of a cold call, a re-serialised one 101%. Measured about 22% faster end to end, with
  routing and answers unchanged. The rejected-approval path replayed the same way and is fixed with it.
- **An agent turn was persisted only after the consumer drained the generator**, so a request whose client disconnected mid-stream lost the turn that
  had actually happened. The write moves into a `finally`, and both turn generators settle history in a `finally` of their own.
- **The agent decided a session record was gone by matching the store's error message**, making the wording an undocumented part of the interface — a
  persistent implementation phrasing it differently would retry an unlandable write every turn for the life of the session. `save` now throws
  `code: 'SESSION_GONE'`. Alongside it: `/new` no longer reports "could not reset" on a gone record and then work on the second attempt; `delete` no
  longer answers `true` for an expired record that `get` reports as never having existed, which made it an oracle for ids the null-for-both rule
  withholds; and a mistyped REPL command is rejected against the banner's own command list instead of being sent to the model as a question.
- **`renderTools` rejected an unadmitted tool by failing on a missing field.** `notFor` is optional for the author and filled in by admission, so a
  raw tool reached the renderer and surfaced as a property read on `undefined`; the guard now checks the block is normalised and names the contract.
- **The devkit's `LineChartCard` example built its x-axis in seconds** while `LineChart` divides by 1000 itself, so every point landed in January
  1970. The unit is now documented on the data type.
- **The UI CLI served a stale build after a template edit.** Its inputs live outside the turbo root, so no `inputs` glob could reach them and a cached
  build bundled an old template; `@tetherto/mdk-ui-cli#build` now sets `"cache": false`.
- **The scaffolded Dashboard page was missing its generated marker**, and nested shipped source under `presets/` was emitted with an unrewritten `@/`
  alias that no consumer could resolve — an ESLint override now exempts that tree from the alias rule.

## v0.8.0

### Overview

- Ships **`@tetherto/mdk-ui-agent`**, the operator agent as a drop-in `<CoPilot />` for any MDK shell, with a headless
  `./core` subpath so a host can reuse the SSE contract, turn reducer and conversation store without taking the components
- Gives the agent a **versioned charter** — its standing instruction becomes a pinned module whose version travels with every
  eval report, so a battery score still means something a month later
- Adds an **OpenAI-compatible hosted model provider** beside the local one, with request pacing, rate-limit retries and
  API-key redaction; the local provider remains the default and nothing becomes remote by accident
- Hardens the agent against its own failure modes — no arithmetic, no partial list reported as a whole, no tool named to the
  operator, no speculative calls, one device per action — and pins those rules with an eval battery
- **Tunes the benchmark harness** (`backend/tests/benchmark/`) for heavier stress-test load and loosens its leak-detection
  threshold to match
- Removes the in-repo Whatsminer Worker in favor of MicroBT's own externally maintained `whatsminer-mdk-worker`, hosted on `WorkerRuntimeV2` through a small adapter, with a
  bundled `mdk-crypto-lib` shim standing in for the `crypto-js` package it still declares

No UI module export was removed or renamed: the `ui/api-surface/` baselines record only additions. Elsewhere, the in-repo Whatsminer Worker's
`startWhatsminerWorker` export is gone along with the package itself, the sample site's MCP tools renamed result fields, and the `mdk onboard`
picker lost entries: see [Changed](#changed) and [Removed](#removed).

### Added

#### `@tetherto/mdk-ui-agent` — the operator agent as a drop-in

A new UI package rendering the agent Gateway plugin's event contract as a conversation. It is workspace-linked
(`private: true`) and consumed by path, like the other `ui/packages/*` members.

| Entry point | Contents |
| --- | --- |
| `@tetherto/mdk-ui-agent` | `CoPilot`, `ChatUIEntry`, the `use-agent-chat` / `use-agent-config` / `use-conversations` hooks, the `AGENT_NAME` and `OPERATOR_NAME` strings, and the `AGENT_LABELS` object. It also does `export * from './core'`, so the headless surface is reachable from here as well |
| `@tetherto/mdk-ui-agent/core` | The headless half — event and turn types, the SSE transport, the turn reducer, the conversation store, markdown and prose helpers. No React. It does reach for browser globals (`fetch`, `localStorage`, `crypto`), each behind a guard or injectable, and `TextDecoder` directly, since it's available in both a browser and Node — so it runs outside a browser but is not unaware of one |
| `@tetherto/mdk-ui-agent/panel` | `CoPilotPanel` — the panel body, shared by the docked overlay and the full-page route |
| `@tetherto/mdk-ui-agent/chat-page` | The full-page route form |
| `@tetherto/mdk-ui-agent/styles.css` | Compiled styles, themed off the `--mdk-color-*` tokens |

- **`CoPilotPanel` is deliberately absent from the root barrel**: Both entries reach it through a lazy boundary so the
  markdown renderer and syntax highlighter stay out of the host's first paint; a single static re-export from the root would
  collapse that split for every consumer.
- **The store persists conversations with explicit ceilings** — `MAX_CONVERSATIONS`, `MAX_MESSAGES_PER_CONVERSATION` and
  `MAX_PERSISTED_TOOL_TEXT_CHARS` — so a long-lived session cannot grow local storage without bound. `mergeConversations`
  reconciles what was persisted with what the server returns.
- Components cover the states the contract can actually produce, not just the happy path: `approval-card` for a write
  awaiting the operator, `tool-chip` for a call in flight, `no-tools-note` when the Gateway serves no tools, and
  `leaked-tool-call-notice` for a model that emits a call where prose belongs.
- Ships contract tests over the event and turn shapes, plus a style-forwarding check (`scripts/check-style-forwards.mjs`)
  run as part of `build`.

#### The agent charter — a versioned standing instruction

`backend/core/agent/src/charter.js` extracts the system prompt sent on every request into `CHARTER`, alongside a
`CHARTER_VERSION`.

- **The version travels with the report**: A battery score is only comparable to another taken under the same instruction, so
  the charter version is recorded in the run rather than the reader being expected to remember which wording was current.
- **The bytes are load-bearing**: The charter is the stable prefix every request shares and the prompt cache is keyed on it, so
  a reflowed line costs every live session its warm prefix. `backend/core/agent/tests/unit/charter.test.js` pins the text and keeps prior
  versions in a historical table rather than mutating the row for a shipped version.
- Routing knowledge stays out of it: which tool answers which question lives in the tool descriptions, so it evolves with the
  tool set instead of with this text.

#### Model providers — an OpenAI-compatible hosted option

`resolveProvider` now dispatches on `PROVIDER.QVAC` (local, still the default) or
`PROVIDER.OPENAI_COMPATIBLE`, selected with new `mdk-agent` flags: `--provider`, `--base-url`, `--api-key`, `--model`,
`--rpm` and `--capability`.

- The hosted path requires `model`, `baseURL` and `apiKey` explicitly and fails fast without them.
- **The API key is scrubbed from error response bodies**, via a `fetch` wrapper rather than at each call site, so a new
  request path cannot forget to do it. A successful response is passed through untouched.
- **Rate limits are handled rather than surfaced**: `pacedFetch` throttles to a requests-per-minute budget and makes up to
  `RATE_LIMIT_ATTEMPTS` attempts (6, so at most five retries), honoring `Retry-After` when the server sends one and falling
  back to a delay parsed from the response body when it does not. The readiness probe is built with `attempts: 1`, so startup
  surfaces a rate limit rather than pacing through it.
- The local provider's readiness poll now backs off — `QVAC_POLL_MS` doubling to `QVAC_POLL_MAX_MS` rather than retrying on a
  flat interval — and a model name the runtime does not recognize fails immediately instead of being waited out to the
  timeout.
- **New budget flags and a named preset**: `--max-steps` and `--max-output-tokens` override the capability's budget,
  `--capability` selects it, and `--provider openai` is a preset that supplies the base URL and reads `OPENAI_API_KEY` —
  distinct from `--provider openai-compatible`, which takes an explicit `--base-url`. `--mode` applies to the local runtime
  only and is ignored for a hosted endpoint.
- **The SSE contract gained two `tool_result` fields**: `contractViolation`, naming a result that broke the tool's declared
  shape, and `approvalWaitMs`, how long the operator held the turn at the approval prompt. Both are optional additions, so
  `CONTRACT_VERSION` stays `v1`.
- **A failed model call is described rather than surfaced raw**: `describeCallError` maps provider failures onto operator
  sentences — unreachable, refused, busy, model unavailable, context exhausted, service failed — and writes the underlying
  SDK message to stderr instead of the event stream. Arguments the server rejects are told apart from work that failed, and
  the model is given a bounded chance to fix them (`rejectedArguments`, `MAX_ARG_FIXES`).
- **Choosing a hosted endpoint says so at startup**: The CLI prints `prompts and tool results leave the site for <host>` when
  a hosted provider is selected, and states that a local model keeps data on site. The difference should not have to be
  inferred from the flags.

#### `@tetherto/mdk-plugin-demo` — a Gateway plugin over the sample Worker

A new Gateway plugin aggregating the `demo-worker` sample's devices through the MDK protocol client. Its contract — routes,
schemas, examples, constraints and error codes — is declared in `backend/plugins/demo/mdk-plugin.json`, which points each
route at a handler; the behavior lives in `controllers/summary.js`, `controllers/history.js`, `lib/devices.js` and
`lib/client.js`.

| Route | Behavior |
| --- | --- |
| `GET /api/demo/summary` | Fans metrics telemetry out to every registered demo device and returns fleet totals plus a per-device breakdown |
| `GET /api/demo/history` | Reads each Worker's own `history` channel — `limit` defaults to 10 and is capped at 500, optional `deviceId` narrows to one device |

Both are declared `safety: "read-only"` with response schemas, worked examples and constraints. `demo.summary` declares
`ERR_MDK_CLIENT_UNAVAILABLE`; `demo.history` declares that and `ERR_UNKNOWN_DEVICE_ID`. In practice a missing Kernel client
is not surfaced as an error at all — both controllers catch it and answer `{ ok: true, kernelConnected: false }` with an empty
device list, so a caller distinguishes it by that flag rather than by an error code. Aggregation lives in the plugin because a
Worker only ever answers for one device.

#### Generated-page freshness — one command, one workflow

Some files in this repo are written by scripts rather than by people: the supported-hardware page and its `catalogue.json`,
the default-plugin route tables, and the component reference shipped inside the `mdk-ui-component` skill.

- **`npm run regenerate-docs`** rewrites every generated page; **`-- --check`** reports what is stale and changes nothing.
  Exit codes separate the two outcomes a caller cares about — `3` for stale pages, `1` for a broken generator or dirty tree —
  so staleness and breakage are distinguishable without parsing output.
- **`npm run generate:ui-registry`** regenerates the skill's component reference from the devkit registry verbatim. With
  `ui/`'s dependencies absent it exits `2` and leaves the committed copy untouched rather than writing a partial one;
  `regenerate-docs` reclassifies that as a skip for the targets it marks skippable.
- **The `docs-freshness` workflow warns rather than gates — for staleness**: A device contract can legitimately land in one
  pull request and its regenerated page in the next, so a stale page is annotated, not failed; a hard gate would force an
  unrelated docs commit into an engineering change. It still fails outright on a broken generator, a dirty tree or a skipped
  target, since none of those establish whether the pages are current. It is also path-filtered, so it runs only on pull
  requests that touch a generator, a generated file, or one of their sources.

#### Benchmark harness — heavier default load, matched thresholds

The performance and scalability harness at `backend/tests/benchmark/` (shipped in 0.7.0, filling in
`docs/guides/deployment/capacity-metrics-template.md` from measured runs) gets its stress parameters retuned for a
heavier, more realistic load:

- **Default load raised** for a real stress test: `n` (samples per latency row) `200` → `1000`
  (`nMinimumRecommended` `30` → `100`), read-load concurrency `20` → `1000`, action-load rate `100/s` → `1000/s`
- **`rssSlopeFlatMiBPerHour`'s amber ceiling loosens `5` → `2048` MiB/h** — the tighter number was tripping on the
  new load profile's own working-set growth, not a real leak signal
- **Failure-drill timeouts tighten `30s` → `5s`** (`workerRestartTimeoutMs`, `kernelRestartTimeoutMs`), matching how
  fast a real restart against the same on-disk root actually completes
- The fleet-summary plugin's controllers (`device-action.js`, `device-alerts.js`, `device-telemetry.js`,
  `fleet-summary.js`) gain a **test-only `services` seam**: when `services` is `undefined` they fall back to the
  plugin's own ambient client (`lib/client.js`) instead of destructuring it, so a test can call a controller
  directly without loading the plugin
- The generated report drops provenance rows (load generator, config artifact hash, alert-induction method)
  duplicated elsewhere in the profile

#### Elsewhere

- The **UI shell template mounts the agent**: `<CoPilot />` is mounted once in the layout element rather than on a route, so
  it stays available across pages, and the dev server proxies `/agent` to the Gateway — the panel must reach the backend
  same-origin, because the Gateway sends no CORS headers and its stream route hijacks the reply.
- The **component catalog** gained an *Agent Co-pilot* page backed by a scripted demo gateway, so the surface can be exercised
  without a live agent.
- `ui/api-surface/ui-agent.json` joins the export baselines already covered by `check:api-surface`, and the `ui-foundation`
  baseline picks up `WEBAPP_NAME`, `WEBAPP_SHORT_NAME` and `WEBAPP_DISPLAY_NAME` — exported from `constants/app-constants`
  since 0.7.0, recorded in the baseline for the first time here.
- **`npm run lint:md`** adds markdown linting via `markdownlint-cli2`.
- New tests land alongside the code they cover: `provider`, `truncation` and `charter` suites for the agent, contract and
  result-shape suites for the sample site's MCP tools, and a `preflight` suite for the full-site example. The full-site
  `mcp-server` suite gained a case pinning that `act_device` never reads an unsent write as sent.
- `mdk-ui create` scaffolds `@tetherto/mdk-ui-agent`: the package joins `MDK_PACKAGES`, so a generated app has its dependency
  rewritten to the local link or the published range like every other devkit package.
- `README.md` gains a *Run the demo site* quickstart — clone, `npm run setup`, `node start.js --miners 3` — with the boot lines
  to wait for and the ports each surface lands on, a `### Find your lane` heading over the existing backend/UI split, an
  `### Examples` comparison of the runnable sites, and a note that a gitignored `ui/apps/<name>/` scaffold still leaves its
  mark in `ui/package-lock.json`.
- Two maintainer documents: the `bump-mdk` skill, which resyncs every affected lockfile the way CI expects, and a full-site
  UI production-readiness plan.

### Changed

- **An omitted `safety` in a Gateway plugin manifest now means "write"**: A route declaring no `safety` gets
  `readOnlyHint: false`, and `requiresApproval` gates unconditionally on that — where before it fell through to the read-verb
  heuristic in the tool's name, so an unannotated `get_*` or `list_*` route ran without asking. **Any third-party plugin route
  whose manifest omits `safety` now stops at the human-approval gate.** Declare `safety: "read-only"` to keep it ungated.
- **Approval also honors `destructiveHint: true`** when `readOnlyHint` says nothing. A server that stated only that a call is
  destructive has still said it writes, and that now outranks the name; `readOnlyHint` stays authoritative where both appear.
- **A turn now has a declared budget, and the default one grew**: `CAPABILITY_LIMITS` bounds steps and output tokens per
  capability — small 6/2048, mid 8/4096, large 10/8192 — and `DEFAULT_LIMITS` is the small row, up from `maxSteps: 4,
  maxOutputTokens: 512`. A hosted provider defaults to `large`, a local one to `small`. Nothing is inferred from the model
  id: a bigger local model has to say `--capability mid`, and the startup line marks a budget that was not declared.
- **Prose is not streamed until a tool has returned**: The first tokens are buffered rather than sent, and released only once
  a tool has answered or the turn has no tools at all; an answer that states a figure or names a device id the tools did not
  supply is re-prompted rather than shown. This is the invented-device failure mode, closed at the source.
- **A resumed conversation now contains the tool exchange**: `Session.toolTurn` records the call and its result ahead of the
  answer, so the transcript reads asked → called a tool → got a result → answered. A suppressed answer is discarded like an
  error instead of being recorded, which otherwise taught the model that giving up was a valid shape for a turn.
- **The agent's tool loop now polices the model's output rather than forwarding it**: A reply that echoes the question back,
  attempts a tool call the parser cannot read, or states a figure or device id the tools did not supply is retried, each class
  under its own cap (`MAX_ECHO_RETRIES`, `MAX_REPAIR_RETRIES`, `MAX_STALE_RETRIES`). An answer that still names a tool,
  restates the prompt (`json`, `tool call`, `args:`) or comes back empty is not retried: it is replaced with a fixed apology
  and the model's own words go to the log rather than to the operator. Repeated identical calls are caught by fingerprinting
  the tool and its canonical arguments, so a loop cannot spend its budget asking the same question twice.
- **An answer that hits the token ceiling says so**: When the model stops on `length`, its reply carries an explicit note
  telling the operator to ask for fewer items or raise the limit, instead of ending mid-sentence.
- **The final step is told it is final** (`LAST_STEP`), so a turn that has exhausted its tool budget answers in plain text
  rather than emitting one more call that cannot run.
- **Tool results are clamped before they enter history** (`HISTORY_RESULT_CHARS`), and argument-rejection and tool-error text
  are bounded, so one large result cannot crowd the context for the rest of the conversation.
- **Model requests carry a deadline**: `runToolLoop` takes `requestTimeoutMs`, and a hung provider now fails with a described
  error instead of hanging the turn.
- **The eval battery grew from 262 to 273 cases and was substantially rewritten**, with the reporting reworked around the charter version so
  scores stay comparable across runs. It scores a new independent check — `target`, whether the model acted on a device that
  exists or one it invented — alongside routing, answer, contract and approval, and a case can now carry a `steps` array to
  run several turns against one conversation. A number counts as stated whether the answer gives it in digits or spells it
  out.
- **The startup banner and `/info` report what the agent is running**: Both name the charter version and the capability
  budget in steps and tokens, marking one that was not declared, and `/info` adds a `budget` line. A local model large enough
  to want a bigger budget is told to say so, and an endpoint that answers but rate limits is reported as reachable with a
  suggestion to pace with `--rpm`.
- **The `summarize_site` summary was rewritten for how a small model reads it**: Every count in it is glued to the noun it
  counts, zero is spelled as a word (`no devices`, not `0 offline`), and plurals agree with their number (`1 worker`, not
  `1 workers`). The previous phrasing was `2 devices across 1 workers — 2 online, 0 offline`. The other tools' summaries keep
  their existing phrasing, and `count_devices` still reports a bare `0 devices.`
- **`act_device` reports an outcome**: Its result adds an `outcome` field (`rejected` / `failed` / the reported status /
  `sent`), so a caller no longer has to infer success from the absence of an error.
- **The bundled Worker offered by `mdk onboard` is now the `demo-worker` sample** rather than a hardware-specific one, so the
  scaffolding path exercises a device model written for plugin authoring instead of a real firmware.
- **The documented root install model is reversed**: `examples/full-site/README.md` previously said the repo is federated with
  no root workspaces and that a plain `npm install` is not supported. The root *is* an npm workspace — every `backend/core/*`
  and `backend/workers/*` package is a member — so a root `npm install` installs and links them together. Contributor guidance
  that said the opposite is now correct.
- **`check:plugin-reference-fresh` is re-stated as implemented**: `docs/reference/maintainers/ia.md` and `agent-ready-sdk.md`
  described it as a gate that does not exist; it ships warn-only.
- `CONTRIBUTING.md` gained a checklist item for regenerating pages affected by a change, using the command named in each
  file's `DO NOT EDIT` header, and `RELEASING.md` gained the matching `regenerate-docs` step.
- Documentation comments across `ui-foundation` and `react-adapter` drop the last references to the reference application's
  former codename.

#### The sample site's MCP tool results were reshaped

Every tool but `count_devices` renamed result fields, so anything reading a result by key needs updating. All of them now
declare `"contract": "v2"` in `mcp-plugin.json`.

| Tool | v0.7.0 | v0.8.0 |
| --- | --- | --- |
| `act_device` | `deviceId` | `ref` |
| `get_device` | `deviceId`, plus a key named after the aspect read — `capabilities` / `state` / `telemetry`, or a spread `supportedPowerModes` | `ref`, plus `attr` naming which aspect was read and `value` holding it |
| `list_devices` | `devices` | `items`, and a new `total` alongside the existing `count` |
| `rank_devices` | `devices` | `items` |
| `summarize_site` | `workers`, `devices` | `totals.workers`, `totals.devices` |

### Removed

- **Entries dropped from the `mdk onboard` picker**: `WORKER_CATALOG` and `GATEWAY_CATALOG` dropped:
  - `@tetherto/mdk-worker-antminer` — a working bundled entry with a full `deviceOpts` block, runnable against its own simulator
  - `@tetherto/mdk-worker-powermeter` and `@org/mdk-worker-modbus` — unpublished stubs
  - `@tetherto/mdk-plugin-summary` and `@tetherto/mdk-plugin-alerts` — unpublished stubs

  All of them were selectable options in the v0.7.0 picker, so these were reachable user choices rather than dead catalog rows. The picker now offers
  no hardware Worker at all; to keep using the Antminer Worker, point a spec entry at `backend/workers/miners/antminer` by hand.
- **The in-repo Whatsminer Worker package is gone**: `backend/workers/miners/whatsminer/` — its driver, protocol handlers, mocks and config examples
  — is removed entirely.
  Whatsminer support now ships as MicroBT's own [`whatsminer-mdk-worker`](https://github.com/whatsminer/whatsminer-mdk-worker), a bare `mdk-contract.json`
  plus handlers with no boot helper, provisioning store or model validation of its own, which you host yourself on `WorkerRuntimeV2` through a small
  adapter (see the [run guide](../../guides/miners/run-whatsminer-worker.md)). MDK validated it against v1, its own label for commit
  [`a47fa820`](https://github.com/whatsminer/whatsminer-mdk-worker/commit/a47fa82020454f9bfa9963ccaaa319b7948e8aa2) — upstream has not tagged a release.
   Model and firmware support beyond that is documented in the external package's own README, not here. Because it still declares a dependency on the
   deprecated `crypto-js`, MDK adds `backend/lib/mdk-crypto-lib` — a drop-in replacement built on Node's own `node:crypto` — and overrides `crypto-js`
   to resolve to it at install time, so nothing in the dependency tree still ships the old package.

### Security

- **The API key is read from the environment before the flag**: `--provider openai` takes `OPENAI_API_KEY`, every other
  endpoint takes `MDK_AGENT_API_KEY`, and `--api-key` is only the fallback — an argument is visible to every other process on
  the box through `ps` and lands in shell history, so the flag is there for convenience rather than as the recommendation.
- **The `nanoid` override became a range selector**: In `ui/package.json`, `nanoid: 3.3.18` held every copy in that install
  tree at one version, which would force a downgrade on any dependency legitimately wanting `nanoid` 4 or later. It is now
  `nanoid@<3.3.18: ">=3.3.18 <4.0.0"`, which replaces only the vulnerable 3.x copies — the selector form many of its
  neighboring overrides already use.

### Fixed

- **A root `npm install` broke the agent Gateway plugin**: the standalone `@tetherto/*` core packages were not reachable from the
  root `node_modules`, so loading the plugin failed with `ERR_PLUGIN_HANDLER_NOT_FOUND`. `install-packages.sh` now links them
  into place with `link_into_root()`, and the link survives a reinstall.
- **A documented command pointed at a path that does not exist**: the hardware integration guide said `cd packages/workers`,
  now `cd backend/workers`.
- **A device the model invented was indistinguishable from a real, quiet one**: `get_device` answered "reports no readings"
  for both. It now confirms the device against current site status first and says plainly when a reference is not in it.
- **A failed write could read as a success**: The Kernel signals a rejected envelope in an `error` field rather than by
  throwing, and that field can carry an empty message, which `act_device`'s truthiness check read as "no error". The tool now
  decides on presence and reports a rejection with no stated reason as one. The change is in `act_device`; the Kernel itself
  is unchanged.
- **The full-site control page cleared its spinner too early**: The button now stays busy until refreshed site state has
  arrived, and its inputs are disabled while a command is in flight, so the table can no longer show the pre-command power
  mode next to an idle control.

## v0.9.0

### Overview

- Collapses the repository into **one root npm workspace** (UI aside): every publishable backend package, the standalone
  `packages/*` tools and three of the examples install and link from a single root `npm install`, retiring the per-domain
  roots and the hand-rolled `install-packages.sh` / `clean-workspaces.sh` scripts that kept them in step
- Gives every Gateway plugin an **ambient logger and an `onReady` hook** on its frozen context, so a plugin's output is
  tagged, levelled and ordered in the same stream as the requests it serves instead of arriving as bare `console` lines
- Adds a **measurement layer for the agent**: a hash-chained run ledger, a reproducibility manifest and a scoring rollup
  with a regression gate, so a battery score is attributable to a specific tree, model and charter rather than to a run
- Ships **`mdk-site-sizing`** in the skill suite: turns a plain description of a site into a Kernel/Worker/Gateway layout
  using the benchmark harness's measured envelopes
- Scaffolds now link bundled packages by **relative `file:` spec** rather than a workspace glob, so a generated project
  installs standalone; a scaffolded plugin is booted against a real Gateway in CI on every change

### Breaking changes

#### The repository is a single npm workspace

`backend/core/`, `backend/workers/` and `packages/` are no longer install roots of their own. Their `package.json`,
`package-lock.json` and the shell scripts that drove them are gone, and the root workspace list is glob-based:

| Removed | Replacement |
| --- | --- |
| `backend/core/package.json`, `backend/workers/package.json`, `packages/package.json` | root `workspaces`: `backend/core/*`, `backend/plugins/*`, `backend/tests/*`, `backend/workers/**`, `packages/cli`, `packages/mdk-skill` |
| `backend/core/install-packages.sh`, `backend/workers/install-packages.sh` | a single root `npm install` |
| `backend/core/clean-workspaces.sh`, `backend/workers/clean-workspaces.sh`, `backend/workers/test-packages.sh` | root `npm run clean` / `npm test --workspaces` |
| `npm run setup:core`, `npm run setup:workers` | `npm run setup` is now `npm run setup:ui && npm install` |
| the per-package `package-lock.json` under `backend/**` and `examples/full-site` | the root `package-lock.json` |

The UI toolkit (`ui/`) stays a separate Turborepo workspace with its own lockfile; root scripts forward to it by prefix.
A checkout that still has the old nested `node_modules` directories should remove them before the first root install.
npm resolves against a stale nested tree in preference to the hoisted one.

#### `@tetherto/mdk-agent` moves to the current AI SDK

The agent's model stack crosses several majors at once. A host that pins these itself has to move with it:

| Dependency | Was | Now |
| --- | --- | --- |
| `ai` | `^6.0.0` | `^7.0.0` |
| `zod` | `^3.23.0` | `^4.0.0` |
| `@ai-sdk/openai-compatible` | `^2.0.0` | `^3.0.0` |
| `@qvac/ai-sdk-provider` | `^0.3.0` | `^0.6.1` |
| `@qvac/cli` (optional peer) | `^0.9.0` | `^0.12.0` |

#### `npm ci` still requires the agent to install the agent Gateway plugin

`@tetherto/mdk-plugin-agent` declares `@tetherto/mdk-agent` as a plain `dependencies` entry, not an optional peer, so an
install that omits the agent still fails to resolve. This is a known limitation carried into 0.9.0, not a new regression;
tracked as open.

#### The Gateway no longer auto-registers default plugins

Earlier versions mounted `telemetry`, `site-hashrate`, and `site-monitor` automatically. A Gateway now loads only the plugins a stack names in `spec.gateway.plugins[]`, so a stack that
never declared those three loses their routes on upgrade. Declare each one you rely on as an `@tetherto/mdk-plugins/<name>` subpath.

### Added

#### Gateway plugins get a logger and an `onReady` hook

`buildPluginContext` freezes two more members onto the context a plugin imports from
`require('@tetherto/mdk-gateway/plugin')`, alongside the existing `config`:

- **`logger`**: a `pino` instance tagged with the plugin's name (from `mdk-plugin.json`, falling back to the directory).
  It carries the full level set plus `child()`, so a plugin can sub-tag its own subsystems. Everything the Gateway prints
  (Fastify's request lines and every plugin's output) goes through one destination.
  ([`workers/lib/logger.js`](../../../backend/core/gateway/workers/lib/logger.js)), which is `pino-pretty` on a TTY and NDJSON when
  stdout is piped, the shape log shippers expect. `debug: 0` in the Gateway's `common.json` remains the default, so debug
  lines stay opt-in.
- **`onReady(cb)`**: registers a callback to run once the Gateway has finished booting. Plugin modules load from the
  worker's `init()`, which is too early for work that needs a live server. A callback that throws is warned through the
  Gateway logger rather than taking the boot down.

#### An evaluation layer for the agent

`@tetherto/mdk-agent` gains three modules and a CLI, so an eval run leaves a record that can be checked later:

| Module | Responsibility |

| --- | --- |
| [`src/ledger.js`](../../../backend/core/agent/src/ledger.js) | Append-only run chain: `canonical`, `entryHash`, `appendRun`, `readChain`, `verifyChain`. Each entry hashes its predecessor, so a rewritten history fails verification |
| [`src/manifest.js`](../../../backend/core/agent/src/manifest.js) | Reproducibility record: `buildManifest`, `sha256`, `hashFile`, `gitCommit`. Pins the tree, model and charter a score belongs to |
| [`src/analyse.js`](../../../backend/core/agent/src/analyse.js) | Scoring: `levelOf`, `byCase`, `rollup`, and `gate`, which compares a run against a baseline within a tolerance |
| [`eval/analyse.mjs`](../../../backend/core/agent/eval/analyse.mjs) | CLI over `ledger.js`, `manifest.js` and `analyse.js`, with difficulty tiers in `eval/difficulty.json` |

The methodology (what a run scores, the three questions one run can answer, and how expectations resolve against the
fleet under test rather than being baked into the battery) is written up in
[`docs/EVALUATION.md`](../../../backend/core/agent/docs/EVALUATION.md).

#### `mdk-site-sizing` joins the skill suite

A new skill in `@tetherto/mdk-skill` turns a plain description of a site (device counts, families, constraints) into a
Kernel/Worker/Gateway layout, reading the benchmark harness's measured envelopes rather than guessing, and ships its own
`references/`, `scripts/` and eval set.

#### A site security blueprint

[`docs/guides/security/index.md`](../../guides/security/index.md) documents how to secure an enterprise MDK site assembled
from UI, Gateway, Kernel and Workers. It opens by stating plainly what MDK does *not* provide (no user identity at any
tier, every plugin route served to any caller) and covers the steps and options for closing that at deployment time.

#### Elsewhere

- **`Loader` gains an `inline` prop**: renders an inline activity indicator instead of a block loading state, for use
  inside a flow of content
- **Scaffolded plugins get a plugin-owned MDK client**: `templates/plugin/lib/client.js`
  builds it from the ambient Gateway context, so controllers import the module and never take `mdkClient` from a services bag
- **A scaffold smoke test in CI**: `scaffold-checks.yml` in `.github/workflows/` scaffolds a plugin with
  the CLI, boots it behind a real Gateway and asserts a 200, backed by `examples/backend/mdk-scaffold-e2e`
- **`setup-config.sh` for the benchmark harness**, seeding a runnable config from the checked-in example

### Changed

- **Bundled packages are linked by relative `file:` spec, not a workspace glob.** `addFileDependency` writes
  `file:./workers/<name>` relative to the generated project, so a scaffolded project installs on its own instead of
  depending on being inside this repo's workspace. On Windows, where `path.relative()` returns an absolute path across
  drive boundaries, it falls back to the absolute path rather than emitting a `file:./C:/…` spec that npm resolves under
  the project directory and 404s.
- **`fast-uri` is overridden by range selector rather than a blanket pin**: `fast-uri@>=3.0.0 <3.1.5` → `3.1.5` and
  `fast-uri@>=4.0.0 <4.1.4` → `4.1.4`, so a legitimate future major is not forced to downgrade

### Removed

- **`@tetherto/mdk-ui-cli` (`mdk-ui`)**: the UI-side CLI is gone in its entirety (it was a workspace-private package, so
  nothing published depended on it)
- **The shell template's System Info page**: `src/pages/SystemInfo.tsx` and `src/components/SystemInfoPanel.tsx`, with the
  route and navigation entries that pointed at them

### Security

- **`undici` is pinned to `>= 6.24.0`** at the root, closing the advisory across every workspace member in one place now
  that the tree has a single install root

### Fixed

- **A working agent turn could look frozen**: turn with no streamed text yet rendered nothing, so a slow first token was
  indistinguishable from a stall; the assistant message now shows an inline activity indicator until content arrives
- **`bundledPluginDir` checked the manifest before containment**: a name that escaped the bundled-plugin directory reached
  the manifest check first and failed with the wrong error; containment is now verified first
- **`ERR_MDK_CLIENT_UNAVAILABLE` was detected by a fragile check**, and `resolveProjectPackageDir` carried an unused `kind`
  parameter, both tightened
- **The benchmark harness's config defaults and memory-leak gate** were corrected so a default run reports against the
  thresholds it documents

## v0.10.0

### Overview

- Moves MCP **out of the Gateway entirely**: the Gateway no longer hosts an MCP server or depends on `@tetherto/mdk-mcp`, and
  the standalone MCP server turns a Gateway plugin's routes into tools by reading the plugin's own contract off disk
- Adds **`mdk run mcp`** to the CLI, serving every Gateway plugin declared in `mdk.yaml` as MCP tools from a process of its own
- Narrows **`@tetherto/mdk-agent`** to the four exports a consumer uses, behind an `exports` map
- Closes two Gateway exposures: internal error messages no longer reach clients verbatim, and `?overwriteCache=true` is no
  longer honored for anonymous callers
- Renames the **Op Centre** UI exports to **Op Center**, a breaking change for the five exported constants and the `hooks.json` category
- Adds a **generated reference page for the monorepo's packages**, with each one's purpose and whether it is publishable

### Breaking changes

#### The Gateway no longer hosts MCP

[`@tetherto/mdk-gateway`](../../../backend/core/gateway/README.md) drops its `@tetherto/mdk-mcp` dependency and every MCP code path.
A test in [`no-mcp-coupling.test.js`](../../../backend/core/gateway/tests/unit/lib/no-mcp-coupling.test.js) keeps it that way.

| Removed | Replacement |
| --- | --- |
| `startGateway({ mcp: { port } })` | Run the standalone MCP server: `mdk run mcp`, or `createMcpServer()` from `@tetherto/mdk-mcp` |
| `extraPluginDirs[].autoGenerateMcp` | Pass the same plugin dirs to `createMcpServer()` as `gatewayPluginDirs`. `extraPluginDirs` entries are now a dir or `{ dir, config }` |
| The in-process MCP listener at `port + 100` | The standalone server, which `mdk run mcp` also defaults to the Gateway port `+ 100` |

A stack that relied on `autoGenerateMcp: true` gets no tools after upgrading until it starts the standalone server. The
[`mvp-site`](../../../examples/mvp-site/README.md) example shows the migration: its `--role mcp` process now serves both the
hand-authored tools and the site Gateway plugin's routes on one endpoint (`:3101`), and the separate `:3100` endpoint is gone
from [`.mcp.json.example`](../../../examples/mvp-site/.mcp.json.example) and `config/site.deploy.json.example`.

#### `@tetherto/mdk-mcp` exports change

| Export | Status |
| --- | --- |
| `createMcpServer(root, port, config, pluginDirs, gatewayPluginDirs)` | Gains the optional `gatewayPluginDirs` parameter (see Added) |
| `loadGatewayPluginTools(pluginDir, context)` | New: converts one Gateway plugin's routes into MCP tools without booting a server |
| `startMcpHttpServer` | Removed from the public surface. It has no consumer outside the package now that the Gateway boots no MCP server |
| `generateToolsFromGatewayPlugin` | Removed from the public surface. `loadGatewayPluginTools` covers the same need from a plugin dir |

`@tetherto/mdk-mcp` now depends on `@tetherto/mdk-gateway`, the reverse of the previous direction, so it can reuse the
Gateway's own plugin loader and plugin-context builder instead of copying them.

#### `@tetherto/mdk-agent` exposes only what consumers use

[`index.js`](../../../backend/core/agent/index.js) re-exported 37 names from six modules. It now exports four: `createAgent`,
`EVENT`, `isTerminal` and `AgentEventSchema`. A new `exports` map in
[`package.json`](../../../backend/core/agent/package.json) (`.` and `./package.json`) also closes deep imports such as
`@tetherto/mdk-agent/src/…`. Code that imported `MemorySessionStore`, the charter, the tool-contract helpers or the eval
helpers from the package have no supported path to them in this release.

#### Op Centre renamed to Op Center in the UI public surface

This release replaces British spelling with the American, with no deprecated
aliases, so each old name is removed.

| Package | Removed | Replacement |
| --- | --- | --- |
| `@tetherto/mdk-ui-foundation` | `OP_CENTRE_LIST_THINGS_FIELDS` | `OP_CENTER_LIST_THINGS_FIELDS` |
| `@tetherto/mdk-ui-foundation` | `OP_CENTRE_CONTAINER_WIDGETS_FIELDS` | `OP_CENTER_CONTAINER_WIDGETS_FIELDS` |
| `@tetherto/mdk-ui-foundation` | `OP_CENTRE_CONTAINER_DETAIL_FIELDS` | `OP_CENTER_CONTAINER_DETAIL_FIELDS` |
| `@tetherto/mdk-ui-foundation` | `OP_CENTRE_CABINET_DETAIL_FIELDS` | `OP_CENTER_CABINET_DETAIL_FIELDS` |
| `@tetherto/mdk-react-adapter` | `OP_CENTRE_REALTIME_POLL_INTERVAL_MS` | `OP_CENTER_REALTIME_POLL_INTERVAL_MS` |
| `hooks.json` manifest | `@category op-centre` | `@category op-center` |

The category rename fails silently: a consumer filtering `hooks.json` on `category === 'op-centre'`, as the react-adapter
README used to advise, now gets no hooks back. Change the filter to `'op-center'`.

### Added

#### `mdk run mcp`

The CLI gains an `mcp` run target ([`run.ts`](../../../packages/cli/src/commands/run.ts),
[`runtime.ts`](../../../packages/cli/src/lib/runtime.ts)). It boots `@tetherto/mdk-mcp` pointed at every plugin in
`spec.gateway.plugins`, so each plugin's routes become agent-callable tools with no MCP-specific authoring:

- Listens on `spec.mcp.port`, a new optional field in `mdk.yaml`, else `spec.gateway.port + 100`
- Needs the Kernel already running (`mdk run kernel`), and fails with that instruction when no Kernel key file exists
- Checks its port first and names the `spec.mcp.port` setting to change when it is taken, as the Gateway check does
- Forwards `spec.gateway.config` as the base config layer under each plugin's own `config`, so a plugin reads the same values
  under `mdk run mcp` as under `mdk run gateway`
- Is never part of `mdk run all`: start it explicitly, in its own terminal

`@tetherto/mdk-cli` gains `@tetherto/mdk-mcp` as a dependency, loaded lazily only when this target runs.

#### Gateway plugins as a tool source for the MCP server

`createMcpServer()` takes a fifth parameter, `gatewayPluginDirs`: Gateway plugin dirs (an `mdk-plugin.json` plus routes),
each a plain path or `{ dir, config }`. Their routes are converted into tools
([`lib/from-gateway-plugin.js`](../../../backend/core/mcp/lib/from-gateway-plugin.js)) and merged with the native `mcp-plugin.json`
tools from `pluginDirs` into one tool set:

- Each Gateway plugin gets the same context shape it gets from the Gateway, built by the Gateway's own `buildPluginContext`,
  with `onReady` callbacks fired only once the MCP listener is serving. A callback that throws is warned about and does not
  stop the others.
- Tool ids must be unique across both sources: a collision throws `ERR_PLUGIN_TOOL_DUPLICATE_ID` naming both plugin
  directories, where before only duplicates within a single plugin were caught
- Omitting the parameter behaves exactly as before

#### A generated package reference page

`docs/reference/packages.md` lists the monorepo's packages in four groups (Core, Extensions, UI
and Tools), with each one's purpose and availability: `workspace` for a private package used from a clone, `publishable`
otherwise. Sample and demo packages are left out. It is generated by [`generate-package-catalog.mjs`](../../scripts/generate-package-catalog.mjs)
(`npm run generate:package-catalog`) and kept current by `npm run regenerate-docs`, alongside the other generated pages.

### Changed

- **Gateway error responses have one shape and one sanitizer**: the Fastify error handler and the plugin stream-route catch
  both use `errorResponse()` in [`plugin-adapter.js`](../../../backend/core/gateway/workers/lib/plugin-adapter.js). Every error body
  is `{ statusCode, error, message }`, where plugin stream routes previously omitted `error`. `message` carries the
  error's own text for `ERR_*` codes and for Fastify's 4xx errors (validation, content type, body size), and the status
  text otherwise. A replaced message is logged through the request logger.
- **Repository docs tooling moved under `docs/scripts/`**: `link-check.mjs`, `check-example-paths.mjs`,
  `check-directory-links.mjs`, `check-md-anchors.mjs`, and `lint-md-pr.sh` left the root `scripts/` directory, which is
  gone. The `npm run` script names are unchanged.

### Security

- **Internal error messages reached Gateway clients verbatim**: the masking logic ran in an `onError` hook, where Fastify
  does not allow a reply to be sent, so Fastify's default handler returned every thrown message unmodified. The sanitizer
  now runs as the error handler (see Changed).
- **Any caller could force a cache bypass**: `?overwriteCache=true` made the Gateway skip the request cache and fetch fresh
  data from the Kernel on every cached route. It is now honored only when it is literally `true` and the request carries an
  `Authorization` header, which also stops `?overwriteCache=false` bypassing the cache on routes without a query schema.
  The Gateway does not validate the header itself, so a route whose controller checks no token still accepts any value, as
  [`docs/guides/security/index.md`](../../guides/security/index.md) now states.

## v0.11.0

### Overview

- Makes the **Kernel allowlist work for Gateway plugins**: every plugin's client now dials Kernel with the Gateway's persistent DHT
  key, the one the Gateway publishes as `status.rpcClientKey`, so one allowlist entry admits the whole Gateway and survives restarts
- Moves the **default data root from `os.tmpdir()/mdk` to `~/.mdk`**, created owner-only, so Kernel, Gateway and Worker identity
  seeds no longer sit in a shared temp directory
- Has `@tetherto/mdk-client` report a Kernel it cannot reach as **`ERR_MDK_CLIENT_UNAVAILABLE` on every request**, not only on
  connect
- Adds a **relaxed tool-admission mode to `@tetherto/mdk-agent`** (`strictToolGating: false`) so a domain agent on a stronger model
  can admit standard MCP tools, plus charter provenance on sessions and eval manifests

### Breaking changes

#### Default data root moves to `~/.mdk`

[`@tetherto/mdk-core`](../../../backend/core/mdk/README.md) now roots its local state in the user's home directory instead of the OS temp
directory.

| Default                      | Before                        | Now                   |
| ---------------------------- | ----------------------------- | --------------------- |
| `getKernel()` `opts.root`    | `os.tmpdir()/mdk`             | `~/.mdk`              |
| `startGateway()` `opts.root` | `os.tmpdir()/mdk/gateway`     | `~/.mdk/gateway`      |
| `DEFAULT_TOPIC_FILE`         | `os.tmpdir()/mdk/.dht-topic`  | `~/.mdk/.dht-topic`   |
| `DEFAULT_KEY_FILE`           | `os.tmpdir()/mdk/.kernel-key` | `~/.mdk/.kernel-key`  |

State under the old location is not read after upgrading. A stack that relied on the defaults starts with a fresh Kernel store, a new
DHT topic and a new Gateway identity, so an existing `auth.whitelist` entry for the Gateway no longer matches: allowlist the new
`status.rpcClientKey`, or pass `opts.root` to keep the previous directory. To run several examples side by side, [give each process its
own `HOME` rather than its own `TMPDIR`](../../guides/miners/troubleshooting.md).

### Added

#### Caller keypair for `@tetherto/mdk-client`

[`createMdkClient(config)`](../../../backend/core/client/README.md) reads a new optional `config.kernelKeyPair`, either a DHT keypair
`{ publicKey, secretKey }` or a function returning one, and dials Kernel with it so the allowlist can name the caller. Without it the
caller key is random per process, as before. `createRawMdkClient({ hrpc })` takes the same value as `hrpc.keyPair`. A Gateway plugin's
`config` has it folded in (see Fixed), and [`docs/guides/gateway/apps.md`](../../guides/gateway/apps.md) lists it with
`kernelKey` and `kernelBootstrap`.

#### Relaxed tool admission and charter provenance in `@tetherto/mdk-agent`

`createAgent()` takes four new options, documented in [`README.md`](../../../backend/core/agent/README.md) and
[`docs/TOOLS.md`](../../../backend/core/agent/docs/TOOLS.md).

| Option             | Default | Effect                                                             |
| ------------------ | ------- | ------------------------------------------------------------------ |
| `strictToolGating` | `true`  | `false` admits standard MCP tools: any identifier-shaped name, no `_meta['x-mdk-agent']` block required, widened parameter types (date-time, UUID, id-shaped names, arrays of enums or refs) and no mandatory defaults |
| `capability`    | `'small'`, or `'mid'` when `strictToolGating` is `false` | Relaxed admission refuses `'small'` and throws at `createAgent()` |
| `charter`          | The built-in charter | Alias for `system`. When both are given, `charter` wins. An empty or non-string value throws |
| `charterVersion`   | `'v2'` for the built-in charter, `'custom'` for an override | Version stamp carried on the agent and every session |

Relaxed admission keeps the approval gate fail-safe. A tool with no `readOnlyHint` is treated as a write, and a tool named with a
mutating verb (`create`, `delete`, `exec`, `restart` and similar) is treated as a write even when it claims to be read-only. A tool
admitted without an `x-mdk-agent` block at the current contract version skips the result-contract check, since it never declared one.

The strict vocabulary also gains two entities, `report` and `measurement`, so `<verb>_report` and `<verb>_measurement` tools now pass
strict admission.

Eval runs record the configuration they ran under: the manifest gains `charterVersion`, `charterSha256` (a hash of the exact system
prompt) and `strictToolGating`, and `mdk-agent eval` passes the agent's values through.

### Changed

- **`@tetherto/mdk-client` wraps Kernel request failures.** A call through `createMdkClient` that fails without an `ERR_*` code now
  rejects with `ERR_MDK_CLIENT_UNAVAILABLE` (or the `opts.errorCode` override), keeping the original error as `cause`. Errors that
  already carry an `ERR_*` code pass through unchanged. Code that matched raw transport errors from a lost Kernel connection should
  match the code instead. The Gateway keeps serving HTTP while Kernel is unreachable, and Kernel-backed routes return that code until it
  is back, as the [security guide](../../guides/security/index.md) now describes.
- **The `auth-whitelist` example is a two-run exchange.** The first run starts Kernel
  open and lets the Gateway publish its persistent key. The second run allowlists that key, so the same Gateway is admitted and every
  other caller is refused.

### Security

- **Identity seeds stay owner-only.** `@tetherto/mdk-core` creates its data directories with mode `0700`, and the Worker runtime
  creates its `storeDir` with mode `0700` and writes new persistent seed files with mode `0600`
  ([`worker-runtime.js`](../../../backend/core/mdk-worker/lib/worker-runtime.js)). Together with the move out of the shared temp directory
  (see Breaking changes), another local user can no longer read a seed and present the Gateway's or a Worker's identity.

### Fixed

- **Allowlisting `status.rpcClientKey` now admits Gateway plugins.** The Gateway already published that key, but each plugin's client
  dialed Kernel with a random key of its own, so a non-empty `auth.whitelist` refused every plugin. The plugin context now hands each
  client the Gateway's persistent keypair through `config.kernelKeyPair`
  ([`plugin-gateway.js`](../../../backend/core/gateway/workers/lib/plugin-gateway.js)). The keypair is resolved when the client connects, and a
  host without a DHT, such as the standalone MCP server, still dials with a random key. The Gateway, Kernel and security docs now say
  where to read the key and that it survives restarts.

## v0.12.0

v0.12.0 will be released in two parts. Firstly this early release to support the public release of
npm packages. Further to that, a patch will be released providing documentation for v0.12.0.

### Overview

- Replaces **Gateway plugins with MDK apps**: each app runs in its own `@tetherto/mdk-app-runtime` process, the Gateway only
  reads its route table and forwards requests over HRPC, and stacks declare apps under `spec.apps` instead of
  `spec.gateway.plugins`
- Makes **Kernel and Worker admission fail-closed**: an empty allowlist admits nobody, allowlist entries carry `read`, `write`
  or `admin` roles, and processes on one machine admit each other through a shared trusted-keys directory
- Stops the Kernel **auto-retrying unconfirmed commands** and adds declared command **verification**, so a command result says
  whether the device accepted it, finished it, and was seen in the requested state
- Adds **`mdk add app|worker`** and **`mdk validate app|worker`** to the CLI, and lets the operator shell load the UIs of
  installed apps
- Scaffolds **TypeScript 7** projects: `mdk create dashboard` and `mdk create app` set up `typescript@^7.0.2`, and the
  dashboard lints with type-aware oxlint instead of ESLint
- Narrows **`@tetherto/mdk-react-devkit`** to its generic surface: the Pool Manager, the Explorer, the Reporting tool, the
  vendor container widgets, Inventory and Repairs, the page-level `Alerts` and `ContainerDetail`, and the utils, constants
  and types nothing used leave the package (779 exports), and **`@tetherto/mdk-react-adapter`** drops every data hook that called a route no MDK backend serves
  (335 exports), and **`@tetherto/mdk-ui-foundation`** drops its `./presets/mining` entry point and the device-action builders
- Builds the UI packages with **TypeScript 7**: the published `.d.ts` files keep the source's quote style, list union members
  in a stable order, and keep JSDoc on memoised components; the exported types are unchanged

### Breaking changes

#### Gateway plugins become apps

The in-process Gateway plugin model has evolved to simplify how apps integrate with plugins. Plugins are recognized now as route tables (REST API), serving an app. An app provides the UI surface and is composed of a package with a `mdk-app.yaml` manifest and a route table (plugin)
(`plugin/mdk-plugin.json`), and runs in its own [`@tetherto/mdk-app-runtime`](../../../backend/core/app-runtime/README.md) process.
The Gateway reads each app's route table and forwards every request to that runtime over HRPC, so it runs no app code.

| Before                                          | Now                                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `startGateway({ extraPluginDirs })`             | `startGateway({ apps: [{ name, appDir, keyFile, mount? }] })`; `extraPluginDirs` throws `ERR_GATEWAY_EXTRA_PLUGIN_DIRS_UNSUPPORTED` |
| Plugin routes served at the Gateway root        | App routes mount under `/apps/<name>`; `mount: '/'` keeps them at the root               |
| `spec.gateway.plugins` in `mdk.yaml`            | `spec.apps: [{ name, package, config?, mount? }]`; the old key is rejected with a ready-to-paste `spec.apps` snippet |
| `mdk create plugin <name>` into `plugins/`      | `mdk create app <name>` into `apps/`                                                     |
| `@tetherto/mdk-plugin-agent`, `@tetherto/mdk-plugin-demo` | `@tetherto/mdk-app-agent`, `@tetherto/mdk-app-demo` under `backend/apps/` |
| `createMcpServer(..., gatewayPluginDirs)`       | `createMcpServer(..., apps, options)`; `loadGatewayPluginTools` is removed               |

`@tetherto/mdk-plugins` is removed with its bundled `auth`, `site-hashrate`, `site-monitor` and `telemetry` plugins, and so is
`bundledPluginDir()` in `@tetherto/mdk-core`. A stack that needs those routes ships them in an app of its own. A Gateway with
no runtime key for an app answers `503 ERR_APP_RUNTIME_UNAVAILABLE`. The agent app's default MCP URL moves from port `3008` to
the Gateway port plus 100 (`3947`). The [Gateway apps guide](../../guides/gateway/apps.md) covers the model.

#### Admission is fail-closed

- **Kernel**: an empty `hrpc.whitelist` admits nobody. An entry is a hex key (full access) or `{ key, roles }` with roles
  `read`, `write` and `admin`, and a caller outside its roles gets `ERR_KERNEL_ACTION_FORBIDDEN`. `hrpc.allowAll: true` is a
  development escape hatch that logs a warning. `KernelManager` gains `allowKey`, `revokeKey`, `listAllowedKeys`,
  `allowWorkerKey` and `getClientPublicKey`.
- **Worker discovery**: only keys on `discovery.workerKeys` register from the DHT topic, unless `discovery.allowAnyWorker: true`
- **Workers**: `WorkerRuntime` refuses to start without `allowedKeys` (`ERR_WORKER_ALLOWED_KEYS_REQUIRED`) unless
  `allowAll: true`, and rejects callers that are not on the list (`ERR_WORKER_CALLER_NOT_ALLOWED`). Every in-repo Worker boot
  helper (`startAvalonWorker`, `startOceanPoolWorker` and the rest) takes the new `allowedKeys` and `allowAll` options.
- **Trusted-keys directory**: `getKernel()` publishes `kernel.pub` to `<root>/.trusted-keys` (`DEFAULT_TRUSTED_KEYS_DIR`) and
  admits every other `<name>.pub` there. `startGateway()` publishes `gateway.pub`, and the CLI publishes the MCP server, app runtime
  and CLI keys. `trustedKeysDir: false` turns this off.
- **Caller identity**: the Kernel takes the caller from the transport key and overwrites `requesterId` and non-admin `voter`

To upgrade, allowlist every Gateway, MCP server, CLI and app runtime key (or keep them on one machine and let the trusted-keys
directory admit them), list Workers in `workerKeys`, and give each Worker the Kernel's `getClientPublicKey()`. The
[security blueprint](../../guides/security/index.md) walks through it.

#### Commands are no longer retried

The Kernel never re-sends a command it cannot confirm was delivered. An unconfirmed send settles as `TIMEOUT` with
`ERR_COMMAND_UNCONFIRMED`, and crash recovery marks dispatched or executing commands `TIMEOUT` instead of re-queuing them.
`commandMaxRetries`, the `retries` status field, `ERR_MAX_RETRIES_EXHAUSTED` and `ERR_RECOVERY_EXHAUSTED` are removed. Reconcile
by reading device state back, or declare `verify` on the command (see Added). Terminal results stay readable for
`commandResultTtlMs` (24 hours by default) instead of being deleted on completion.

#### Gateway defaults are tightened

- `trustProxy` defaults to `false`, and the default `GET /echo` route is gone
- Helmet headers and rate limiting (300 requests per minute per IP, `ERR_RATE_LIMITED`) are on, and `bodyLimit` defaults to 1 MiB
- A Host allowlist answers `403 ERR_GATEWAY_HOST_NOT_ALLOWED` for unknown `Host` headers. Loopback on the bound port is always
  allowed, and `allowedHosts: ['*']` turns the check off.
- Routes marked `"auth": true` answer `401 ERR_AUTH_UNAUTHORIZED` unless an `authVerifier` is set; `'loopback'` is built in
- `?overwriteCache=true` needs a verified identity with `cache:overwrite` in its `perms`
- `authorization`, `proxy-authorization` and `cookie` headers are not forwarded to apps
- `common.json.example` drops `orks`, `cacheTiming` and `featureConfig`, adds `trustProxy`, `allowedHosts`, `bodyLimit`,
  `rateLimit` and `appTimeoutMs`, and serves static files only when `staticRootPath` is set

#### Signal handling is opt-in

`getKernel()`, a standalone `startGateway()`, `createMcpServer()`, the pool service and the F2Pool and Ocean Worker boot helpers no
longer install `SIGINT`/`SIGTERM` handlers. Pass `handleSignals: true`, or call `shutdown()` or `stop()` from your own handler.

#### Package entry points

Backend packages that had no `exports` map now declare one with `files`, so deep imports outside these subpaths fail with
`ERR_PACKAGE_PATH_NOT_EXPORTED`.

| Package                | Exported subpaths                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| `@tetherto/mdk-kernel` | `.`, `./protocol/actions`, `./protocol/envelope`, `./protocol/schemas`                        |
| `@tetherto/mdk-client` | `.`                                                                                           |
| `@tetherto/mdk-mcp`    | `.`, `./plugin`                                                                               |
| `@tetherto/mdk-worker` | `.`, `./device`, `./lib/module-context`, `./lib/worker-runtime`, `./mdk-contract.schema.json` |
| `@tetherto/mdk-core`   | `.`, `./lib/local-discovery`                                                                  |

Every package also exports `./package.json`.

#### Other breaking changes

- **`startServices()`** requires `config.repoRoot` (`ERR_MDK_REPO_ROOT_REQUIRED`), refuses to overwrite files it did not generate
  (`ERR_MDK_GENERATED_FILE_CONFLICT`) unless `overwrite: true`, and binds Docker ports to `127.0.0.1` unless `host` is set.
  `initialize()` requires `opts.sources`.
- **Route tables are validated more strictly**: paths start with `/`, `auth` is a boolean, a repeated method and path is
  `ERR_PLUGIN_ROUTE_DUPLICATE_PATH`, a handler outside the app directory is `ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN`, and an
  `http.requestBody` schema validates the body
- **Caller queries are sanitized** in `@tetherto/mdk-core`. `applyFilters` and `projection` reject code and expression operators,
  `opts.*` paths other than `opts.address` and `opts.port`, secret fields and oversized queries (`ERR_QUERY_*`), and `$regex`
  becomes a literal search.
- **The built-in `health` telemetry** returns identifiers only, not `opts`, `env` or `config`
- **`mdk run mcp` hides write tools** unless `--allow-write`, `spec.mcp.allowWrite: true` or `spec.mcp.allowTools` allows them
- **`mdk.yaml` names are stricter**: Worker, stack and dashboard names use lowercase letters, digits, `.`, `_` or `-`
- **`mdk onboard` needs Node 24**, matching the `engines` field every package already declared
- **`WidgetTopRow` takes its alarm categories as a prop.** `alarms` is now `{ title, icon, items }[]`, one entry per badge in
  display order, instead of a `liquidAlarms` / `leakageAlarms` / `pressureAlarms` / `otherAlarms` map over four fixed cooling
  categories. The primitive alarm icons (`TemperatureAlarmIcon`, `FluidAlarmIcon`, `PressureAlarmIcon`, `OtherAlarmIcon`)
  rebuild the old set.
- **`DataLabel` no longer reads the timezone store**: it takes an optional `timezone` prop and defaults to the browser's
  timezone. Pass `useTimezone().timezone` to keep following the user's selection.
- **`CurrentAlerts` skips its sound-notification confirmation modal in `isDemoMode`**
- **`DeviceExplorer` takes its columns as a prop.** `columns` defaults to the miner columns, and `getMinerColumns` is
  exported to extend them. The Container / Miner / Cabinet tabs and their columns are removed with `deviceType`,
  `onDeviceTypeChange`, `renderAction`, `DEVICE_EXPLORER_DEVICE_TYPE` and `DeviceExplorerDeviceType`; add an action
  column through `columns`, and render one explorer per device kind if you need tabs.
- **`Device` lists only the fields the devkit reads**: `id`, `type`, `code`, `tags`, `address`, `info`, `last` and `alerts`.
  Other fields still type-check through its index signature as `unknown`, so narrow them where you read them. `last.snap` is
  a `DeviceSnap` (`stats.status`, `config.firmware_ver`, `config.power_mode`, and an index signature) in place of
  `ContainerSnap`, and `getDeviceData` returns a `DeviceData` without `rack`, `username` or `containerId`.

### Added

#### `@tetherto/mdk-app-runtime`

[`backend/core/app-runtime`](../../../backend/core/app-runtime/README.md) hosts one app per process and ships the `mdk-app-runtime`
binary. It exports `createAppRuntime`, `getOrCreateSeed`, `createRuntimeClient`, `pipeToResponse`, `loadAppManifest`,
`validateAppManifest` and `resolvePluginDir`. A runtime admits only the keys in `allowedKeys` or `allowedKeyFiles`, and the
Gateway writes the one key it presents to every runtime to `gatewayKeyFile`.

#### Command verification

A contract command can declare `verify: { telemetry, param, withinMs }`. The Kernel reads the device back after the command
and reports `verification.state` as `PENDING`, `VERIFIED`, `UNVERIFIED` or `NOT_DECLARED`, separately from acceptance and the
terminal state. `@tetherto/mdk-client` gains `getCommandStatus(commandId)`. The Avalon `setPowerMode` command declares one.

#### `@tetherto/mdk-worker` validators

`validateContract(contract, { dir?, semantic })` returns `ERR_CONTRACT_*` strings, and `validateParams(declared, params)` returns
`ERR_PARAM_*` strings. `WorkerRuntime` now rejects a command whose parameters do not match the contract before the handler runs.

#### CLI

| Command                        | What it does                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `mdk add app\|worker <source>` | Installs a package from npm or GitHub (`--ignore-scripts --save-exact`), validates it, then adds it to `package.json` and `mdk.yaml`. A refused package changes nothing. |
| `mdk validate app <name>`      | Checks `mdk-app.yaml`, the route table and its handler files, and the built UI                  |
| `mdk validate worker [name]`   | Checks `mdk-contract.json` against the schema and semantic rules. `--path` checks any directory, and `--smoke` adds behavioural checks against a mock device. |
| `mdk create app <name>`        | Scaffolds an app with `mdk-app.yaml`, a route table, a controller and a starter React UI        |
| `mdk run app <name>`           | Runs one app. `mdk run` starts every `spec.apps` entry, and `mdk run dashboard` passes them to the shell. |

`mdk run` holds a single-instance lock per process under `.mdk/run/`, and `mdk status` lists apps and their mounts. `spec.mcp`
gains `allowWrite`, `allowTools`, `token` and `identity`, and `${VAR}` placeholders in app, Gateway and MCP config resolve from
the environment, then the project `.env`. `mdk onboard` writes secret answers to `.env` (mode `0600`) and keeps a placeholder in
`mdk.yaml`. `mdk --help` groups commands, and every command has examples.

#### Skill suite

`@tetherto/mdk-skill` ships two new skills: `mdk-create-app` for the app package workflow, and `mdk-publish-security` for a
pre-publish audit of a package. The existing skills describe apps instead of Gateway plugins.

#### App UIs in the operator shell

An app can ship a UI that the shell loads at runtime. The app's `ui/index.js` default-exports a module built with
`defineMdkApp({ id, displayName, routes, panels })`. The shell lists installed apps from `/app-ui.json`, mounts their pages
under `/app/<name>/` with sidebar entries, and renders their panels on the home page. Shared modules (React, React Router,
TanStack Query and the MDK UI packages) come from the shell through an import map.

| Package                       | New exports                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `@tetherto/mdk-react-adapter` | `defineMdkApp`, `MdkAppProvider`, `useMdkApp`, `useInstalledAppUis`, `useInstalledAppPanels`, `loadAppUi`, `loadAppUis`, `checkAppUiModule`, `MDK_APP_PANEL_SLOT` and their types |
| `@tetherto/mdk-ui-foundation` | `MDK_APP_SHARED_MODULES`, `MDK_APP_UI_BASE`, `MDK_APP_UI_MANIFEST`, `fetchAppManifest`, the `InstalledApp` types, and the `./app-shared-modules` and `./app-ui-paths` subpaths |
| `@tetherto/mdk-react-devkit`  | `getContainerName`                                                                                |

#### Other additions

- `startGateway()` takes `authVerifier`, `allowedHosts`, `trustProxy`, `bodyLimit`, `rateLimit`, `helmet`, `trustedKeysDir`,
  `trustedKeyName`, `gatewayKeyFile` and `handleSignals`
- `@tetherto/mdk-client` actions take an optional trailing `{ timeout }`, requests time out after 30 seconds by default
  (`ERR_MDK_REQUEST_TIMEOUT`), and Worker replies are validated (`ERR_MDK_RESPONSE_INVALID`)
- `@tetherto/mdk-core` exports `libStats` and the query helpers `sanitizeQuery`, `escapeRegex` and `redactSecrets`
- `@tetherto/mdk-agent` sessions accept an abort `signal`, and the agent app stops a turn when the client disconnects
- The `mvp-site` example runs the external miner Workers `whatsminer-mdk-worker` and `antminer-mdk-worker` and the external pool
  Workers `emcd-mdk-worker`, `spiderpool-mdk-worker` and `foundry-mdk-worker` as commit-pinned git dependencies, names any that
  are missing at boot, and adds a Miners page

### Changed

- **`LabeledCard`** no longer adds a tooltip when its label is the string "Miners with error". Pass the new `labelTooltip`
  prop to put a tooltip on any label.
- **`ErrorBoundary`**'s default fallback renders an inline `ErrorCard` (titled "Error in" plus `componentName`, then the error
  message) above the stack trace, so a caught error looks like every other error card.
- **Antminer support moves to the manufacturer's Worker.** The in-repo `@tetherto/mdk-worker-antminer` is replaced by the
  external `antminer-mdk-worker` package, hosted on `WorkerRuntimeV2`. The `mvp-site` example's
  [`antminer-adapter.js`](../../../examples/mvp-site/backend/antminer-adapter.js) keeps a compatible `startAntminerWorker()`, and the
  [Antminer guide](../../guides/miners/run-antminer-worker.md) describes the setup.
- **The in-repo Worker packages are private** (`"private": true`), so they run from the workspace and are not published
- **The legacy thing and adapter Worker surface is deprecated.** `opts.services`, `createWorkerInfra`, the `*Service` classes and
  the `Thing`, `Miner`, `Container`, `PowerMeter` and `Sensor` bases still work. New Workers use `WorkerRuntimeV2`.
- **`mdk create dashboard`** defaults `--ref` to the CLI's own release tag instead of `main`
- **`installSkills()`** replaces an existing skill directory only when it carries the suite marker, refuses to install through a
  symlinked `.claude` or `.cursor` directory, and reports skipped directories in `skipped`. `mdk skill add` prints them as a
  warning.
- **The README quickstart** runs `examples/mvp-site` under PM2

### Removed

#### `@tetherto/mdk-react-devkit`

The root and `./domain` entry points drop 779 exports, plus three duplicates that merge into the components they duplicated
(`StatsExport`, `ChartWrapper`, `SecondaryStatCard`). `./primitives` drops only the duplicate `Separator` re-export. There is no
drop-in replacement for the removed views: build them in your app on top of the primitives, fed by your own Gateway routes.

| Area                                           | Removed                                                         | Kept                                                              |
| ---------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| Pool Manager, actions sidebar, pending actions | 80 exports, including `PoolManager`, `ActionsSidebar`, `PendingActionsButton`, `AssignPoolModal` and `usePoolConfigs` | `AlarmsBellButton`, `ProfileMenu` |
| Explorer                                       | 95 exports, including `ExplorerLayout`, `ExplorerDetail`, the vendor control and settings panels, and `useExplorerData` | `MinerMetricCard`, `MinersActivityChart`, `SecondaryStatCard`, `SingleStatCard` |
| Reporting tool                                 | 291 exports, including `Cost`, `Ebitda`, `EnergyBalance`, `EnergyReport`, `HashBalance`, `Hashrate`, `OperationalDashboard`, `SubsidyFee` and their hooks | `TimeframeControls`, `ReportTimeFrameSelector`, `useFinancialDateRange` |
| Container widgets                              | 56 exports, including `ContainerWidgets`, `ContainerCharts`, `Socket`, `TanksBox` and `useContainerThresholds` | `GenericDataBox`, `EnabledDisableToggle` |
| Inventory and Repairs                          | 72 exports, including `MovementDetailsModal`, the spare-parts modals, `RepairLogChangesSubRow` and the spare-parts constants | — |
| Page features                                  | `Alerts`, `AlertsProps`, `ContainerDetail`, `ContainerDetailPlaceholder` and their prop and tab types | `CurrentAlerts`, `HistoricalAlerts` |
| Duplicate components                           | `StatsExport`; `ChartWrapper`; `SecondaryStatCard`; `Separator`, a bare re-export of `@radix-ui/react-separator` | `ExportButton` (its `onExport` may now return a promise), `ChartContainer` (now with `loader` and an element `emptyMessage`), `SingleStatCard` (new `compact` variant and `className`), `Divider` |
| Unused utils, constants and types              | 177 exports nothing in the toolkit used, including `ROUTE` / `ROUTE_TITLES_MAP`, `AUTH_CAPS`, the `Device` sub-types, `Container`, `ContainerSnap`, `LvCabinetRecord`, the action-name, chart, range and date-format constants, `useUpdateExistedActions`, the cabinet and power-mode utils, and the finance, metrics and config types | — |

To replace `<Alerts>`, compose `CurrentAlerts` and `HistoricalAlerts`. Both are controlled, so the page owns `localFilters`,
`filterTags` and `dateRange` and passes them to each; `initialSeverity` becomes an initial `localFilters` of `{ severity }`.
The `.mdk-alerts-page` wrapper class is gone.

To replace `<StatsExport onCsvExport={a} onJsonExport={b} />`, pass one handler to
`<ExportButton onExport={(format) => (format === 'csv' ? a() : b())} />`. When it returns a promise, the button shows a spinner and
stays disabled until it settles; a rejection clears the spinner and is not rethrown, so report the failure inside the handler.
`hideLabel` has no equivalent. For `Separator`, use `Divider`, which wraps the same Radix root and adds dashed, dotted and label
variants.

`ChartWrapper` becomes the `ChartContainer` it was nested in: `isLoading` → `loading`, `customLoader` → `loader`,
`customNoDataMessage` → `emptyMessage` (a string or an element), and `empty={useChartDataCheck({ data, dataset })}` in place of its
`data` / `dataset` props. `useChartDataCheck` is still exported. `<SecondaryStatCard name value />` becomes
`<SingleStatCard variant="compact" name value />`, which renders the same tile.

The domain `Alert` type is renamed `AlertRecord`. It shared a name with the `Alert` component, so `import type { Alert }` from
the package root resolved to the component.

`SITE_OVERVIEW_STATUSES` is still exported by `@tetherto/mdk-ui-foundation`. The blueprints, the `./blueprints.json` export and
the UI registry's `dashboards` category are removed, and `react-selecto` is no longer a dependency.

#### `@tetherto/mdk-react-adapter`

The package drops 335 exports: every data hook that called a `/auth/*` route no MDK backend serves (`list-things`,
`tail-log`, `history-log`, `actions`, `pools`, `miners`, `site`, `global`, `thing-*`, `featureConfig`, `userinfo`, ...), with
their option and result types, `poll-intervals`, `chart-points` and `hooks-types`, and `useActions`, the hook over the
removed actions store.

| Area                         | Removed                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| Alerts and incidents         | `useActiveIncidents`, `useCurrentAlertDevices`, `useHistoricalAlerts`                           |
| Site and dashboard           | `useSite*`, `useSitesOverview*`, `useHashrateChartData`, `useConsumptionChartData`, `usePowerModeTimelineData`, `useDashboardDateRange`, `useDashboardTimeRange`, `useDashboardExport`, `useSystemInfo` |
| Pools and miners             | `usePools`, `usePoolRows`, `usePoolStats`, `usePoolConfigsData`, `usePoolBalanceHistory`, `usePoolManagerDashboard`, `useMiners`, `useMinerDevices` |
| Actions and comments         | `useDeviceAction`, `useSubmitSingleAction`, `useSubmitPendingActions`, `useVoteOnAction`, `useCancelAction`, `usePendingActions`, `useLiveActions`, `useThingComment`, `useCurrentUserEmail` |
| Devices and layouts          | `useExplorerList`, `useThingDetail`, `useCabinet*`, `useContainer*`, `usePduLayout`, `usePduViewer`, `useRackLayout`, `useFeatureFlags`, `useNominalConfig`, `useMinerDuplicateValidation`, `useStaticMinerIpAssignment` |

The store, permission, token, timezone, UI-utility and installed-app hooks stay, as do the TanStack Query re-exports. To
replace a removed hook, read the route your Gateway plugin serves with `useQuery`, shape it in `select`, and pass the result
to the devkit component as props; [`examples/mvp-site`](../../../examples/mvp-site/README.md) does this for its `site` plugin.

#### `@tetherto/mdk-ui-foundation`

The `./presets/mining` entry point is removed: the mining query factories (`siteQuery`, `tailLogQuery`, `listThingsQuery`,
`poolsQuery`, the action and thing-comment mutations, ...), the `queryKeys` registry, and the query dialect (op-center,
alert and dashboard builders, Mongo selector composers, container tab matrix, `flattenKernelEnvelope`). The 33 request and
response types for those routes leave the root and `./types` (`ListThingsParams`, `TailLogParams`, `SiteResponse`,
`PoolsResponse`, ...). `API_ENDPOINTS` keeps only the session routes (`auth`, `authToken`, `userInfo`).

| Before (`@tetherto/mdk-ui-foundation/presets/mining`)                                                              | Now                                         |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `gatewayRedirectAuth`, `GatewayRedirectAuthOptions`, `GATEWAY_REFRESH_INTERVAL_MS`, `authTokenMutation`            | `@tetherto/mdk-ui-foundation`               |
| `isMiner`, `isContainer`, `isAntminer`, `isAvalon`, `isWhatsminer`, `appendIdToTag(s)`, `appendContainerToTag`, `removeContainerPrefix` | `@tetherto/mdk-ui-foundation`               |
| `getTimelineOptions`, `DEFAULT_TIMELINE_OPTIONS`                                                                   | `@tetherto/mdk-react-devkit`                |

Change the import path for these; nothing else about them changes.

The root drops 62 more exports that only served the removed pages:

- `actionsStore`, `createActionsStore` and their types, the pending-action voting state (also leaving `./store`)
- the device-action builders (`buildSetPowerModeAction`, `buildRebootAction`, `buildSwitchSocketAction`, ...,
  `buildDeviceActionSubmission`), `DEVICE_ACTION`, `DEVICE_BATCH_ACTION`, `POWER_MODE` and `VOTING_SUBMISSION_TYPE`
- `fetchHistoricalAlertsInChunks`, `breakTimeIntoIntervals`, `mergeAlertsByUuid`, `getLatestSample` and
  `getSignInRedirectUrl`
- the pool, site-status, PDU-layout, live-action and voting types (`PoolsSummary`, `SiteStatusPower`, `PduLayoutItem`,
  `LiveAction`, `VotingActionPayload`, ...), also leaving `./types`, and `CONTAINER_TAB_LABEL`

A write command goes through your app's own Gateway route, which calls `sendCommand` on the Worker.

The "any backend" data layer goes with it: `createResourceQuery`, `createResourceMutation`, `resourceKey`, the endpoint
map (`API_ENDPOINTS`, `EndpointMap`, `getEndpoints`, `endpointUrl`), the URL helpers (`resolvePath`, `appendQuery`,
`buildUrl`, `createGetQueryFn`) and `applySession`. `createMdkQueryClient` and `MdkProvider` drop their `endpoints` and
`fetcher` options; the client always builds its auth-aware fetcher from `auth`, readable with `getFetcher(client)`.
Apps read their Gateway routes with `useQuery`.

#### Examples and CLI

- `examples/full-site` and `examples/backend` are removed, and [`examples/mvp-site`](../../../examples/mvp-site/README.md) is the
  runnable example
- The sample `@tetherto/mdk-worker-demo` is removed
- `mdk-crypto-lib` moves to `examples/mvp-site/lib/mdk-crypto-lib`, and the root `crypto-js` override points there
- The CLI's stub commands are removed: `mdk get`, `mdk describe`, `mdk logs`, `mdk discover`, `mdk mcp register` and
  `mdk manifest`. They did nothing, and `mdk status` reports component state.
- The shell template drops its `_managed/` reference pages (Dashboard, Alerts, Explorer, container detail, Pool Manager, Site
  Overview), and its dev server proxies `/site` to the Gateway

### Security

- **Stats keypaths** are parsed with a forbidden-segment list instead of `new Function`, and stats ops come from an allowlist
- **Device addresses**: remote `registerThing` and `updateThing` reject loopback, link-local, metadata, multicast and unspecified
  addresses (`ERR_THING_ADDRESS_FORBIDDEN`). `thing.allowedAddressCidrs` replaces that policy with an allowlist.
- **Secrets are redacted** from `thing_config`, `list`, `getDeviceMeta`, pool config and Kernel action records
- **Bounded reads**: log reads, pool database reads (10000 rows) and time ranges (9000 buckets, `ERR_TIME_RANGE_TOO_LARGE`) are
  capped
- **Kernel protocol**: payload sizes and `reqVotes` (1 to 10) are limited, a Worker may only write to devices it owns
  (`ERR_DEVICE_NOT_OWNED`), each `workerId` stays bound to the key that first registered it, and Worker errors that are not
  `ERR_*` codes are masked
- **Seed files** that are symlinks, owned by another user or malformed are refused instead of replaced
- **MCP server**: tools for `"auth": true` routes need an `identity` whose `perms` cover the route. Host and Origin are checked, an
  optional Bearer `token` guards `/mcp`, and tool output is wrapped and capped.
- **Dependencies**: a root `katex` 0.19.0 override clears GHSA-238p-pmpm-9mq7, the `@modelcontextprotocol/sdk` floor rises to
  `^1.32.1` (GHSA-6qxp-vccf-f47h), `hono` is declared at `^4.12.34` (GHSA-f23p-vx2j-j53r), and `source-map-js` is pinned at
  1.2.2 (GHSA-68fv-2mgg-jv7q) in every install root

### Fixed

- **`LineChart` draws data that is set before `lightweight-charts` loads.** The chart library loads lazily, and the effect that
  feeds the series ran before the series existed and never ran again, so data that does not change after mount (demo fixtures,
  a one-shot fetch) stayed blank until a timeline was picked. `LineChartCard` and every chart built on `LineChart` were affected.
- **`wrong_miner_pool`** compares each configured pool URL with the URL the miner reports at the same position. It used to fire
  whenever either list was empty, and never when both had pools.
- **Kernel registry**: an unchanged device list no longer rewrites the store, and a stale Worker can no longer unmap another
  Worker's device
- **`mdk status`** passes the Kernel key the client reads, and `mdk run --help` no longer lists `mcp` under `all`
- **The Gateway corestore** lives under the data root instead of the working directory, and `setup-config.sh` keeps existing
  configs unless `-f` is passed

### Dependencies

| Package                                                                | Change                                                                                      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@tetherto/mdk-gateway`                                                | Adds `@fastify/helmet` 13.1.1, `@fastify/rate-limit` 11.2.0 and `@tetherto/mdk-app-runtime`. Drops `@tetherto/mdk-plugins` and `@tetherto/mdk-worker`. |
| `@tetherto/mdk-mcp`                                                    | `@modelcontextprotocol/sdk` `^1.30.0` to `^1.32.1`. Adds `hono`, `@hono/node-server` and `@tetherto/mdk-app-runtime`. |
| `@tetherto/mdk-agent`                                                  | `@modelcontextprotocol/sdk` `^1.30.0` to `^1.32.1`                                          |
| `@tetherto/mdk-client`, `@tetherto/mdk-kernel`, `@tetherto/mdk-worker` | `hyperdht` pinned at 6.34.1 across the workspace                                            |
| `@tetherto/mdk-react-devkit`                                           | Drops `react-selecto`                                                                       |
| Root                                                                   | Overrides add `hyperdht` 6.34.1, `katex` 0.19.0 and `source-map-js` 1.2.2, and move `smol-toml` from 1.9.0 to 1.9.1 |


## v0.12.1

### Overview
- Moves the **UI to zod 4**: `@tetherto/mdk-react-devkit` now peers on `zod` `^4.6.6`, `@hookform/resolvers` `^5.9.2` and
  `react-hook-form` `^7.55.0`, with the same validator messages and exported signatures
- Drops the **`@tetherto/mdk-fonts` package**: apps take JetBrains Mono from `@fontsource-variable/jetbrains-mono`, one variable
  font file per script for every weight
- Clears **four high-severity advisories** published after v0.12.0, in zod, happy-dom, undici and body-parser

### Breaking changes

#### `@tetherto/mdk-react-devkit` peers on zod 4

zod 3 is affected by GHSA-mrhx-c7xc-m3w5 and has no patched release, so the devkit's form stack moves to zod 4.

| Peer dependency       | v0.12.0   | v0.12.1   |
| --------------------- | --------- | --------- |
| `zod`                 | `^3.24.0` | `^4.6.6`  |
| `@hookform/resolvers` | `^4.1.0`  | `^5.9.2`  |
| `react-hook-form`     | `^7.54.0` | `^7.55.0` |

The `validators` helpers and the `loginSchema`, `profileSchema` and `contactSchema` exports keep their signatures and messages.
An app that builds its own zod schemas follows the zod 4 migration: `required_error`, `invalid_type_error` and `errorMap` become
a single `error` option. Under `@hookform/resolvers` 5, a schema whose input and output types differ (for example a field with
`.default()`) needs `useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>`, or the default moved into
`defaultValues`.

#### `@tetherto/mdk-fonts` is removed

Replace `import '@tetherto/mdk-fonts/jetbrains-mono.css'` with an `@font-face` for `'JetBrains Mono'` that points at
`@fontsource-variable/jetbrains-mono`'s files, as [`ui/apps/catalog/src/fonts.css`](../../../ui/apps/catalog/src/fonts.css) and
[`examples/mdk-ui-shell-template/src/fonts.css`](../../../examples/mdk-ui-shell-template/src/fonts.css) do. Declaring the face keeps the
family name devkit's `--font-mono` asks for (Fontsource's own stylesheet registers `'JetBrains Mono Variable'`) and keeps
`font-display: optional`. Without the font, devkit falls back to the system monospace stack.

### Changed

- **JetBrains Mono** loads as one variable woff2 per script covering weights 100 to 800. The Latin file is about 40 KB, where
  the removed package shipped about 53 KB per static weight, and the Latin Extended file (about 15 KB, including ₿) is only
  fetched when a page renders one of its characters. Weight 800 renders as a real weight instead of a synthesised bold. The
  Fontsource subsets do not include box-drawing characters, arrows or geometric shapes such as ▲ ▼ ● ■, which now render in
  the fallback monospace font
- **The UI shell template** and the catalog declare the face in a local `src/fonts.css`; the `mvp-site` example drops the
  unused `@tetherto/mdk-fonts` dependency

### Removed

- **`@tetherto/mdk-fonts`** (`ui/packages/fonts`), with its entries in the UI build and the package reference

### Security

| Advisory            | Package     | Resolution                                                                                         |
| ------------------- | ----------- | -------------------------------------------------------------------------------------------------- |
| GHSA-mrhx-c7xc-m3w5 | zod         | The UI moves to zod 4.6.6 or later; no 3.x release is patched                                      |
| GHSA-834v-8h66-3h79 | happy-dom   | Test environment raised to `^21.0.4` in the UI packages                                            |
| GHSA-xjj6-f33q-929c | undici      | UI lockfile at 7.30.1; the root override floor rises from `>=6.24.0` to `>=8.12.2` (resolves 8.12.3) |
| GHSA-27r3-jxmh-p828 | body-parser | Root lockfile at 2.4.0                                                                             |

body-parser 2.4.0 requires `qs` `^6.16.1`, so the root `qs` security override moves from 6.16.0 to 6.16.1.

### Dependencies

| Package                                                     | Change                                                                                                     |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@tetherto/mdk-react-devkit`                                | `zod`, `@hookform/resolvers` and `react-hook-form` as in the table above (dev and peer); `happy-dom` `^20.0.0` → `^21.0.4` (dev) |
| `@tetherto/mdk-react-adapter`, `@tetherto/mdk-ui-agent`     | `happy-dom` `^20.0.0` → `^21.0.4` (dev)                                                                    |
| `ui/apps/catalog`                                           | Adds `@fontsource-variable/jetbrains-mono` `^5.3.0`, drops `@tetherto/mdk-fonts`, and takes the zod 4 form stack |
| `examples/mdk-ui-shell-template`                            | Adds `@fontsource-variable/jetbrains-mono` `^5.3.0`, drops `@tetherto/mdk-fonts`                           |
| `examples/mvp-site/ui`                                      | Drops `@tetherto/mdk-fonts`                                                                                |
| Root                                                        | Overrides move `undici` to `>=8.12.2` and `qs` to 6.16.1                                                   |


## v0.12.2

### Overview
- Moves the **Ocean minerpool Worker out of this repository** to the partner-maintained `ocean-mdk-worker`, and grows the
  partner Worker registry from 3 entries to 10
- Makes **`permissions` required in `mdk-app.yaml`**, and adds an `mdk-app-rbac` developer skill that derives an app's rules from
  the Kernel calls its code makes
- **Drops three `@bitfinex/*` facilities** from the Kernel, Gateway and core SDK in favour of a `cron-parser` scheduler kept in
  the repository and a direct `lru` dependency
- Reframes the documentation from **"Gateway plugins" to "apps"**, and corrects the install instructions for the device Workers,
  which are not published to npm

### Breaking changes

#### The Ocean minerpool Worker moves out of this repository

`backend/workers/minerpools/ocean/` is deleted. The Worker is now partner-maintained at `ocean-mdk-worker`, listed in
[`backend/workers/external-workers.json`](../../../backend/workers/external-workers.json) and pinned by commit, the same way the other
partner Workers are. `examples/mvp-site` installs it from that pin instead of from the workspace.

Three in-repo references go with it:

| Removed | Where |
| --- | --- |
| `@tetherto/mdk-worker-ocean` | the workspace package, including its mock server, contract and tests |
| `LIB_TYPES.OCEAN_POOL` | `backend/core/mdk/utils/constants.js` |
| the `minerpool-ocean` boot entry (`startOceanPoolWorker`) | `backend/core/mdk/utils/service-bootstrap.js` |

`@tetherto/mdk-worker-ocean` was never published to npm, so nothing changes for an npm consumer. A stack that booted the Worker
from this repository by its `minerpool-ocean` key, or imported `LIB_TYPES.OCEAN_POOL`, installs the partner package and boots it
through its own entry point instead.

#### `permissions` is required in `mdk-app.yaml`

`mdk validate app` now fails when an app manifest omits `permissions`, where before the key was optional and only checked when
present. Declare `permissions: []` for an app that makes no Kernel call. The value is the Kernel access the app uses, as RBAC
rules, and the operator reads it when installing the app.

The Kernel does not enforce the rules in 0.12. They become the app's role from the next minor, so a manifest that already matches
its code needs no further change then.

The app scaffold reflects this: `mdk create app` now writes `permissions: [{ resources: [workers], verbs: [list] }]`, matching the
summary route it generates, instead of an empty list.

#### The Kernel interval facility is removed

`@bitfinex/bfx-facs-interval` is dropped from the Kernel and the core SDK. `KernelManager` no longer creates or exposes
`interval_0`, and `createFacs()` returns two facilities (`store_s1`, `actionApprover_0`) instead of three. Code that reached for
`kernel.interval_0`, or counted the facilities `createFacs()` returns, schedules its own timers.

#### `@tetherto/mdk-react-devkit` declares fewer peers

The peer list goes from seven entries to four: `react`, `react-dom`, `react-hook-form` and `zod`.

| Peer dependency | v0.12.1 | v0.12.2 |
| --- | --- | --- |
| `@hookform/resolvers` | `^5.9.2` | moved to `dependencies` |
| `@testing-library/react` | `^16.1.0` | removed |
| `vitest` | `^4.0.0` | removed |

`npm install @tetherto/mdk-react-devkit` failed with `ERESOLVE` in a fresh project: resolving the `@hookform/resolvers` peer pulled
in its optional schema-adapter chain, which settled on zod 3 and clashed with the devkit's zod 4 peer. The package is only used
inside the devkit's own modals, so it becomes a regular dependency. `zod` stays a peer, since the exported validators return zod
schemas that consumers compose into their own.

`@testing-library/react` and `vitest` were test-only and never needed by a consumer at runtime.

### Added

- **`mdk-app-rbac` developer skill** ([`packages/mdk-skill/src/skills/mdk-app-rbac/SKILL.md`](../../../packages/mdk-skill/src/skills/mdk-app-rbac/SKILL.md)):
  derives an app's `permissions` from the Kernel client calls its code makes, rather than leaving the author to guess them. Its
  `derive-permissions.mjs` scans the app's sources for Kernel client methods, maps each to the resource and verb it needs, merges
  them into the smallest covering rule set, and prints the evidence for every call site. `--check` exits non-zero when the manifest
  declares less than the code uses, `--strict` also flags access no call needs, and `--write` edits `mdk-app.yaml` in place keeping
  its comments. `references/kernel-access.md` documents the resource, verb and client-method vocabulary.
- **`docs/reference/supported-workers.md`**: one catalogue covering miners, containers,
  power meters, sensors and mining pools, partner-maintained and MDK-maintained alike, generated from each Worker's
  `mdk-contract.json`. It replaces `docs/reference/supported-hardware.md`, which covered only devices and left the pools out.
- **Apache-2.0 `LICENSE` file in each of the four UI packages** (`react-adapter`, `react-devkit`, `ui-agent`, `ui-foundation`), so
  the licence travels with the published tarball rather than only with the repository.
- **Pool scheduler unit tests** (`backend/core/mdk/tests/unit/pool.scheduler.test.js`):
  cover an unparseable rule, the fire date passed to the callback, cancellation, and that a far-off cron rule does not arm a
  timer past Node's `setTimeout` ceiling.

### Changed

- **The partner Worker registry grows from 3 entries to 10.**
  [`backend/workers/external-workers.json`](../../../backend/workers/external-workers.json) adds EMCD, Luxor, LuxOS, Ocean, Proto,
  SealMiner and SpiderPool to the existing Antminer, Foundry USA Pool and Whatsminer entries. Each entry pins the partner
  repository at a commit and names the contract file the catalogue reads.
- **The pool scheduler no longer depends on a scheduler facility.** `PoolService` builds its `scheduler_0` from
  `lib/services/pool-utils/scheduler.js`, a cron-string scheduler over
  `cron-parser` that keeps the `add` / `del` / `stop` surface the service already used. Fire dates come from the parser's iterator
  rather than from the current time, so a tick the process slept through still fires once, in order. A delay beyond Node's
  `setTimeout` ceiling of 2^31-1 ms is armed in chunks, where passing it straight to `setTimeout` would clamp it to 1 ms and spin.
- **The Gateway builds its response caches directly.** `WrkServerHttp` constructs five `lru` caches (`lru_10s`, `lru_15s`,
  `lru_30s`, `lru_1m`, `lru_15m`) in its init path instead of registering five `@bitfinex/bfx-facs-lru` facilities. Cache sizes and
  ages are unchanged.
- **The UI package manifests are publish-ready in the repository.** All four carry `license`, `repository`, `publishConfig`,
  `private: false` and a `files` list that excludes `src` tests, specs and test utilities, and their internal `@tetherto/mdk-*`
  dependencies use real `^0.12.2` ranges in place of `*`. The published 0.12.1 tarballs already had most of these fields injected
  at publish time; the repository is now the source of truth for them.
- **The documentation calls Gateway extensions "apps", not "plugins".** The code has used apps since 0.12.0; the prose had not
  caught up. Three pages are renamed with their prose: the Gateway plugin guide becomes
  [`docs/guides/gateway/apps.md`](../../guides/gateway/apps.md), the supported-plugins reference becomes
  `docs/reference/supported-apps.md`, and the `serve-an-endpoint` tutorial becomes
  [`docs/tutorials/see-an-app-serve-data.md`](../../tutorials/see-an-app-serve-data.md).
- **The device Worker READMEs no longer claim an npm install that does not work.** Eight Worker READMEs (ABB, Antspace, Avalon,
  Bitdeer, F2Pool, Satec, Schneider, Seneca) said `npm install @tetherto/mdk-worker-<name>`, which returns `E404`: these are
  workspace packages, not published ones. Each now says so and gives the clone-and-install path, pointing at
  [`backend/workers/docs/install-pattern.md`](../../../backend/workers/docs/install-pattern.md) for what a Worker package ships.

### Removed

- **The per-release notes files.** `docs/reference/release-notes/` and its 13 files are deleted, and the README no longer links
  them. They restated what [`CHANGELOG.md`](../../../CHANGELOG.md) already records, so the two drifted; the changelog is now the single
  record of what shipped in a release.

### Security

- `fastify` moves to 5.12.7 and `fast-uri` to 4.2.3 through root `overrides`, clearing GHSA-389g-gv7q-r4x8 (`fastify`) and
  GHSA-w74x-v6f9-j3xg, GHSA-wjr9-j795-jxcr, GHSA-xhq7-xmqj-769h and GHSA-333x-w4r6-6crp (`fast-uri`). Three Workers pin `fastify`
  at an exact version and `ajv` asks for `fast-uri@^3.0.1`, so neither moved on a lockfile refresh alone.
- `vite` moves to 6.4.5 in `examples/mvp-site/ui`, clearing GHSA-587h-7wmj-h5pm, GHSA-rq7h-c2jc-7f22, GHSA-r825-w8mm-5pxw,
  GHSA-698v-4r3x-3vcv and GHSA-9jrq-w75r-8gcw.
- `vitest` and its `@vitest/*` packages move to 4.1.12 in `ui`, clearing GHSA-qxg6-89mg-rqv8 and GHSA-xp26-3454-mjgp in
  `@vitest/mocker`.

### Dependencies

| Package | Change |
| --- | --- |
| `@tetherto/mdk-core` | Drops `@bitfinex/bfx-facs-interval` and `@bitfinex/bfx-facs-scheduler`. Adds `cron-parser` 5.10.2 |
| `@tetherto/mdk-gateway` | Drops `@bitfinex/bfx-facs-lru`. Adds `lru` 3.1.0. `@tetherto/svc-facs-httpd` `^2.0.0` to `^2.0.2` |
| `@tetherto/mdk-kernel` | Drops `@bitfinex/bfx-facs-interval` |
| `@tetherto/mdk-react-devkit` | `@hookform/resolvers` moves from `peerDependencies` to `dependencies`. Drops the `@testing-library/react` and `vitest` peers |
| `@tetherto/mdk-react-adapter`, `@tetherto/mdk-ui-agent` | Internal `@tetherto/mdk-*` dependencies move from `*` to `^0.12.2` |
| `examples/mvp-site` | Drops `@tetherto/mdk-worker-ocean`. Adds `ocean-mdk-worker`, pinned by commit |
| Root | Overrides add `fastify` 5.12.7 and `fast-uri` 4.2.3 |


## v0.13.0

### Overview
- Adds **authentication and authorization** across the stack: two new packages, [`@tetherto/mdk-identity`](../../../backend/core/identity/README.md) (token issuer and JWT
  verification) and [`@tetherto/mdk-rbac`](../../../backend/core/rbac/README.md) (policy written as `spec.rbac` in `mdk.yaml`), enforced at the Kernel, Gateway and MCP server
- Every **Kernel HRPC request now needs an access token** and is evaluated against the policy in force, per device or Worker it touches
- Routes **device writes through the Kernel** and keeps an append-only log of every command attempt and its outcome
- Introduces **Worker contract schema v1**: a `contractVersion` stamp opts a contract into strict validation of canonical units and numeric parameter bounds,
  while contracts without it keep working and report the same findings as warnings
- Adds a **private HyperDHT bootstrap and a DHT bind host**, so a site can run on one machine or an isolated LAN with no public DHT
- Publishes **measured benchmark results and operating envelopes**, and moves the two sample apps out of this repository

### Breaking changes

#### Every Kernel request must carry an access token

The Kernel authorizes every HRPC request through [`KernelAuthorizer`](../../../backend/core/kernel/lib/transport/authorizer.js). Sign-in actions (`auth.*`) pass
through so the issuer can authenticate them itself. Every other action needs an access token in `envelope.auth`, issued by that Kernel and, when bound, bound
to the caller's transport key. The token's identity is then evaluated against the `spec.rbac` in force, as the action's resource and verb, for each instance it
touches: a device as family, brand, worker and device; a Worker as family, brand and worker. A command scoped to a Worker or rack is checked for every device
that Worker owns.

An `envelope.actor` (an app acting for the user its Gateway route authenticated) adds a second check: the operator's access token must also be a current user
token from the same issuer, bound to no transport key, and both identities must be allowed.

Anything the Kernel cannot resolve, such as an unknown device or a Worker that is not ready, is evaluated with no instance name, so a rule scoped by
`resourceNames` never matches it.

A deployment that previously spoke to the Kernel without a token has to provision identity and policy first. `mdk rbac init` writes a starter `spec.rbac`, and
`mdk user add` creates the first operator. `mdk run` refuses to boot a Kernel whose policy binds nobody, or whose policy nobody is allowed to write, rather than
starting a site no one can administer.

#### The sample apps leave the repository

`backend/apps/agent` and `backend/apps/demo` are gone, along with the `backend/apps/*` entry in the root workspace list. Both were `private: true` and were never
published to npm, so no package disappears from the registry, but a clone no longer carries them. They now live in their own repositories, `mdk-app-agent` and
`mdk-app-demo`. Anything that referenced those paths, including local `mdk-app.yaml` stacks, needs repointing.

### Added

#### Identity: `@tetherto/mdk-identity`

The token issuer and verifier shared by the Kernel, Gateway and MCP server.

| Module | Responsibility |
| ------------------- | ------------------------------------------------------------------ |
| `lib/issuer.js`     | Users, service accounts and rotating refresh tokens |
| `lib/verifier.js`   | Access-token verification for the Gateway, MCP server and Kernel |
| `lib/jwt.js`        | JWT signing and parsing |
| `lib/keys.js`       | Signing keys and their rotation |
| `lib/passwords.js`  | Password hashing and verification |
| `lib/assertion.js`  | Service-account assertions |
| `lib/http.js`       | HTTP helpers for the sign-in routes |

#### RBAC: `@tetherto/mdk-rbac`

Validates `spec.rbac` from `mdk.yaml` and evaluates callers at the Gateway, MCP server and Kernel.

| Module | Responsibility |
| ------------------- | ------------------------------------------------------------------ |
| `lib/validate.js`   | Strict validation that collects every problem at once, with its path in `mdk.yaml` |
| `lib/policy.js`     | Policy compilation and caller evaluation |
| `lib/store.js`      | The policy in force, persisted and hot-applied |
| `lib/app-grant.js`  | The role, binding and service account an app needs for its declared permissions |
| `lib/routes.js`     | Gateway route to resource and verb mapping |
| `lib/vocabulary.js` | Kernel resources and the verbs each one accepts |
| `lib/glob.js`       | Resource pattern matching |

Subjects are `User`, `Group` or `ServiceAccount`, and enforcement is `deny`. A policy that fails validation is never loaded: the caller refuses to boot, and a
live apply keeps the last good version.

#### Kernel protocol actions, exports and the write-command log

New actions in [`lib/protocol/actions.js`](../../../backend/core/kernel/lib/protocol/actions.js):

| Group | Actions |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| Sign-in | `auth.login`, `auth.refresh`, `auth.token`, `auth.logout`, `auth.jwks` |
| Policy | `rbac.get`, `rbac.apply` |
| Identity administration | `identity.user.list`, `identity.user.upsert`, `identity.user.delete`, `identity.sa.list`, `identity.sa.upsert`, `identity.sa.delete`, `identity.keys.rotate` |
| Command history | `command.log` |

[`lib/modules/command-log/index.js`](../../../backend/core/kernel/lib/modules/command-log/index.js) is an append-only record of every `command.request` the Kernel
sees. It writes one `attempt` entry per request, carrying the caller key and roles, the command, its target, and its parameters with secrets redacted, marked
`QUEUED` or `REJECTED` with the error, and one `settled` entry per terminal outcome. Entries are keyed by time, read newest first, and deleted once older than
`ttlMs`, which defaults to 30 days and is pruned at most hourly as entries arrive.

`@tetherto/mdk-kernel` gains two subpath exports, `./protocol/params` and `./testing`.

#### CLI: identity, policy and session commands

| Command | What it does |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| `mdk rbac init`, `mdk rbac apply`, `mdk rbac show`       | Write a starter `spec.rbac`, push one to a running Kernel, print the policy in force |
| `mdk user add`, `passwd`, `remove`, `list`               | Manage operator accounts |
| `mdk serviceaccount add`, `rotate`, `remove`, `token`, `list` | Manage service accounts and their credentials |
| `mdk login`, `mdk logout`, `mdk whoami`                  | Sign in to a site, end the session, show the current identity |
| `mdk validate app`                                       | Check that an app declares its required permissions and that `spec.rbac` grants them |

`mdk create app` and `mdk add app` now write the role, binding and service account an app needs into `spec.rbac` from the permissions the app declares, and
`mdk validate worker --strict` reports v1 contract requirements as errors rather than warnings.

#### Gateway sign-in routes

[`workers/lib/auth-routes.js`](../../../backend/core/gateway/workers/lib/auth-routes.js) serves `/auth/login`, `/auth/token`, `/auth/refresh`, `/auth/logout` and
`/auth/me`, and logs an `authz` decision line per attempt. Route authorization lives in `workers/lib/authz.js` and the signing authority in
`workers/lib/authority.js`.

#### Worker contract schema v1

[`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json) gains a `contractVersion` field, currently `"1"`, and two requirements that
apply at the strict tier:

| Requirement | Applies to |
| ------------------------------------------------------- | ------------------------------------------- |
| `unit` is required and comes from a closed vocabulary    | Numeric telemetry metrics |
| `min` and `max` are required                             | Numeric command parameters |

The vocabulary is `TH/s`, `W`, `kW`, `J/TH`, `°C`, `%`, `rpm`, `V`, `A`, `Hz`, `s` and `count`, so an agent can aggregate the same metric across vendors.
Command parameters also accept a `default`, which for numbers must sit inside `[min, max]`.

Version gating is the point of the stamp. A contract that declares `contractVersion` opts into strict validation and gets errors. A contract without one is
validated as legacy and reports the same findings as warnings, so existing Workers keep loading. The Worker catalogue carries the v1 strictness state as a
visible grace-period flag.

#### Private HyperDHT bootstrap and DHT bind host

[`backend/core/mdk/lib/dht-bootstrap.js`](../../../backend/core/mdk/lib/dht-bootstrap.js) runs a private HyperDHT bootstrap node, and a new `dhtHost` option sets the
interface the DHT node binds: `127.0.0.1` to keep a site on one machine, or a LAN address on an isolated network. It is accepted by the Kernel HRPC listener
(`opts.listeners.hrpc.dhtHost`), the Gateway, the app runtime, the client and the Worker runtime, and defaults to all interfaces. See
[the private DHT guide](../../guides/deployment/private-dht.md).

#### UI

| Package | Addition |
| --------------------------- | ------------------------------------------------------------------------------- |
| `@tetherto/mdk-ui-foundation` | `passwordAuth` signs a user in through the Kernel's token issuer and keeps the refresh token in an httpOnly cookie |
| `@tetherto/mdk-ui-foundation` | `describeRequestError`, plus `download-utils` and `period-utils` helpers |
| `@tetherto/mdk-react-adapter` | `usePeriod` holds a reporting period in the URL, and `toQueryView` shapes a query result for display |
| `@tetherto/mdk-react-adapter` | A route may name a `section`, and a module may give each section a label and icon through `MdkAppSection`, so the sidebar groups pages |
| `@tetherto/mdk-react-devkit`  | `PeriodControl`, a timeframe picker, plus `PlugIcon` and `ExternalLinkIcon` |

#### Documentation

- [Build your first app](../../tutorials/build-your-first-app.md): a 15 minute tutorial from `git clone` to a running app with a UI
- [Benchmark results and operating limits](../../guides/deployment/benchmark-results.md): measured latency, resource use and recovery for real Kernel, Gateway
  and Worker processes, with the operating envelopes derived from them, backed by the published runs under `backend/tests/benchmark/published/`
- [Transport comparison](../../concepts/transport-comparison.md): HRPC over HyperDHT against a known-endpoint RPC
- The root [README](../../../README.md) replaces "Get started" with a six step quickstart that runs entirely from a clone and needs no package from the npm registry

Every partner-maintained Worker under `backend/workers/` now ships a `LICENSE` file.

### Changed

- `validateParams` is still exported from `@tetherto/mdk-worker`, but it now re-exports the Kernel's implementation from `@tetherto/mdk-kernel/protocol/params`,
  so the Worker runtime and the Kernel validate command parameters with the same code
- `mdk run` refuses to boot a Kernel whose policy binds nobody, or whose policy nobody may write
- The `mdk` CLI groups the authentication commands together in its help output, and the service-account command is named `serviceaccount`
- `SingleStatCard` can colour its value, and the level bar chart's category labels render correctly with `sats` in lowercase
- The [`mdk-ui-component`](../../../packages/mdk-skill/src/skills/mdk-ui-component/SKILL.md) skill is rebuilt around app UI modules and carries a content test, and
  [`mdk-app-rbac`](../../../packages/mdk-skill/src/skills/mdk-app-rbac/SKILL.md) derives an app's permissions from its code
- The `examples/mvp-site` demo gains a sign-in page, an activity page, user types, and an access policy with roles, so it exercises the new authorization path
- The benchmark harness measures an online fleet and reports failures it was previously hiding

### Removed

- `backend/apps/agent` and `backend/apps/demo`, with the `backend/apps/*` root workspace entry (see Breaking changes)
- `backend/core/mdk-worker/lib/param-validator.js`, superseded by the Kernel's `protocol/params` module behind the same public export

### Security

- The root `overrides` pin [`body-parser`](../../../package.json) to `2.4.0` and `@fastify/static` to `10.1.2`
- `vitest` and its companions move from `^4.1.2` to `^4.1.12` across the UI packages

### Dependencies

The backend packages install on npm 12. The `@bitfinex/bfx-facs-*` facilities pulled `bfx-facs-base` from git, which npm 12 rejects with `EALLOWGIT`.

| Package | Change |
| -------------------------- | ------------------------------------------------------------- |
| `@tetherto/mdk-gateway`    | `@bitfinex/bfx-facs-lru` `^1.0.0` replaced by `lru` `3.1.0` |
| `@tetherto/mdk-core`       | `@bitfinex/bfx-facs-scheduler` `^1.0.0` replaced by `node-schedule` `2.0.0`, `@bitfinex/bfx-facs-interval` dropped |
| `@tetherto/mdk-kernel`     | `@bitfinex/bfx-facs-interval` dropped |

The interval facilities were unused. The pool scheduler and the Gateway caches now use `node-schedule` and `lru` directly.

`@tetherto/mdk-identity` and `@tetherto/mdk-rbac` are new dependencies of `@tetherto/mdk-kernel`, `@tetherto/mdk-gateway`, `@tetherto/mdk-mcp`,
`@tetherto/mdk-app-runtime`, `@tetherto/mdk-client` and `@tetherto/mdk-cli`.

### Fixed

- `@tetherto/mdk-react-devkit` installs into a fresh project without pre-installing `zod`. Resolving the `@hookform/resolvers` peer pulled in its optional
  `@typeschema` chain, which settled on zod 3 and clashed with the zod 4 peer, failing with `ERESOLVE`
- `createMdkQueryClient` and `MdkProvider` accept a `fetcher` again. v0.12.0 removed it with the mining data path, but `passwordAuth` hands its renew-on-401
  fetcher to the query client through it
- The pool scheduler skips unscheduled jobs once it stops, and keeps `scheduler_0.del` for pool Workers that re-key a job
- A Worker sidebar item in the shell template stays active when the URL carries a query, and query-keyed items match by subset
- A Worker's unit type check stays a base error on legacy contracts, so a contract without `contractVersion` is not failed by a v1 rule
- The agent's default MCP endpoint is `3101`, and the deprecated `qwen3-600m` entry is gone
- The UI package manifests are publish-ready, as are the backend Worker packages

## v0.13.1

### Overview

- Routes **every device call through the Kernel**: `@tetherto/mdk-client` no longer dials a Worker, so each request is
  authorized against the policy in force and recorded in the write-command log
- Clears **six moderate production advisories**, by rescoping the dependency overrides that were holding two of them open
- Publishes **spacing and control-height tokens** from the devkit, so a consumer app has layout primitives to reach for
  instead of writing inline styles
- Makes **`@tetherto/mdk-ui-foundation` load in plain Node**, with a build step that imports every `exports` entry to prove it
- Adds **seven documentation pages** covering the CLI, running a Worker, the first operator, the agent over MCP and the UI packages

### Breaking changes

#### `@tetherto/mdk-client` has no Worker-direct path

[`backend/core/client/index.js`](../../../backend/core/client/index.js) exports `createMdkClient` and `createRawMdkClient`.
`createWorkerClient` is gone, and with it the only supported way to open a persistent connection to a Worker's own RPC server.
Every request now goes to the Kernel, which authorizes it against `spec.rbac` and records each command attempt in its
[write-command log](../../../backend/core/kernel/README.md).

Two call sites need moving, and both have a governed equivalent:

| Was | Now |
| --- | --- |
| `sendWorkerCommand(workerId, …)` for provisioning (`registerThing`, `updateThing`, `forgetThings`) | `pushAction`, with the Worker's `workerId` in `params[0]` |
| `pullWorkerTelemetry(workerId, …)` for Worker-scoped history (`logs`, `historical_logs`) | `pullTelemetry(deviceId, queryType)`, which the Kernel routes to the Worker owning the device |

The `opts.hrpc` option set loses `envelope`, which only ever existed so `createWorkerClient` could validate a Worker's replies
as MDK response envelopes. `opts.hrpc.key` is now always the Kernel listener's public key, never a Worker's RPC key.

A deployment that put a caller's key on a Worker's allowlist to reach it directly no longer needs that entry. The defaults
left it out, so most deployments never had one.

#### Two shipped skills are renamed

`@tetherto/mdk-skill` installs its suite by name, so a project that invokes either of these by its old name has to update it:

| Was | Now |
| --- | --- |
| `mdk-worker-plugin` | `mdk-worker` |
| `mdk-gateway-plugin` | `mdk-app-routes` |

The installer sweeps skills it previously shipped, so the old directories are removed on the next install rather than left
behind alongside the new ones.

### Added

#### Documentation for the npm consumer journey

Seven pages are new:

| Page | Covers |
| --- | --- |
| [`docs/reference/command-line/cli.md`](../command-line/cli.md) | Full command reference for `mdk` |
| [`docs/guides/cli/run-with-npx.md`](../../guides/cli/run-with-npx.md) | Running the CLI from the registry, with no checkout |
| [`docs/guides/cli/run-your-worker.md`](../../guides/cli/run-your-worker.md) | Taking a scaffolded Worker to a running one |
| [`docs/guides/security/create-the-first-operator.md`](../../guides/security/create-the-first-operator.md) | Provisioning identity and policy on a fresh stack |
| [`docs/guides/agent/connect-over-mcp.md`](../../guides/agent/connect-over-mcp.md) | Pointing an external agent at the MCP server |
| [`docs/guides/ui/use-ui-foundation-headlessly.md`](../../guides/ui/use-ui-foundation-headlessly.md) | Consuming the stores and query layer without React |
| [`docs/guides/ui/react/compose-reporting-layouts.md`](../../guides/ui/react/compose-reporting-layouts.md) | Building reporting pages out of devkit charts |

The README drops its numbered walkthrough and status table for a `Get started` and a `Stack` section, and the tutorials for
building a dashboard and running a site were substantially revised against the current product.

#### Devkit spacing and control-height tokens

[`ui/packages/react-devkit/src/primitives/styles/_layout.scss`](../../../ui/packages/react-devkit/src/primitives/styles/_layout.scss)
publishes `--mdk-spacing-xs|sm|md|lg|xl|2xl` and `--mdk-control-height-lg|md|sm` through `styles.css`, so plain-CSS consumers
can read them too. The devkit shipped colour tokens but no layout primitives, which left a consumer app nothing to reach for.

Naming the steps re-spaces nothing. `--mdk-spacing-md` was referenced in `site-stats-bar.scss` and defined nowhere, always
falling through to its literal value; it now resolves. The control heights are the *outer* box: there is no global
`box-sizing: border-box`, so matching a control's `min-height` alone lands short by its border.

#### UI package additions

- [`useInstalledApps`](../../../ui/packages/react-adapter/src/hooks/use-installed-apps.ts) in `@tetherto/mdk-react-adapter`, which
  reads the apps installed on a stack
- `AGENT_APP_ID` and `hasAgentApp` in [`@tetherto/mdk-ui-agent`](../../../ui/packages/ui-agent/src/core/agent-app.ts), so a shell
  shows the co-pilot only when the agent app is actually installed
- An error notice in `@tetherto/mdk-ui-agent` for a turn that failed, replacing a raw route label with the named app
- A dataset `lineStyle` on the devkit's `LineChart`, for drawing a target or nominal series dashed rather than solid. The
  existing `priceFormat` is now documented as a `chartProps` passthrough, for a series whose range is too narrow for the
  default y-axis step.

#### A Node ESM guard on `@tetherto/mdk-ui-foundation`

[`ui/scripts/check-node-esm.mjs`](../../../ui/scripts/check-node-esm.mjs) (at the time, `ui/packages/ui-foundation/scripts/check-node-esm.mjs`) runs as the
last step of that package's build. It imports every entry of the package's `exports` map by the package's own name, so it
checks what a consumer actually gets: a relative specifier `tsc` emitted verbatim, an `exports` path that points nowhere, or
a missing `types` file all fail the build.

### Changed

- Relative imports throughout `@tetherto/mdk-ui-foundation` carry explicit `.js` extensions, which is what Node's own ESM
  resolver requires. The package previously loaded only through a bundler
- `UNITS.SATS` and `CURRENCY.SATS` in the devkit are lowercase `sats`, matching how the unit is written. `BITCOIN_UNITS` is
  derived from those currency constants rather than repeating their values
- The devkit's monospace rules all read `--font-mono` instead of naming families individually
- The example site's `/site/overview` lists the devices of a terminated or dead Worker in `unavailableDevices`, each marked
  offline and stale, where before it only counted them. The UI notice names them
- Chart tooltips read the index axis for bar charts and the value axis for horizontal charts, and `buildBarChartOptions`
  returns Chart.js options directly
- The CLI's onboarding installs the two catalog apps from their public repositories, and the generated app manifest records a
  relative CLI path
- `mdk create app` shares its types between the plugin and the UI through a generated `plugin/types.d.ts`
- The example site and the CLI default to a private DHT bootstrap
- `@tetherto/mdk-agent` declares itself publishable, with the file allowlist its published 0.13.0 tarball already carried.
  The package was on the registry while its manifest here was marked private, so it would not have received this release

### Removed

- `createWorkerClient` and the `opts.hrpc.envelope` option from `@tetherto/mdk-client` (see Breaking changes)
- `backend/core/docs/architecture.md` and `backend/core/docs/conventions.md`, which were unfinished drafts that no page linked to

### Security

`npm audit --omit=dev` reported six moderate findings. They were two unrelated problems, and the repository's own overrides
were holding both open.

| Advisory | Package | Resolution |
| --- | --- | --- |
| GHSA-rmxm-3fg6-px4f | `@hono/node-server` | `serveStatic` decoded the request path twice, so middleware on static paths could be bypassed. The advisory covers 1.19.10 to 2.1.2 and the pin sat at 2.0.12. The pin moves to 2.1.6, which is not a major |
| GHSA-g3hv-75wg-m249 | `minimatch` | Reached only through `@fastify/static` and `glob`. Closed by the `glob` override below, which carries `minimatch` 11 |
| GHSA-3g3m-2fjr-6pw4 | `glob` | Every `@fastify/static` 10.x still asks for `glob` 13, and the fix exists only from `glob` 14.0.2. The override now scopes `glob` 14.0.3 under `@fastify/static` |

The previous override pinned `@tetherto/svc-facs-httpd`'s `@fastify/static` *below* the version that dependency asks for, so
it forced a downgrade past the bump meant to fix this. The new override is scoped rather than tree-wide, so `rimraf` keeps its
own `glob` and the root `minimatch` stays where the markdown linter needs it.

### Dependencies

Manifest-level changes in the root [`package.json`](../../../package.json):

| Change | Reason |
| --- | --- |
| `overrides."@hono/node-server"` 2.0.12 to 2.1.6 | GHSA-rmxm-3fg6-px4f |
| `overrides."@fastify/static"` from the pin `10.1.2` to a scoped `{ "glob": "14.0.3" }` | GHSA-3g3m-2fjr-6pw4 and GHSA-g3hv-75wg-m249 |

### Fixed

- The agent treats an expired approval as refused, and keeps both `tool_result` texts literal
- A failed agent turn is readable and its retry is honest about what it will do
- The agent documents the case where the MCP server is down at session start
- Agent header alignment, icon sizing, composer growth and the conversation list
- The devkit's tooltip handler owns when the tooltip is shown, rather than racing the chart
- The power chart's y-axis stays readable and does not go negative
- The shell template's sign-in user field has an explicit type, and its dev server binds a configurable host
- The shell template's quick start matches a scaffolded dashboard
- The mdk-skill tooling follows skills symlinks that stay inside the project, and its links are repository-relative
- Vitest restores DOM `localStorage` under Node 25 and later, through a shared TypeScript `vitest.config.base`

## v0.14.0

### Overview

- Gives a Worker its own **telemetry store**: it polls its devices on an interval, keeps a retained series, and answers
  fleet-wide snapshot and aggregate reads with no device round-trip
- Adds **`pullSnapshot` and `pullAggregate`** to `@tetherto/mdk-client`, so one Kernel call reads stored telemetry across
  many Workers and folds the partials into one fleet answer
- Migrates **five in-repo Workers to the directory-loaded V2 plugin shape**, so `mdk run` hosts them from `mdk.yaml`
  with their mocks
- Extracts the telemetry aggregation ops into **`@tetherto/mdk-stats`**, a new publishable package
- Generates an **HTTP API reference and OpenAPI document** from an app's route table, and ships one for the Gateway's
  sign-in routes
- Makes a refused Worker registration **say why**: the Kernel's persisted bindings now report a conflict instead of a
  bare `false`
- Lets a Worker you host yourself **join the stack's private DHT** without copying its settings: the process that runs
  the Kernel (`mdk run` or `mdk run kernel`) publishes them to `.mdk/network.json` and mdk-core's new
  `dhtFromProject(projectDir)` reads them back. A Worker on the wrong DHT is also no longer silent — the Kernel reports
  every peer it cannot reach
- Resolves **every advisory the audit allowlist held open**. The allowlist now holds one new advisory, in dev-only
  tooling, that has no fixed release yet
- Fixes the **F2Pool mock's random generators**: BTC payouts, the subsidy / fee split and pool balances were rounded to
  2 decimals and so collapsed onto the bottom of their range, charting a backfilled revenue history as a flat line, and
  the integer draw could overrun its own maximum

### Breaking changes

#### `WorkerRegistry.register()` and `kernel.registerWorker()` resolve an object

[`backend/core/kernel/lib/modules/worker-registry/index.js`](../../../backend/core/kernel/lib/modules/worker-registry/index.js)
returned `true` or `false`. It now resolves `{ registered: true }`, or `{ registered: false, error, ... }` naming the
binding that refused the Worker. `kernel.registerWorker()` passes that through, so a caller testing the result for
truthiness now reads every refusal as a success.

| Was | Now |
| --- | --- |
| `if (await kernel.registerWorker(key))` | `if ((await kernel.registerWorker(key)).registered)` |

The binding refusals are `ERR_WORKER_KEY_CONFLICT` (a `workerId` bound to one RPC key is claimed with another) and
`ERR_WORKER_DEVICE_CONFLICT` (a Worker lists a `deviceId` another `workerId` owns), both carried on the result and
emitted as the new `worker-rejected` event. A device conflict carries `ownerPending: true` while the owner's claim is
one the Kernel restored at start and the owner has not registered again. The other refusals, each a bare `false` before,
are `ERR_CHANNEL_NOT_CONNECTED` and `ERR_WORKER_IDENTITY_UNAVAILABLE` (the Kernel cannot reach the Worker),
`ERR_WORKER_CONTRACT_INVALID` and `ERR_WORKER_REGISTRATION_FAILED`.

A refused Worker is offered again when the Worker holding the binding registers again or releases it, and the Kernel
emits the new `worker-admitted` event when a Worker it refused is let in. A Worker key the Kernel cannot reach at all is
emitted as the new `worker-unreachable` event, `{ error, rpcKey }`, whenever the error for that key changes.

#### `listWorkers()` returns `rpcKey` only to a caller allowed to read the Worker

A `WORKER_LIST` row carried the Worker's RPC public key to every authenticated caller. The Kernel now includes `rpcKey`
only when the caller may `workers: read` that Worker under the `spec.rbac` in force, and omits the field otherwise;
every other field is unchanged. An unauthenticated in-process call still receives the full rows.

A caller that reads `rpcKey` off `listWorkers()` and holds no `workers: read` grant for that Worker gets `undefined`.
Grant the rule, or take the Worker's key from the deployment that provisioned it.

#### Five in-repo Workers move to the directory-loaded V2 plugin shape

The Avalon, ABB, SATEC, Schneider and f2pool packages no longer export a plugin object from `plugin/index.js` with a
`connect()`, and no longer ship a `plugin/boot.js`, `config/*.example` files or `setup-config.sh`. Each is now a package
directory that `WorkerRuntimeV2` loads: an `mdk-contract.json` at the package root naming handlers under `src/`, where
every handler is a plain `(params)` function that reaches its device through the ambient
[`@tetherto/mdk-worker/device`](../../../backend/core/mdk-worker/device.js) module.

| Was | Now |
| --- | --- |
| `plugin/mdk-contract.json` | `mdk-contract.json` at the package root |
| `plugin/index.js` exporting `{ contract, dir, connect, disconnect? }` | a device module under `src/` that the handler files require, plus one handler file per field |
| `plugin/boot.js` calling `startXWorker(opts)` | `mdk run`, from the package's entry under `spec.workers` in `mdk.yaml` |
| `config/*.json.example`, `setup-config.sh` | `config.devices[]` in `mdk.yaml`; `smoke.config.js` for `mdk validate worker --smoke` |

A host that imported one of these packages' boot functions now declares the package under `spec.workers` in `mdk.yaml`
and lets `mdk run` host it, or constructs `WorkerRuntimeV2` on the package directory itself — each package's
`README.md` shows both. The V1 alert and stats templates those packages carried are gone with them. The Antspace,
Bitdeer and Seneca Workers keep the older shape on `WorkerRuntime` v1, but each contract now declares
`telemetryPollIntervalMs`, so the telemetry collector runs for them too (see Added).

A process started from `worker.js` with `SERVICE=worker` hosts these five on `WorkerRuntimeV2` too. It takes its device
list from `MDK_WORKER_DEVICES`, a JSON array in the `mdk.yaml` `devices` shape, or from `MDK_WORKER_DEVICES_FILE`, and a
Worker secret such as `F2POOL_API_SECRET` from `MDK_WORKER_ENV`, a JSON object, or from `MDK_WORKER_ENV_FILE`. Without a
device list it exits with `ERR_MDK_WORKER_DEVICES_REQUIRED`, and with `ERR_MDK_WORKER_DEVICES_INVALID` or
`ERR_MDK_WORKER_ENV_INVALID` when either value does not parse to the expected shape. `startServices()` now requires
`services[].devices` for these five and accepts `services[].env`. It writes them to `mdk-workers/<name>.devices.json`
and `<name>.env.json` (mode `0600`) and points the process at them, so add `devices` to each such service entry. Under
Docker the container user must be able to read those `0600` files: run it as the host user's user ID, or as root. The
service `name` becomes part of those file names, so it may only use letters, digits, `.`, `_` and `-`
(`ERR_MDK_SERVICE_NAME_INVALID`). It throws `ERR_MDK_WORKER_DEVICES_UNSUPPORTED` if Antspace, Bitdeer or Seneca are
given either field.

Each package's root `index.js` no longer exports `plugin` or a boot function; it exports only the device classes, or
the f2pool `F2_POOL` pool manager, for a host that drives the device without the runtime. A f2pool device without an
`apiUrl` that sets a `port` is called at its own host and port, which is how `mdk run` points it at its mock; without
either it still calls `https://api.f2pool.com`.

#### A hop-count `trustProxy` stops the Gateway at boot

The Gateway's `trustProxy` refuses a hop count. A number, or a digit string such as `--trust-proxy 1`, now throws
`ERR_GATEWAY_TRUST_PROXY_INVALID` at boot, wherever it is set: `spec.gateway.config.trustProxy`, `common.json` or
`startGateway({ trustProxy })`. Fastify 5 reads a hop count as trusting no proxy, so the setting never took effect:
behind a proxy, every client shared the proxy's IP and its rate-limit bucket. Set the
[proxy's address or subnet](../../../backend/core/gateway/README.md#configuration) instead.

| Was | Now |
| --- | --- |
| `trustProxy: 1` | `trustProxy: "10.0.0.1"`, or a subnet such as `"10.0.0.0/8"` |

### Added

#### Worker-side telemetry collection and retention

A plugin whose contract declares `telemetryPollIntervalMs` gets a collector in
[`backend/core/mdk-worker/lib/telemetry.js`](../../../backend/core/mdk-worker/lib/telemetry.js). The runtime sweeps every online
device when it starts and then at that interval, calls each distinct handler once per device, extracts every metric
declared against it by its `path`, and stores one `{ data, ts }` point per device. Each metric holds a value or an
`{ error }` marker, so a device that answered nothing still records why. Fleet reads are then answered from that store
with no device call, and a sweep updates the device health channel like a live poll does. A plugin without the key
polls only when an operator sets it in `mdk.yaml` (below).

| Contract key | Default | Effect |
| --- | --- | --- |
| `telemetryPollIntervalMs` | none (collector off) | Sweep interval |
| `aggregateCacheTtlMs` | one poll interval | How long an identical `aggregate` query is answered from memory, in a bounded cache; any sweep that stores a point drops the cached answers |
| `telemetryRetention.rawMs` | 24 h | How long points stay at poll resolution |
| `telemetryRetention.rollupIntervalMs` | 5 min | Bucket size older points are rolled into: the mean for `number` metrics, rounded to twelve significant digits, the last value otherwise |
| `telemetryRetention.keepMs` | 30 d | Points older than this are deleted |
| `telemetryArchive` | `false` | Append each rolled bucket to NDJSON day files, kept inside the archive directory, before its raw points are deleted |

An operator overrides any of them per Worker instance under `spec.workers[].config` in `mdk.yaml`;
`telemetryPollIntervalMs: null` turns a vendor's polling off. The series lives in `opts.store` when the host passes one,
else in a store under `opts.telemetryStoreDir`; the runtime refuses to construct with nowhere to write
(`ERR_TELEMETRY_STORE_REQUIRED`).

With `telemetryArchive` on, `telemetry.pull` `{ type: 'archive' }` lists a device's day files and the published
`restoreTelemetry` command puts a range back at full resolution. A restore is idempotent, a restored range stays at
full resolution across a restart, and a range older than `keepMs` is refused (`ERR_TELEMETRY_RESTORE_RANGE`).

A device spec takes an `info` block beside `config`: the labels a host attaches to a device, which an aggregate can
group or filter on. An `info` block that is not a plain object is refused (`ERR_DEVICE_INFO_INVALID`), as is a
`deviceId` containing a NUL character (`ERR_DEVICE_ID_INVALID`).

The Kernel leaves a polling Worker out of its scheduled `telemetry.pull`, so no device is polled twice.

#### `pullSnapshot`, `pullAggregate` and `pullWorkerQuery` on `@tetherto/mdk-client`

Three Worker-scoped reads in [`backend/core/client/index.js`](../../../backend/core/client/index.js) that read stored telemetry
across several Workers in one Kernel round-trip:

| Call | Returns |
| --- | --- |
| `pullSnapshot({ workers, metrics?, from?, to?, granularity? })` | `{ devices, snapshotTs, errors? }` — the latest point per device, or a series per metric when `from` is given |
| `pullAggregate({ workers, ops })` | `{ ops, deviceCount, errors? }` — one result per op |
| `pullWorkerQuery({ workers, type, ...params })` | `{ workers, errors? }` — any other Worker-scoped query, run on each listed Worker and returned per `workerId` without merging |

Each Worker validates the op spec against its own contract's declared metric types and returns accumulators, never raw
points; the Kernel merges the partials and tallies, so an `avg` is the fleet average rather than an average of averages.
An op spec is keyed by result name, `{ op, src?, group?, filter?: { src, eq } }`, where `src` and `group` are
`metrics.<declared name>`, `info.<label>` or `deviceId`. A device's `config` block is never a source: it holds
connection details and credentials. Asking for `avg` on a `string` is refused when the spec is validated
(`ERR_AGGREGATE_OP_TYPE`) rather than answered with a wrong number, and a stored reading that is `null` or not of the
metric's declared type is left out of that op. The Kernel refuses a spec with an op it cannot merge
(`ERR_AGGREGATE_SPEC_INVALID`) before asking any Worker. A Worker that is unknown, unreachable or that refuses the query
lands in `errors` under its own code while the others are still returned, as does one that answers with no payload
(`ERR_WORKER_RESPONSE_INVALID`). An aggregate no Worker could serve answers empty `ops`.

All three reads need `devices` `read` on every device of the listed Workers, which the Kernel authorizes per device.

#### `@tetherto/mdk-stats`

The telemetry aggregation ops move out of `@tetherto/mdk-core`'s internals into their own publishable package,
[`backend/core/stats`](../../../backend/core/stats/README.md), with entry points `.`, `./ops` and `./utils`. `mdk-core`
depends on it and re-exports it as `libStats`, so `require('@tetherto/mdk-core').libStats` is unchanged.

The package adds `mergeStats(state, packs)`, which folds the partial packs several collectors returned into one, and a
`merge` implementation on thirteen of the fifteen ops — everything except `alerts_aggr` and `alerts_group_cnt`, which
raise `ERR_STATS_OP_NOT_MERGEABLE`. This is what lets the Kernel combine aggregate answers from many Workers.

#### `mdk run` hosts the migrated Workers

`mdk run` starts any directory-loaded Worker package declared under `spec.workers` in `mdk.yaml`, and starts one mock
per device when `config.mock` is set. `config.mock` takes `true` for the conventional `mock/server.js`, or the path of
another mock module file; the path must stay within the package and name a file, not a directory. The runner accepts the
three mock shapes in the wild (`{ server, ready, exit }`, `{ server, ready, close }` and `{ app, stop }`) and drops
lingering keep-alive sockets on close, so the port frees immediately.

The CLI also hands each Worker its `config` block and its telemetry store directory, so the collector's keys can be set
per instance.

#### f2pool `transactions` telemetry channel

The f2pool Worker's contract gains a `transactions` channel: F2Pool revenue rows (`changed_balance` in BTC, with the PPS
and transaction-fee split) across the configured accounts. `start` and `end` (ms) select a range, in one call per
account. Without them, a poll sweep returns the rows that arrived since the previous sweep, from UTC midnight on the
first. `aggrHourly: true` returns one `{ ts, revenue }` row per hour.

#### `@tetherto/mdk-worker/sweep-memo`

A new export that memoizes one device read for the length of a single poll sweep, keyed on the identity of the `params`
object the runtime hands every handler of that sweep. Channels of the same device share one read, and a later pull asks
the device again rather than answering from a cache. Called inside the plugin's own module so the memo lives in that
device's private registry.

#### `dhtFromProject` on `@tetherto/mdk-core`

The process that runs the Kernel (`mdk run` or `mdk run kernel`) writes the stack's resolved DHT settings to
`.mdk/network.json`, and `dhtFromProject(projectDir)` reads them back, so a Worker you host yourself joins the same DHT.
It returns `{}` on the public DHT and for a stack that has not run yet. It throws `ERR_MDK_PROJECT_DIR_REQUIRED` without
a project directory, `ERR_MDK_NETWORK_FILE_UNREADABLE` or `ERR_MDK_NETWORK_FILE_INVALID` for a file it cannot read or
parse, and `ERR_MDK_DHT_BOOTSTRAP_INVALID`, `ERR_MDK_DHT_BOOTSTRAP_PUBLIC` or `ERR_MDK_DHT_HOST_INVALID` for a
`bootstrap` or `dhtHost` entry it refuses.

#### `mdk-agent` signs in to the MCP server

`mdk-agent` can now use an MCP server that requires a token, such as `mdk run mcp`. `--mcp-credential <file>` with
`--gateway-url <url>` signs in as the service account in that file and renews its token; a fixed token can come from
`--mcp-token` or `MDK_AGENT_MCP_TOKEN` instead. Each needs `--mcp-url`, and a credential and a token are mutually
exclusive. `createAgent()` takes the same as `mcp: { url, credential?, token? }`. On a 401 a signed-in agent signs in
again once and sends the request again.

#### Two security skills in `@tetherto/mdk-skill`

`mdk-app-security` and `mdk-worker-security` ship with the skill suite, reviewing an app package and a Worker package
respectively. `mdk-app-security` carries a `scan-app.mjs` script and an app-review reference, and
`mdk-worker-security` a `scan-worker.mjs` script and a Worker-review reference.

#### Versioning and deprecation policy

[`docs/reference/releases.md`](../releases.md) states which interfaces MDK treats as public, what a
version number promises from `1.0.0` on, and how long a deprecated interface keeps working: at least two MINOR releases
and at least six months, removed only in a MAJOR. Before `1.0.0`, any release can break a public interface, and each one
is listed under `Breaking changes` here.

#### HTTP API references from route tables

[`@tetherto/mdk-app-runtime`](../../../backend/core/app-runtime/README.md) can check an app's route table against a schema and
turn it into an API reference:

| Export | Does |
| --- | --- |
| `validateRouteTable(table, { strict? })` | Checks a parsed `mdk-plugin.json` against `mdk-plugin.schema.json`, which the package now ships and exports, and returns `{ ok, errors, warnings }` |
| `routeTableToOpenApi(table, { appName, mount? })` | The table as an OpenAPI 3.1 document, with `gaps` naming what the table does not declare |
| `fastifyRoutesToOpenApi(routes, opts)` | The same for Fastify route objects registered in code, such as the Gateway's sign-in routes |
| `renderReference(document, gaps, opts)` | The Markdown HTTP reference for such a document |
| `PLUGIN_FILE` | The route table's filename |

A route can declare a `description`, which becomes its purpose in the reference and in the app's MCP tool. A table that
declares `routeTableVersion` is held to the OpenAPI-shaped rules as errors; one without it gets them as warnings, so
every table the loader already accepted still loads. The [route-table field
reference](../../../backend/core/app-runtime/docs/route-table-fields.md) lists every field. Worker contracts and route tables
are now checked by the same JSON Schema subset in `@tetherto/mdk-worker`.

`@tetherto/mdk-gateway` now ships a generated [HTTP API reference](../../../backend/core/gateway/docs/http-api.md) and
[`openapi.json`](../../../backend/core/gateway/docs/openapi.json) for its `/auth/*` routes, built from the route objects it
registers, and its sign-in routes describe their requests, responses and error body. The site example ships a generated
[HTTP API reference](../../../examples/mvp-site/backend/gateway-plugins/site/docs/http-api.md) for its app routes.

#### `maxStreamBufferBytes` on the Gateway

`maxStreamBufferBytes` in `spec.gateway.config` or the Gateway's `common.json` caps how much of a stream route's body
the Gateway holds per stream while the HTTP client reads it. A client that falls further behind gets a truncated
response. Omitted or `null`, it is `16777216` (16 MiB); a positive integer, or a string of digits, sets it in bytes.
Anything else stops the Gateway at boot with `ERR_GATEWAY_STREAM_BUFFER_INVALID`. See
[request forwarding](../../../backend/core/gateway/README.md#request-forwarding).

#### UI additions

- `GRANULARITY_LIMITS` and `granularityDisabledReason` in
  [`@tetherto/mdk-ui-foundation`](../../../ui/packages/ui-foundation/src/utils/period-utils.ts), the day ranges each
  granularity fits and the wording for a disabled option's tooltip. `allowedGranularities` keeps its signature and is
  now derived from them
- A `disabledReason` on a `CurrencyToggler` item, which makes the item `aria-disabled` rather than natively disabled so
  it stays hoverable and focusable for the tooltip
- `--mdk-control-height`, `--mdk-control-bg` and `--mdk-control-border` in
  [`@tetherto/mdk-react-devkit`](../../../ui/packages/react-devkit/src/primitives/styles/_colors.scss), the shared height,
  background and border of the filter-bar controls. `--mdk-control-height` is `--mdk-control-height-lg`, so a custom
  control can match the row with one token
- An `overlayClassName` prop on `DialogContent` in `@tetherto/mdk-react-devkit`, a class for the overlay behind the
  dialog

### Changed

- The Gateway logs a warning at boot for every route that sets `permissions`: under `spec.rbac` a route's `permissions`
  gate nothing, and an author would otherwise not see it. `mdk validate app` warns about the same thing, and about a
  request body schema that would lose a JSON `null` to the Gateway's type coercion
- `mdk validate app` checks each route table with `validateRouteTable`, and warns about a route with no `description`.
  `--strict` fails on a route-table schema finding too. `mdk create app` scaffolds a table that declares
  `routeTableVersion: "1"`, so a new app gets the OpenAPI-shaped rules as errors
- A per-device `telemetry.pull` or `state.pull` the Kernel cannot serve answers `{ error }` instead of an empty or
  malformed reply: `ERR_DEVICE_NOT_FOUND`, `ERR_WORKER_NOT_ROUTABLE` or `ERR_WORKER_UNREACHABLE`
- `mdk add` pins a GitHub source to the commit the lockfile resolved, writing `github:<owner>/<repo>#<sha>` into the
  spec, so the same install is reproducible
- `mdk run` reports a Worker the Kernel refused rather than passing over it, naming the binding to release
- A `worker.list` row, and so `listWorkers()` and `getStatus()` on `@tetherto/mdk-client`, carries the Worker's
  `deviceFamily` and `brand` from its contract metadata, `null` when the contract sets none
- Every CLI command that calls the Kernel bounds its connection warm-up: `mdk user`, `mdk serviceaccount`, `mdk login`
  and `mdk rbac` at 5 s a try, and `mdk status` at 3 s, so one against a Kernel that is not running answers in seconds
  rather than in the transport's full timeout three times over
- When the Kernel can't reach a Worker over the DHT, `mdk run` and `mdk run kernel` say why once per run, including for
  a Worker hosted in another process: on the public DHT (no
  `spec.network.dht`), that blocked outbound UDP stops every Worker registering and how to run a private bootstrap; on a
  private one, which bootstrap a Worker must join
- `connect()` on `@tetherto/mdk-client` takes `warmupTimeoutMs`, and a token renewal is bounded by the caller's own
  `timeout` rather than the transport's, so a Kernel that is not running costs about `warmupRetries` attempts
- The mdk-ui-component skill's component reference is an index plus one file per component, hook and type, replacing the
  single `ui-registry.json`
- The Supported Workers page explains the "v1 strictness gaps" flag inline: a contract without a `contractVersion`
  stamp reports the v1 requirements as warnings rather than failures
- `backend/core/kernel`'s action-manager constants are CommonJS, matching the rest of the package
- A doughnut chart raises slices under `minSliceAngle` to the minimum and shrinks the rest in proportion, so a small
  slice stays visible and the drawn values still sum to the visible total
- Chart legends read a dataset's own `hidden` until a legend click sets it, and `buildBarChartOptions` keeps the devkit
  legend rather than falling back to Chart.js's struck-through labels
- `DateRangePicker` opens as a centered modal over a blurred overlay rather than a popover, and closing it with ✕,
  Escape or the overlay discards the unapplied range. `modalClassName` styles the panel; the overlay carries
  `mdk-date-picker__overlay`
- `DatePicker` opens on the month of `selected`, and `DateRangePicker` on the months of `selected.from`, moving to a
  preset's months when one is clicked. `defaultMonth`, or `month` / `onMonthChange`, overrides it
- `ChartContainer`'s range options take a `disabled` flag, which greys an option out so it cannot be picked
- `MetricCard` colors its value through its `--highlighted` and `--transparent` modifiers rather than an inline color,
  so the value now follows a theme that overrides `--mdk-color-primary` or `--mdk-color-white`
- `--mdk-control-height-lg` is 40px, the control's outer box; it was 42px. A control sized to it renders 2px shorter
- `HeaderMinersBox` and `HeaderHashrateBox` drop their pool row when no pool prop is passed, so a site with no upstream
  pool no longer reads `Pool —` forever. The new `showPool` overrides the inference either way — hold the row's space
  while the pool numbers load, or hide it despite having them — and the miners box's app-side `online / total` ratio is
  kept in both cases
- `CoreAlert` takes a `role`, so an alert can say whether it is a live region: `'status'` announces politely and
  `'none'` renders no live region at all, for a banner that is part of the page rather than a response to something the
  user just did — such a banner is otherwise re-announced on every navigation. The default is unchanged (`'alert'`,
  assertive), and the `aria-live` it has always implied is now written out
- `mdk run` and `mdk run kernel` no longer warn that an app has no `spec.rbac` binding when its recorded grant is for no
  permissions at all: an app whose `mdk-app.yaml` declares `permissions: []` gets no role and no binding by design, so
  the warning could never be cleared
- The `react/forbid-dom-props` lint rule on inline `style` now covers `@tetherto/mdk-react-devkit` and the catalog app,
  which were exempt, so it holds across the whole `ui/` workspace
- `ERR_IDENTITY_NOT_READY` answers `503` rather than `400` from `POST /auth/login`, `POST /auth/token` and
  `POST /auth/refresh`: the token issuer is still loading its signing key, so the same request succeeds later. A client
  that branched on `400` for this code should retry on `503` instead. The Gateway's
  [HTTP API reference](../../../backend/core/gateway/docs/http-api.md) is regenerated
- The Gateway warns at boot when `trustProxy` is `true`, which lets a client set its own IP, and so its rate-limit
  bucket, with `X-Forwarded-For`. The Gateway README, the hosted-site guide and the security guide recommend the proxy's
  address or subnet instead
- When a slow client is cut off from a stream route, the Gateway logs `ERR_APP_STREAM_OVERFLOW` at `warn` with the app
  and route ID. A client that disconnects is not logged at `warn`. To report it, `pipeToResponse` in
  `@tetherto/mdk-app-runtime` resolves with the error that ended the body early, or `undefined` when the body completed
- `action.push`, `action.push-batch` and `action.vote` no longer take `authPerms`, which was a required array. Write
  access comes only from the caller's `spec.rbac` `devices: write` rule, checked per device. A stray `authPerms` from an
  older client is ignored, not refused. `pushAction`, `pushActionsBatch` and `voteAction` on `@tetherto/mdk-client` stop
  sending it, and `@tetherto/mdk-kernel/protocol/schemas` no longer checks it
- An in-process `action.vote` with no caller is allowed; the payload's `authPerms` decided it before. An in-process
  `action.push` or `action.push-batch` with no caller asks every device family the query matches, where it asked only
  the families its `authPerms` named
- `mdk run dashboard [name]` starts the dashboard under `apps/<name>`, and refuses a name the project does not have with
  the list of those it does. With no name it still picks `apps/dashboard`, or else the first app with a `dev` script.
  Either way it prints the directory it starts

### Deprecated

- `getMetricCardValueColor` in `@tetherto/mdk-react-devkit`. `MetricCard` now colors its value with the
  `mdk-metric-card__value--highlighted` and `--transparent` modifiers, so the helper only mirrors their default-theme
  values and does not follow a theme that overrides `--mdk-color-primary` or `--mdk-color-white`. It still works, and
  may be removed in a later release under the [versioning and deprecation policy](../releases.md)

### Removed

- `plugin/`, `config/*.example` and `setup-config.sh` from the five migrated Worker packages, with their V1 alert and
  stats templates (see Breaking changes)
- `backend/core/mdk/lib/stats`, which is now `@tetherto/mdk-stats` (see Added)
- The advisories the repository's `audit-ci` allowlist held open (see Security)
- `ERR_PAYLOAD_AUTH_PERMS_REQUIRED` and `ERR_PAYLOAD_AUTH_PERMS_TOO_MANY`, with the `authPerms` field (see Changed), and
  `ERR_ACTION_DENIED`, the vote path's refusal for a missing family permission
- The Kernel's internal `lib/permissions` (`hasWritePermission`, `PERMISSION_LEVELS`), which the package `exports` never
  exposed

### Security

The `audit-ci` allowlist held seven advisories open, and each is resolved rather than re-suppressed:

| Advisory | Package | Resolution |
| --- | --- | --- |
| GHSA-mrhx-c7xc-m3w5 | `zod` | Memory exhaustion on oversized constrained collections, fixed in 4.6.6. `@tetherto/mdk-mcp`'s floor moves from `^4.0.0` to `^4.6.6`; the UI packages had already migrated |
| GHSA-mh99-v99m-4gvg | `brace-expansion` | Reached only through the dev-only `standard` lint toolchain's `eslint@8` → `minimatch@3` chain, which the root `brace-expansion` override held at a patched version but could not remove. Replacing `standard` with `@bitfinex/lint-js` drops the chain from the lockfile, so the suppression has nothing left to cover |
| GHSA-5jgf-p345-68v8, GHSA-f65p-4m7j-42xc, GHSA-fph4-wmhf-6fwf, GHSA-jqff-g426-hqxp | `fast-uri` | Nested copies behind `ajv` and `fast-json-stringify`, already resolved by the root `fast-uri` override |
| GHSA-wvh9-3hgj-7f22 | `tether-wrk-base` | The advisory names the unscoped `tether-wrk-base`; the dependency is the scoped `@tetherto/tether-wrk-base`, a different package installed from the registry. A name collision, no longer matched |

The allowlist now holds one advisory, new in this cycle: GHSA-fc5q-39xc-vjpf, a `picomatch` ReDoS with no fixed release.
`picomatch` is installed only by dev tooling (the test runners, Vite, `markdownlint-cli`, `lint-staged`, and `ts-morph`),
and no published package installs it. The entry expires on 2027-01-31, and a root override replaces it once a fixed
`picomatch` ships.

`npm audit` also still reports a moderate `minimatch` advisory (GHSA-g3hv-75wg-m249) through dev-only tooling, below the
`high` level `audit-ci` checks. A production-only audit (`npm audit --omit=dev`) reports none.

On a Gateway with an RBAC authority, an app-route request with a missing or invalid bearer token now counts against the
rate limit rather than being answered `401` uncounted, so token guessing is throttled: the token check runs after the
rate limit, and a throttled client is answered `429`. The limit is per client address, so clients behind one address
share a budget that failed tokens also spend.

Without `mqttCredentials`, the Bitdeer Worker's broker refuses a client that publishes or subscribes as a container
another open connection holds, so a host that reaches the broker port can no longer take over a connected container's
telemetry and commands. A container with no open connection, such as one that is offline or restarting, can still be
claimed, so set `mqttCredentials`.

The Gateway's warning on route `permissions` is a hardening change rather than an advisory: it surfaces a route whose
author believed `permissions` was gating it.

### Dependencies

| Change | Reason |
| --- | --- |
| `standard` replaced by `@bitfinex/lint-js` `^1.0.0` as the dev linter in every backend package and the example site; `ui/` keeps `oxlint` | GHSA-mh99-v99m-4gvg, and one lint toolchain across the repository |
| `@tetherto/mdk-mcp`: `zod` `^4.0.0` to `^4.6.6` | GHSA-mrhx-c7xc-m3w5 |
| `@tetherto/mdk-worker`: `@tetherto/hp-svc-facs-store` `^1.0.0` added | Backing store for the telemetry collector |
| `@tetherto/mdk-core`, `@tetherto/mdk-kernel` and `@tetherto/mdk-worker`: `@tetherto/mdk-stats` added | The extracted aggregation ops: the Worker computes a partial, the Kernel merges the partials, and `mdk-core` re-exports the package as `libStats` |
| The dashboard template declares `react-hook-form` `^7.55.0` and `zod` `^4.6.6` | Devkit peer dependencies a scaffolded dashboard has to resolve itself |
| `debug` `4.4.1` to `4.4.3` in `mdk-core`, `mdk-worker`, the Gateway, app runtime and MCP packages, the Avalon, ABB, SATEC, Schneider and Seneca Workers, and the CLI's Worker template | Patch update |
| `@tetherto/mdk-worker`: `hyperswarm` `4.17.0` to `4.17.2` | Patch update |
| `@tetherto/mdk-core`: `mingo` `6.5.6` to `6.7.2` | Minor update |
| `@tetherto/mdk-agent`: `@tetherto/mdk-identity` `^0.14.0` added | Service-account sign-in to the MCP server |
| `ui/package.json` overrides: the per-range `minimatch`, `glob` and `brace-expansion` entries collapse to `minimatch` `^11.0.1` and `glob` `^14.0.3` | One patched version of each across the `ui/` workspace |

### Fixed

- Device-addressed reads stay within the device: a `logs_multi`, `stats`, `list` or `historical_logs` read addressed to
  one device answers with that device's records only
- A device spec whose `config` is an array is refused (`ERR_DEVICE_CONFIG_INVALID`) rather than accepted
- After a Kernel restart, a Worker restored from the store keeps its `deviceFamily` and `brand`, and so its RBAC name
  and its `worker.list` row, before it reconnects
- A Worker that registers again releases the devices it no longer lists, so the Worker that took them over is no longer
  refused
- `mdk-agent` can use an MCP server that requires a token (see Added), and a 401 at connect names the flags that fix it
- `mdk create app` points a permissions change at `mdk add app <package> --accept-permissions`, then `mdk rbac apply`,
  rather than `mdk rbac init`, which leaves an existing role alone
- `mdk run`'s install hint points at the catalog source
- `mdk -v` turns on the MDK components' debug logs, by setting `DEBUG=mdk:*` unless `DEBUG` is already set, and
  `mdk --debug` prints the stack trace of an unexpected failure, rather than both flags being accepted and ignored
- `mdk user passwd`, `mdk user disable`, and `mdk user enable` refuse a user the Kernel does not have
  (`No user named "<name>".`) rather than creating one under a mistyped name, when the caller may list users; a caller
  that may write users but not list them still gets the plain update. `mdk serviceaccount remove` fails for an agent with
  no credential and no registration rather than reporting it removed
- When `mdk create dashboard` cannot fetch the UI shell for the CLI's own release tag, its error suggests
  `--ref main` for a release that is not published yet. The hint could never appear, because `--ref` always carried a
  default
- Every `onShutdown` handler in `@tetherto/mdk-core` shares one shutdown: a signal runs each registered cleanup once,
  last-registered first, then exits once, and force-exits after the longest `forceMs` registered, rather than the first
  handler to finish exiting the process and cutting off the others, such as a cleanup of your own beside
  `getKernel({ handleSignals: true })`
- A shutdown the force timeout cuts short exits with code `1` rather than `0`, so a supervisor can tell it from a clean
  one. `getKernel({ handleSignals: true })` and `startGateway({ handleSignals: true })` take `shutdownForceMs` to set that
  timeout, `3000` ms by default, and a `forceMs` or `shutdownForceMs` that is not a number from `0` to `2147483647` throws
  `ERR_SHUTDOWN_FORCE_MS_INVALID`
- A Kernel, Worker, app runtime, client, or Gateway given a private DHT bootstrap binds its DHT node to the ports above
  the bootstrap's, then to any free port, rather than taking the bootstrap's default UDP port `49737` when it starts
  first and leaving the bootstrap to fail with `EADDRINUSE`
- `mdk status` reports a running app as running after an earlier `mdk run` was stopped with Ctrl+C: the app's child file
  under `.mdk/run/` is now removed on stop
- `mdk run dashboard` exits `1` when the dev server fails to start or exits, rather than printing `Dashboard running`
  and exiting `0`
- A refresh cookie whose value does not percent-decode is treated as no cookie rather than failing the request:
  `POST /auth/refresh` answers `401` `ERR_AUTH_UNAUTHORIZED` as it does with no token, and `POST /auth/logout` succeeds
  and clears the cookie
- An MCP server started with `credential`, against a Kernel in another process, binds the DHT node of its policy client
  to `config.kernelDhtHost`, rather than to every interface even when the stack is bound to loopback
- The example site's `GET /site/history?metric=hashrate` labels its series `H/s`, the unit its values are in, rather
  than `TH/s`. The values are unchanged
- When `npm install` fails under `mdk add` or `mdk create`, the CLI's failure line carries npm's own error code and
  message, for example a registry `404`, read from npm's debug log, rather than only the exit code
- `mdk run` warns when Node is older than 24, as `mdk create` already did, then carries on
- `mdk create app <name> --org <org>` writes `com.<org>.<name>` as the `mdk-app.yaml` id rather than always
  `com.example.<name>`; without `--org` the id is unchanged
- A dashboard install that fails on peer resolution is retried with `--legacy-peer-deps`. `mdk onboard` says when the
  retry succeeded, and warns when the dashboard's dependencies still did not install rather than reporting the scaffold
  as complete
- `mdk rbac show` exits `1`, with no comparison line, when it could not read the Kernel's policy, as with an expired
  session or a missing permission, rather than printing the error, then `differs: run mdk rbac apply`, and exiting `0`.
  `mdk rbac apply` and `mdk rbac init` report a refused sign-in or permission as `spec.rbac was not applied: <error>`
  rather than as a policy the Kernel refused
- With an expired session, or a signed-in user who may not list Workers, `mdk status` shows a running Kernel as up with
  the error under it and its Workers as `not checked`, rather than as down, and still exits `5`. `mdk sa list` prints
  `registrations not checked: <error>` and exits `1`, rather than reporting the Kernel down and exiting `0`
- `mdk add` detects a package's mock under an alternate name, not only `mock/server.js`
- The SATEC and Schneider power-meter mocks encode their registers on every read, and a mock transport drops open
  connections when it closes
- A mock accepts the plugin's device opts as its own
- The mock runner passes raw flags through npm's `--` unchanged, and a mock's CLI refuses a stray positional argument
  (`ERR_MOCK_CLI_POSITIONAL`) rather than ignoring it
- The Antspace and Bitdeer Workers allow the provisioning actions `registerThing`, `updateThing` and `forgetThings`
- The f2pool mock gives each transaction a unique id, with one row per UTC day
- The f2pool mock's random generators draw across their whole range: BTC payouts, the subsidy and fee split and pool
  balances no longer collapse onto the bottom of their range, and an integer draw no longer overruns its maximum
- A `LineChart` series flat at zero — an idle site's power, a pool with no blocks in the window — is banded above the
  axis floor instead of from -1.2 to 1.2, and `beginAtZero` now holds for it
- A `LineChartCard` timeline option marked `disabled` is greyed out and cannot be picked, rather than rendering and
  clicking like any other interval: the flag now reaches the card's range selector, as it already did the
  `TimelineSelector` dropdown
- The agent panel's failure notices name the product, from `AGENT_NAME`, rather than reading "the agent", so a rename
  reaches them too
- The date range picker's presets agree with the Period select, and a rolling preset reads as the whole days it covers
- Every month in the date picker is drawn six weeks high, so the calendar keeps one height from month to month
- The `Dialog` ✕ button has an accessible name, "Close", in every dialog
- Date picker weekday labels read "Su Mo Tu" rather than upper case, and the `DatePicker` month caption no longer runs
  under the navigation arrows
- The date range button takes the shared control background (`--mdk-control-bg`) rather than the popover's
- A large `Select` is 40px tall, like the date range button, `CurrencyToggler` and the secondary `Button` beside it,
  rather than 42px: the trigger is `box-sizing: border-box` and takes `--mdk-control-height-lg` whole (see Changed)
- A `CurrencyToggler`'s unselected options are muted (`--mdk-color-text-muted`): their color named a token nothing
  defined, so they took the page's text color. A disabled option is dimmer still, on the toggler's own surface
- Node 25's own `localStorage` no longer shadows the one in the test DOM: beside the worker flag in
  `ui/vitest.config.base.ts`, a shared `ui/vitest.setup.base.ts` restores it, and a package opts in through
  `setupFiles`, as `react-adapter`, `react-devkit` and `ui-agent` do
- `Pagination`'s page-size select is named "Items per page" for screen readers: the label sat on the Radix `Select`
  root, which renders no element, so the trigger button was announced unnamed
- The sidebar group toggle is 24px wide rather than 20px, meeting the 24×24px minimum target size of WCAG 2.2 SC 2.5.8

## v0.15.0

### Overview

- Splits the protocol out of the Kernel as **`@tetherto/mdk-protocol`**, so the Client and the Worker Runtime speak the
  envelope without depending on the Kernel. The Kernel's own `protocol/*` paths still resolve, now as re-exports
- Gives a device **metadata**: a Worker declares the fields its devices may carry, the Kernel keeps them by `deviceId`, and
  `queryDevices` reads them back with a mingo filter, scoped to the devices the caller may read
- Sends **one command to many devices** in a single request, each admitted and logged, then verified on its own
- Runs a stack **in the background**: `mdk run --detach` under PM2, with `mdk stop`, `mdk restart` and `mdk status --wait`
- Adds **`mdk remove app`**, the reverse of `mdk add app`, down to the policy it applied
- Makes the published UI packages installable **outside the monorepo**: `@tetherto/mdk-react-adapter` declares the
  `date-fns-tz` it imports (and no longer needs `lodash` at all), and every package's `dist/` now carries the file
  extensions native ESM requires, so it loads in plain Node, under SSR and in Jest — not only through a bundler. Two CI
  gates keep it that way: `check:deps` fails on an import no package declares, and each build imports its own `exports`
  entries in bare Node

### Breaking changes

#### `MdkProvider` defaults to `bearerTokenAuth()`, not `gatewayRedirectAuth()`

A `<MdkProvider>` with no `auth` prop used to get the Gateway's OAuth-redirect provider, whose `bootstrap` adopts any
`?authToken=` on the address bar — so an app on a backend with no Gateway still signed itself in from whatever link it was
opened with, and persisted that token to `localStorage`. The default is now a plain bearer-token session: no `bootstrap`,
no `signIn`, no refresh cadence, nothing read from the URL.

An app that wants the redirect flow asks for it: `auth={gatewayRedirectAuth({ oauthBaseUrl })}`. Nothing else changes.

#### `gatewayRedirectAuth` requires the OAuth `state` nonce

`signIn()` now leaves for `${oauthBaseUrl}/oauth/google?state=<nonce>` and keeps the nonce in `sessionStorage`;
`bootstrap()` adopts `?authToken=` only when the same nonce comes back beside it, spends it, and refuses anything else with
a console warning. Without the check, a link of an attacker's choosing —
`https://your-app/?authToken=<their token>` — silently puts an operator inside the attacker's session (login CSRF /
session fixation).

**Your identity app must echo `state` back unchanged.** MDK ships no OAuth implementation, so this half is yours. Until it
does, `gatewayRedirectAuth({ requireState: false })` restores the old behaviour — and the vulnerability with it.

Start the flow through `<SignInGoogleButton>` or the provider's `signIn()`. The button no longer assigns
`window.location.href` itself; a hand-rolled navigation skips the nonce and the token it returns with is rejected. Use the
exported `beginGatewayRedirect()` for a custom trigger.

#### `passwordAuth()` keeps the access token in memory

`passwordAuth()` with no `store` used to default to the persisted `authStore` singleton, so the access token was written to
`localStorage['mdk:auth']` in plain text — readable by any injected script, and outliving the tab. Every description of the
provider said the opposite, including its own JSDoc and the security guide, and no test covered the default. It now defaults
to a `createAuthStore()` of its own and writes no token to storage.

Constructing it also clears an `mdk:auth` entry an earlier version left behind, so upgrading removes the token already on
disk rather than merely stopping new ones. Only when you pass no `store` — a `bearerTokenAuth` or `gatewayRedirectAuth` app
keeps its persisted session untouched. The `mdk:auth:session` flag 0.15 kept is removed from storage as well — nothing reads
it any more (see below).

**Call `restore()` before the first render.** The refresh cookie, not storage, is what carries a session across a reload;
an app that relied on the persisted token to stay signed in will otherwise land on its sign-in page. Pass `store: authStore`
to keep the old behaviour, accepting the readable token on disk.

#### Same-origin Google sign-in works again

`<SignInGoogleButton oauthBaseUrl="" />` threw on click. The button now routes through
`beginGatewayRedirect` so the `state` nonce gets minted, and that helper demanded an absolute URL —
but `''` is not a missing config, it is the same-origin deployment: the Gateway behind the UI's own
host, which is what `apiBaseUrl: ''` already describes and what the `SameSite=Strict` refresh cookie
requires. The base is now resolved against the current document, so `''` navigates to
`/oauth/google` and an absolute URL still wins. `signIn()` rejects only an **omitted** `oauthBaseUrl`.

#### `passwordAuth().restore()` always asks the Gateway

`restore()` used a `mdk:auth:session` flag in `localStorage` to skip a refresh call it believed would be refused, so a
first visit logged no `401`. The flag recorded what *this page* had seen — and a session can begin where the page cannot
see it: the Gateway's OAuth callback sets the refresh cookie and redirects back, so no sign-in runs and nothing is
written. Every Google sign-in was then skipped, and once a refused first load had recorded the negative, so was every
sign-in after it.

The flag is gone and `restore()` presents the cookie every time. The cookie is the source of truth and it is the
Gateway's to read; nothing cached in the page can be anything but stale. A first visit costs one refresh call, answered
`401`. `passwordAuth()` removes the old flag from storage on construction.

#### `mdkFetch` follows the active provider's session

`mdkFetch` is built once at import, so unlike `createMdkQueryClient` it cannot be handed a provider — it read the
`authStore` singleton unconditionally. Once a provider could keep its session elsewhere that became a split brain: the
React hooks followed `AuthProvider.store` while `mdkFetch` went on reading the singleton, so an app whose installed
bundles import `mdkFetch` had to pin its session to `authStore` or send unauthenticated requests.

Each bundled provider now registers the store it resolved, and `mdkFetch` reads that. An app that builds no provider
gets the singleton, as before. Last provider constructed wins — the same one-session-per-page assumption the singleton
already encoded; an app needing two concurrent sessions wants `createMdkQueryClient({ auth })`, which never consults it.

#### Auth hooks follow the provider's store

`useAuth()` and `useAuthToken()` — and so `useCheckPerm`, `useHasPerms`, `useIsFeatureEditingEnabled` and `RequireAuth` —
read the store the active `AuthProvider` publishes as `AuthProvider.store`, instead of always reading the `authStore`
singleton. This is what `bearerTokenAuth({ store: createAuthStore() })` and `passwordAuth({ store })` already claimed to
do: the session was written to the supplied store and read back from the singleton, so an in-memory session was invisible
to every hook.

A provider with no `store` (`noAuth()`, a hand-rolled one) still resolves to the singleton, so code that passed no `store`
is unaffected. `AuthTokenStore` now also requires `subscribe`, which both the singleton and `createAuthStore()` already
have — only a hand-written stub store needs updating.

#### The Kernel's HRPC caller allowlist is `allowlist`, not `whitelist`

`createKernel({ auth: { allowlist } })`, `getKernel({ hrpc: { allowlist } })` and `hrpc.allowlist` in `kernel.json`. The value
is unchanged. The old key is refused at start with `ERR_KERNEL_WHITELIST_RENAMED` rather than ignored, because an ignored key
would leave the fail-closed allowlist empty and reject every caller.

| Was | Now |
| --- | --- |
| `auth.whitelist`, `hrpc.whitelist` | `auth.allowlist`, `hrpc.allowlist` |
| `ERR_KERNEL_WHITELIST_INVALID` | `ERR_KERNEL_ALLOWLIST_INVALID` |
| `examples/mvp-site/backend/auth-whitelist.example.js` | [`auth-allowlist.example.js`](../../../examples/mvp-site/backend/auth-allowlist.example.js) |

`ERR_KERNEL_WHITELIST_RENAMED` is kept deliberately, so an unmigrated deployment fails loudly instead of admitting nobody.

#### `ActionsService.whitelistActions()` is `allowlistActions()`

Exported by [`@tetherto/mdk-worker/kit`](../../../backend/core/mdk-worker/lib/kit/index.js). The arguments and behavior are unchanged.
A host still calling `whitelistActions()` gets a `TypeError`, so rename the call before upgrading.

#### The Worker kit moved from `@tetherto/mdk-core` to `@tetherto/mdk-worker/kit`

`@tetherto/mdk-core` now covers the stack's lifecycle only: it starts the Kernel, the Gateway, and the services, and runs
local discovery and the private DHT. The device layer and services it used to export moved to
[`@tetherto/mdk-worker/kit`](../../../backend/core/mdk-worker/lib/kit/index.js) under the same names: `LogsService`,
`LogHistoryService`, `SettingsService`, `CommentsService`, `AlertsService`, `StatsService`, `SnapsService`, `ActionsService`,
`PoolService`, `Thing`, `Miner`, `Container`, `PowerMeter`, `Sensor`, `constants`, `templates`, `libStats`, and `utils`.

| Was, in `@tetherto/mdk-core` | Now |
| --- | --- |
| `@tetherto/mdk-core/lib/services/pool-utils/time` | `poolUtils.time` on `@tetherto/mdk-worker/kit` |
| `@tetherto/mdk-core/lib/services/pool-utils/constants` | `poolUtils.constants` on `@tetherto/mdk-worker/kit` |
| `@tetherto/mdk-core/lib/worker-infra` (`createWorkerInfra`, `THING_CONF_DEFAULTS`) | `createWorkerInfra`, `THING_CONF_DEFAULTS` on `@tetherto/mdk-worker/kit` |
| `DeviceProvisioningService` | `DeviceProvisioningService` on `@tetherto/mdk-worker/kit` |

Change the imports before upgrading. A name read from `@tetherto/mdk-core` is now `undefined`, and requiring a removed
subpath throws `ERR_PACKAGE_PATH_NOT_EXPORTED`.

Note that `createWorkerInfra` calls `allowlistActions` for its `writeActions`, so a host passing that option picks up the
rename above for free.

#### The in-repo container and temperature Workers load by directory

`@tetherto/mdk-worker-antspace`, `@tetherto/mdk-worker-bitdeer`, and `@tetherto/mdk-worker-seneca` are now `WorkerRuntimeV2`
packages, `mdk-contract.json` plus `src/`, and `mdk run` hosts them. Their `plugin` export and `startAntspaceWorker`,
`startBitdeerWorker`, and `startSenecaWorker` are removed, along with the `storeDir`, the store services, and the
`createWorkerInfra` setup those functions ran. With them go the `registerThing`, `updateThing`, and `forgetThings` write
actions and `seedDevices`, so these Workers no longer register devices at runtime: declare the devices in `mdk.yaml`. Load
the package directory with `WorkerRuntimeV2` instead. The device classes (`Antspace`, `AntspaceHydro`,
`AntspaceImmersion`, `Bitdeer`, and `SenecaSensor`) are still exported, for a host that drives a device without the runtime.

#### The Kernel's `allowKey()` refuses roles

`kernel.allowKey(key, roles)` and the HRPC listener's `allowKey` throw `ERR_KERNEL_CALLER_ROLES_UNSUPPORTED` when passed any
second argument, an empty array or `null` included, as an `allowlist` entry with `roles` already does at start. They used to
drop the roles silently, so a call written for the pre-0.13 API looked as if it granted access it never did. Admitting a key
only lets it connect; what it may do is set by `spec.rbac`. `allowKey(key)` is unchanged.

#### An unset `${NAME}` in `mdk.yaml` stops the load

`mdk.yaml` used to keep an unset `${NAME}` as its literal text, so a Gateway or app could start with `${API_TOKEN}` as its
token. Every command that loads the file now stops with a message naming the variable; `mdk status` reports it instead.
Set the variable in the environment or in the project's `.env`, or write `$${NAME}` for the literal text.

#### The private DHT bootstrap defaults to UDP `31737`, not `49737`

`49737` is HyperDHT's own default, so a QVAC node started first took the port and `mdk run` failed. Move a firewall rule
or a remote bootstrap address that names `49737` to `31737`.

#### `Progress` is a styled component, not the Radix namespace

`@tetherto/mdk-react-devkit` exported `Progress` as `export * as Progress` from `@radix-ui/react-progress`. It is now a
drawn bar, `<Progress value={60} />`. `Progress.Root` and `Progress.Indicator` are still the unstyled Radix parts;
`Progress.Progress`, `Progress.ProgressIndicator`, `Progress.createProgressScope` and the namespaced
`Progress.ProgressProps` type are gone, and `ProgressProps` is now the new component's props. Build a hand-laid bar from
`Progress.Root` and `Progress.Indicator`, or import the rest from `@radix-ui/react-progress`.

#### `setPowerMode` checks `mode` against the contract

Avalon's contract and the `mdk create worker` template make `setPowerMode`'s `mode` required and list the names it
accepts in `enum`. The Kernel and the Worker Runtime reject a missing or unlisted mode with `ERR_PARAM_REQUIRED: mode` or
`ERR_PARAM_ENUM: mode` before the command is queued, where Avalon used to answer `ERR_INVALID_MODE` and the template's
device `ERR_BAD_POWER_MODE`. Read a device's accepted names from `mdkClient.getCapabilities(deviceId)` rather than
hardcoding them.

#### `startServices` runs PM2 only

`startServices` no longer generates a Docker Compose stack. Any `runtime` other than `'pm2'` throws, and `image`, `host`,
`dht.subnet`, `dht.internal`, or a service `host` in its config stops it with `ERR_MDK_SERVICES_OPTION_UNSUPPORTED`.
Remove those options; to run services in containers, run `mdk/worker.js` under your own supervisor. A
`docker-compose.generated.yml` that MDK wrote is deleted on the next start.

#### `resources: ["*"]` with Gateway verbs no longer reaches `workers`

`workers` takes `list` and `delete`, which are also Gateway verbs, so a rule written for app routes, `resources: ["*"]` with
`verbs: [get, list, create, update, delete]`, used to grant `worker.list` and `worker.terminate` too. A Gateway verb now
reaches a Kernel resource only through a rule that names that resource exactly, or grants `verbs: ["*"]`. A glob such as
`work*` no longer reaches `workers` either. No other Kernel resource is affected: the rest use `read`, `write`, `vote` and
`delegate`.

A role that relied on the wildcard gets `ERR_RBAC_NO_MATCHING_RULE`, with no hint that the rule used to match. Add a rule
naming the resource, as the `viewer` role in the [security guide](../../guides/security/index.md) now does:

```yaml
- resources: [workers]
  verbs: [list]        # and delete, for a role that terminates Workers
```

#### A Gateway or MCP authority must be able to `delegate`

A front end now forwards a signed-in user to an app as the user's token delegated to the app's service account
(`auth.delegate`), never as the user's own token. A Gateway or MCP server given a custom `authority` object with no
`delegate(token, to)` keeps working for service accounts, but answers every signed-in user's app-route request `503`
`ERR_GATEWAY_ACTOR_UNAVAILABLE`. There is no fallback to forwarding the app alone. Add `delegate` to the authority, or use
the one [`@tetherto/mdk-app-runtime`](../../../backend/core/app-runtime/README.md) builds from a Kernel or a credential.

Two codes an app's HTTP client, or an agent over `/mcp`, can now see:

| Code | Status | Meaning |
| --- | --- | --- |
| `ERR_GATEWAY_ACTOR_REFUSED` | `401` | The issuer would not delegate the user's token: revoked or expired since it was verified. Sign in again |
| `ERR_GATEWAY_ACTOR_UNAVAILABLE` | `503` | The token could not be delegated: the Kernel is unreachable, or the authority has no `delegate` |

`auth.delegate` itself only delegates to an app's service account (`app:<name>`); any other name is refused with
`ERR_IDENTITY_DELEGATE_INVALID`.

#### `telemetry.pull` refuses a repeated Worker in `query.workers`

A `query.workers` list with the same Worker id twice used to be answered; it is now refused with
`ERR_PAYLOAD_WORKER_ID_DUPLICATE`. De-duplicate the list before sending it.

#### A new device id must be a valid RBAC name segment

`registerThing` refuses an id that is not a letter or digit followed by letters, digits, `.`, `_`, `:` and `-`, so no `/`,
`*`, whitespace or leading `-`, with `ERR_THING_ID_INVALID`. A device id is the last segment of its RBAC name, so such an id
used to register and then fail every Kernel request naming it with `ERR_RBAC_NAME_INVALID`. Devices already stored with
such an id still boot.

### Added

#### `@tetherto/mdk-protocol`, the protocol without the Kernel

A new publishable package holding the message envelope, the action set, the payload and parameter validators, the command
states and the device-metadata rules. [`backend/core/protocol`](../../../backend/core/protocol/README.md) exports `./actions`,
`./envelope`, `./schemas`, `./params`, `./command-states`, `./device-metadata` and `./dht`.

`@tetherto/mdk-client` and `@tetherto/mdk-worker` now depend on it rather than on `@tetherto/mdk-kernel`, so neither takes a
runtime dependency on the Kernel to speak to one. Nothing moves for a consumer: `@tetherto/mdk-kernel/protocol/actions`,
`/envelope`, `/params`, and `/schemas` still resolve, and so does `@tetherto/mdk-kernel/dht`, as re-exports of the new
package.

#### Device metadata, and a query over it

A Worker declares what its devices may carry with `metadataSchema` (the CLI passes the Worker's `config.metadata` from
`mdk.yaml`), and each device spec's `metadata` holds the values. The Kernel validates both at registration, keeps them by
`deviceId`, and answers the new `device.query` action over them.

```js
const { devices } = await client.queryDevices({
  query: { 'metadata.container': 'container-1' },
  fields: { 'metadata.socket': 1 }
})
```

`query` is a mingo filter and `fields` a mingo projection over `{ deviceId, workerId, metadata }`; `deviceId` is always kept.
Devices come back in `deviceId` order and only the ones the caller may `devices: read`; a caller with no `devices: read`
rule at all is refused the call. An unsafe operator or a `limit` outside 1 to 10000 is
refused with `ERR_QUERY_INVALID`, and a device whose metadata does not match its Worker's schema is named in
`ERR_DEVICE_METADATA_INVALID`. Metadata is labels only: it never reaches the plugin, and a Worker that fails to store it is
logged rather than failing the registration that carried it.

#### One command to many devices

`sendCommandBatch(deviceIds, command, params?)` on [`@tetherto/mdk-client`](../../../backend/core/client/README.md) sends one command
to up to 1000 distinct devices in a single request, carried by the new `command.request-batch` action. The Kernel admits each
device as its own `sendCommand`: validated, written to the command log, queued and verified separately, so one device's
rejection does not stop the others. Authorization covers the whole list, so the request is refused unless the caller may write
every device named.

`getCommandStatusBatch(commandIds)` reads up to 1000 of those results in one call, over `command.status-batch`.

#### Running a stack in the background

| Command | What it does |
| --- | --- |
| `mdk run --detach` | Runs the stack under PM2 as one process per project, `mdk-<stack>-<hash>`, logging to `.mdk/logs/`, and returns once the stack logs `Stack running.` It outlives the terminal |
| `mdk stop` | Removes a detached stack from PM2, or sends `SIGTERM` to a foreground one, then waits until the Gateway port is free |
| `mdk restart` | Restarts a detached stack and returns once it is running again |
| `mdk status --wait [seconds]` | Waits for the stack to come up rather than reporting what it finds at that instant |
| `mdk run --file <path>` | Runs a stack from a named file instead of `mdk.yaml` |

`mdk status` reports how the stack runs: the PM2 process name, PID, uptime and restart count, or `foreground, PID <n>`. On
Windows PM2 is stopped over IPC (`shutdown_with_message`), so a detached stack shuts down gracefully there too.

#### `mdk remove app <name>`

Undoes `mdk add app`: it removes the app's `spec.apps` entry, its `app-<name>` role and binding in `spec.rbac`, its credential
and, unless another app or worker still uses it, its npm package, then applies the policy to a running Kernel. It refuses a
running app or an unknown name and changes nothing. It holds the app's run lock while it works, and can be re-run to finish an
interrupted removal.

#### Container UI in the devkit

`@tetherto/mdk-react-devkit` draws a container site: `ContainerCard` and `RackTable` for the overview, `SocketGrid`,
`SocketLegend`, `SocketZoomControls`, `HeatScaleLegend`, `SidePanel`, and `Workbench` for the socket views,
`PowerCommandControls`, `ConfirmPowerDialog`, and `PowerAdjustmentPanel` for power commands, and `ContainerDetailTabs`.
The `usePowerSelection`, `usePowerAdjustment`, and `useSocketSelection` hooks hold the selection and the pending
adjustment, `useHeatmap` the heatmap's metric and a color scale recomputed from the layout on every render, and
`useActiveTabInView` scrolls the active tab of a narrow strip into view. `usePowerAdjustment` takes a `maxPct` for a site
that allows overclocking (`PCT_MAX`, 100, when omitted). `HeatmapLegend` takes a `variant`, `steps`, and a `midLabel`.
A unit with no power controls, such as a mining group, passes `controlsSupported={false}` to `PowerCommandControls` and
`controlsSupported: false` to `usePowerAdjustment`: the controls give way to a message naming the `unitNoun`, and no
command is sent. `ContainerCard` passes a `rackHeader` to its rack table. The heatmap anchors its colors on the
container's median reading.

#### Smaller additions

- An app can put its own content in the middle of the dashboard header, such as a stats bar: a React component set as
  `header` on its UI module through `defineMdkApp`, not in `mdk-app.yaml`. The shell template shows it, with the app's
  `displayName` beside the MDK lockup, on that app's pages, behind an error boundary, so a header that throws while
  rendering leaves the slot empty rather than taking the header down. An `icon` on the UI module is drawn on the app's
  sidebar row, with a generic glyph when the app ships none. `mdk validate app` and the shell reject a `header` that is not
  a React component
- `ProfileMenu` takes an `identity` (`name`, `primary` such as the email, `role`, and an optional `icon`) as the menu's
  first row; a `ProfileMenuItem` takes an `overline` above its label; and `MdkWordmark` takes `variant="lockup"`
- `@tetherto/mdk-react-adapter` adds `useQueryView`, one route's parsed body as a loading, error, or ready view,
  `useMappedView`, a view's data reshaped once per response, and `useNow`, the clock rounded to a step.
  `@tetherto/mdk-ui-foundation` adds `mdkFetchParsed`, which fails with `MdkParseError` when a body drifts from the
  contract, and `periodSearchParams`
- In the devkit, `ControlGroup` labels a set of toolbar controls, `SegmentedControl` is a row of buttons for one choice
  among a few, with `BitcoinUnitToggle` its BTC / Sats preset, `EmptyState` takes an `action` and a `layout`,
  `ChartContainer` an `error` and a `highlightedValue.label`, and bar charts a `yUnitPlacement` and
  `showDataLabels="auto"`; `Button`'s `ghost` variant gets its own styles; and `ExpandIcon` and `CollapseIcon` join the
  icons. `SingleStatCard` takes `variant="flat"`, `Tag` any CSS color as its `color`, and `PeriodControl` `children` for
  the page's own controls. In `buildBarChartData`, a series takes `fill: 'solid'`, a line takes `dashed` and `spanGaps`,
  and a `null` value leaves a gap in a bar series, or in a line with `spanGaps: false`. `scaleSeriesToUnit`, `hasContent`, `BITCOIN_UNIT_LIST`, `BITCOIN_UNIT_LABELS`, and
  `isBitcoinUnit` are new, and `UNITS` gains price units such as `$/BTC`, `$/MWh`, and `sats/vB`
- The shell template shows the build version in the user menu
- A custom shell can mount installed apps the way the shell template does, without copying its code. The
  `@tetherto/mdk-ui-foundation/app-page-paths` subpath (also in the package root) exports `APP_PAGES_BASE`,
  `APP_PAGES_ROUTE`, `buildAppPagePath`, `appNameAt`, `toRouterPath`, and `isAppIndexPath` for the `/app/<name>/…` routes,
  and the devkit exports `appPageSidebarItems`, an app's pages as sidebar entries, and `sidebarActiveId`, the entry the
  current URL selects
- `mdk create dashboard` run outside an MDK checkout copies the template from `MDK_DASHBOARD_TEMPLATE_DIR` when it is set,
  for working against a local template rather than the published one; inside a checkout it uses the checkout's template
- A scaffolded app ships `test` and `lint` scripts, and takes its `mdk-app.yaml` id from `--id`, which overrides the id
  `--org` derives
- A Worker's `config` in `mdk.yaml` resolves `${NAME}`, as `spec.gateway.config` and `spec.apps[].config` already did, so
  a device password can live in the project's `.env` rather than in `mdk.yaml`
- `formatChartDate` in the devkit takes an optional last argument, `timeZone`, an IANA name such as the site's, so chart
  labels and tooltips fall on the site's day rather than the browser's. Omitted, the date is written in the runtime's own
  timezone, as before; an unknown name throws a `RangeError`
- `RequireAuth` takes a `currentPath` to remember in place of the browser's own location, for a hash-routed shell whose
  route is in the hash. `SiteStatsBar` takes a `containerLabel` and `Workbench` a `unitNoun`, for a site that does not
  call its units containers
- `@tetherto/mdk-ui-foundation` adds `toCsvColumns`, CSV through a typed column spec, with `CsvColumn` and `csvNumber`
  for rounding a numeric field

### Changed

- An app's `config` in `mdk.yaml` is **deep-merged** over the defaults in its `mdk-app.yaml` rather than replacing them.
  Nested mappings merge key by key, so a site can change one setting and keep its siblings; anything else, arrays included,
  replaces the default whole. The Kernel client and the data directory stay the runtime's own and neither layer can replace
  them
- Every third-party runtime dependency in a backend package is pinned to an exact version, and the same version everywhere it
  appears. `npm run check:deps` enforces that, along with nothing undeclared and nothing unused, so a package installed from
  npm resolves what the monorepo's hoisting used to hide
- `@tetherto/mdk-cli` declares `"npm": ">=11 <12"` in `engines`, and `mdk status` checks the npm that runs in the project
  directory against it: an npm outside the range is flagged with the install command that fixes it and exits `4`, as an old
  Node does
- `mdk run`'s refusal of a `spec.rbac` that binds nobody says what `mdk rbac init` does, rather than only that the boot was
  refused
- The agent no longer offers its own app's routes as MCP tools
- A shutdown run by `onShutdown` exits with code `1`, rather than `0`, when a cleanup throws, and prints each failure to
  stderr, as it now does for a forced exit at `forceMs`. Under `getKernel({ handleSignals: true })` that includes a
  `kernel._cleanup` step that throws or a `stop()` that rejects, such as a chained Worker's
- A second `SIGINT` or `SIGTERM` during a shutdown no longer kills the process mid-cleanup: it is reported on stderr and the
  cleanups carry on, still bounded by `forceMs`
- `DataTable` sizes a column without `size` by its content and shares out spare width; `size` pins a column, and
  `minSize` is a floor. The table's `min-width` is the sum of those, so it scrolls sideways only when it must, and its
  scrollbar shows on hover in grey. Header and body cells use smaller, lighter type, and `Pagination`'s `showTotal`
  reads "Showing 1-20 of 247"
- MDK's own Worker contracts carry `contractVersion: "1"` and the schema's unit names, so the `unit` that
  `getCapabilities` returns changes: Avalon, Antspace, Bitdeer, and Seneca temperatures read `°C` (was `C`), Avalon
  `fan_speed` `rpm` (was `RPM`) and `efficiency` `J/TH` (was `W/TH`), ABB `reactive_power` `var` (was `VAR`), SATEC and
  Schneider `power_factor` `ratio`, and F2Pool `workers_online` `count` (both were empty). A dashboard that matches on unit
  strings needs the new ones. The unit vocabulary also accepts `H/s`, `BTC`, `var`, and `ratio`. Antspace's
  `setLiquidSupplyTemperature` rejects a value outside 0 to 100 °C with `ERR_PARAM_RANGE`
- The high-power-mode purple is lighter: `COLOR.PURPLE_HIGH` is `#A78BFA` (was `#8B5CF6`) and
  `--mdk-color-purple-high` is `167, 139, 250` (was `139, 92, 246`), so a
  purple `Indicator` and other text drawn on a tint of it meet WCAG AA contrast. A chart series that only wants a purple,
  with no power-mode meaning, takes `CHART_COLORS.VIOLET` instead

### Deprecated

- A device spec's `info` block (`config.devices[].info` in `mdk.yaml`). It is unchecked, the Kernel never sees it, and only
  aggregates read it, as an untyped `info.<key>`. The runtime logs a deprecation warning when any device carries one.
  Declare the same labels as device metadata (see "Device metadata, and a query over it" under Added) and read them as
  `metadata.<field>`. It still works, and may be removed in a later release under the versioning and deprecation policy

### Removed

- The root `overrides` block no longer pins `body-parser`, `brace-expansion`, `fast-uri`, `fastify`, `@fastify/static`,
  `@fastify/oauth2`, `glob`, `hono`, `@hono/node-server`, `hyperdht`, `ip-address`, `js-yaml`, `proxy-addr`, `qs`,
  `smol-toml`, `source-map-js`, `tar`, `@tootallnate/once` or `undici`. A package that uses one of them directly now
  declares the version it needs, which `check:deps` keeps honest. `fast-uri` resolves within its dependents' own
  ranges. `js-yaml` and `smol-toml` come from `markdownlint-cli` 0.50.1. `undici` is no longer installed, because
  `mdk-agent` now uses `ai` 7.0.186 and `@ai-sdk/openai-compatible` 3.0.97. Of the overrides that remain, `crypto-js` and
  `serialport` stand in for a package, and `katex` sets the version of a transitive dependency. A new one holds
  `run-con`'s `ini` at `^6.0.0`, whose code matches 7.0.0 but whose engines accept any Node 24, so a root install on
  Node below 24.15 no longer warns. Drop it once the root `engines.node` floor reaches `>=24.15`

### Fixed

- The power chart on the MVP site's Power & Sensors page shows data again: `/site/history?metric=power` reads each
  contract meter's `active_power` from its Worker's telemetry store, per meter, so a caller allowed only some meters still
  gets theirs
- `mdk status` no longer prints a 404 into the `mdk run` terminal on every probe. `mdk run` has the Gateway write a token
  to `.mdk/gateway/status-probe.token`, and a loopback probe that carries it stays out of the request log
- The MVP site's `npm start` stops with `ERR_DHT_PORT_IN_USE`, naming the port and the fix, when another process holds the
  private DHT bootstrap port, rather than leaving `dht-bootstrap` restarting in a loop
- `LineChart` builds its tooltip out of DOM nodes instead of an HTML string, closing a stored cross-site scripting hole.
  A dataset's `label`, the chart's `unit`, a `yTicksFormatter` result, `extraTooltipData` and `borderColor` were all
  interpolated into markup that was then assigned to `innerHTML` — and in a real deployment a label is a device,
  container or pool name read back from the fleet. Renaming a miner to `<img src=x onerror=…>` therefore ran script in
  the session of every operator who hovered the chart, which is a fleet-control session. Each value is now written with
  `textContent`, and `borderColor` is set through CSSOM so a value that is not a colour is discarded rather than closing
  the `style` attribute. `extraTooltipData` is shown as text: it is typed `string` and was never documented as markup, so
  a caller passing HTML now sees it escaped. `npm run check:html-sinks` keeps the sink from coming back
- `toCsv` and `downloadCsv` in `@tetherto/mdk-ui-foundation` no longer write a cell a spreadsheet runs as a formula
  (CSV injection, present in 0.14.0). An export carries device-reported text such as a serial or a name, so a device
  reporting `=cmd|…` put an executable cell in front of whoever opened the file. A string starting with `=`, `+`, `-`,
  `@`, a tab, or a carriage return is now written with a leading `'`, which a spreadsheet shows as plain text; numbers
  are written as they are, so they still sum
- `@tetherto/mdk-ui-agent` no longer fetches an image an answer asks for. `![](https://somewhere/x)` in markdown is an
  `<img src>`, and an `<img src>` is a GET the browser issues on its own before the operator has read a word. Everything in
  the model's context is attacker-reachable — a renamed miner, a pool response, a log line — so text injected into any of
  them can end an answer with an image whose URL carries whatever the model was just looking at, out of the operator's
  authenticated session to a server of someone else's choosing. No approval, no click, nothing in the transcript to see.
  The panel renders a placeholder naming the destination host instead, so the attempt is visible and following it is a
  deliberate click in a new tab with no referrer. Raw-HTML `<img>` was already ignored; the markdown form was not, and the
  test that read as covering it only ever exercised the first
- `@tetherto/mdk-ui-agent` stops a chat transcript outliving the session that produced it. History is persisted to
  `localStorage` because the Gateway keeps none, and it holds fleet data — device and container names, pool identifiers,
  the head of every tool result — but nothing cleared it: signing out left the whole transcript for whoever used the
  browser next. It is now dropped whenever the `authStore` token appears or disappears, which covers both a sign-out and
  the sign-in of a different operator on a workstation where no one signed out; the entry is removed rather than emptied,
  and other tabs follow — including when one of them wrote the key back in between, and without the union that stops two
  tabs overwriting each other handing the history straight back. A live turn goes with it: the half-written answer is
  dropped and its stream aborted, so an approval card proposing a device reboot cannot be left on screen for whoever signs
  in next. A token merely rotating, which a silent refresh does every few minutes, is not a change of operator and keeps
  the history, as does a gateway running without auth. `createConversationStore({ session })` points it at a host's own
  session model, `createConversationStore(…).destroy()` releases a store built per page, and
  `conversationStore.getState().reset()` clears it by hand
- `passwordAuth().signInWithPassword()` and `beginGatewayRedirect()` end the current session before starting a new one,
  rather than writing the new token over the old. Reaching the sign-in route while a token is still held is ordinary — it
  is not behind the auth guard — and overwriting made one operator replacing another indistinguishable from a token
  refresh to anything watching the store. Nothing that was correct before changes: the store passes through `null` on the
  way in instead of going straight from one token to the next
- A route's `summary` is escaped and flattened in the generated HTTP reference, so one carrying a pipe or a newline cannot
  shift or split its table row. Every path parameter is emitted `required: true`, which OpenAPI requires and the route table
  does not, so a declaration that passed the route-table check can no longer generate a document validators reject
- `routeTableToOpenApi` reads a route's `http.summary`, `http.description`, `http.tags` and `http.deprecated`, which the
  route-table schema accepts and the generator ignored: a route described only under `http` was reported as a declaration gap,
  and a deprecated route was generated as current. An explicit `schema` now wins over the `http` forms, matching the loader,
  so the reference no longer describes a request the Gateway does not enforce
- The MVP site example's overview keeps the devices a partly-permitted caller may read. The Kernel authorizes a
  Worker-scoped read against every device the Worker owns, so the overview's one read per Worker was refused and the
  Worker dropped; on that refusal the overview now reads the permitted devices one by one
- `mdk create dashboard --force` from a local template (the MDK checkout's, or `MDK_DASHBOARD_TEMPLATE_DIR`) restores the
  existing dashboard when the replacement fails, and refuses a template directory that has no `package.json` or does not
  exist, rather than removing the target first. The default GitHub fetch still writes over the target in place
- `mdk add worker` seeds `config.telemetryPollIntervalMs: 60000` on the `mdk.yaml` entry it writes when the package's
  contract declares no sweep interval. Without one from either place the Worker runtime opens no telemetry store, so the
  Worker was added in a state where `snapshot` and `aggregate` reads answered `ERR_TELEMETRY_STORE_DISABLED` and
  `pullSnapshot()` / `pullAggregate()` came back empty. A contract that sets its own interval is left to govern, not
  overridden, and the command reports what it seeded
- `mdk run` and `mdk validate worker <name>` warn about a Worker that will store no telemetry, rather than leaving it to
  be discovered by a `snapshot` or `aggregate` read that answers `ERR_TELEMETRY_STORE_DISABLED`. Such a Worker registers
  and reports healthy, so nothing used to point at the missing `telemetryPollIntervalMs`; this covers the entries
  `mdk add worker`'s seed cannot reach, written by hand or carried over from an older project.
  `telemetryPollIntervalMs: null` is a deliberate choice and is not warned about
- `mdk add worker` seeds `config.devices[].opts` from the package's own `smoke.config.js` instead of writing a generic
  `host`/`port`/`serial` placeholder. A plugin that needs more than an address — the Whatsminer Worker needs a
  `password`, the Modbus power meters a `unitId` — was added in a state where it threw `ERR_DEVICE_CONFIG_INVALID` on
  every telemetry channel, on every sweep, while the Worker still reported `READY` and `HEALTHY` with its full device
  count, and nothing in `mdk.yaml` said which keys were missing. A package with a bundled mock gets the example's values
  with the project's own mock port, so the entry runs as written; one without gets the same keys with `null` values,
  since the example's point at its mock. The example owns the key set, so a package that reads `address` is not handed a
  `host`. Reading it runs that one file of the package in a separate process with a deadline — install scripts still do
  not run — and `--no-seed-opts` skips it
- `mdk add worker --path <dir>` declares a Worker package already on disk, with the same validation, seeding and
  `mdk.yaml` entry as an installed one and without involving npm. Wiring in a local checkout previously meant writing
  the `spec.workers` entry by hand, which is where the device options were most often missed
- `mdk run` warns when a Worker's declared `config.devices[].opts` is missing options its package's `smoke.config.js`
  sets, covering the entries the seed above cannot reach. `mdk validate worker` does not carry this warning on purpose:
  reading the example config runs the package's own `setup()`, and checking a package must not be a way to execute it
- `mdk stop` no longer cuts a running `mdk remove app` short
- `passwordAuth().restore()` in `@tetherto/mdk-ui-foundation` no longer asks the Gateway for a refresh when the browser
  holds no token and has no session to renew: never signed in, signed out, or last refused with a 401. A first visit makes
  no request and logs no 401. A `localStorage` flag, `mdk:auth:session`, holds no secret, only whether a session may exist;
  where site data is blocked, `restore()` asks the Gateway as it did before
- `downloadText`, and so `downloadCsv` and `downloadJson`, revokes the file's object URL after the click has been
  handled rather than in the same task, which cancelled the download in Safari
- A `Button` with a `size` keeps its label inside its height: the block padding is dropped and the label no longer wraps,
  so a long one widens the button rather than spilling over its top and bottom edges
- The MCP server reports `@tetherto/mdk-mcp`'s own version to a connecting client rather than a fixed `1.0.0`
- `mdk whoami` fails with `ERR_CLI_SESSION_EXPIRED` and exits `1` once the session's refresh token has run out, as a
  command that calls the Kernel does, rather than still naming the signed-out user. An expired access token alone is not
  an error, since the next Kernel call renews it
- `DateRangePicker` fits a phone: under 640px its months stack and its modal takes the window's width, rather than the
  second month being cut off. A `Dialog`'s height cap is measured from `100svh` rather than `100vh`, so its bottom no
  longer sits under a phone browser's bars. `CurrencyToggler` wraps options that do not fit onto more lines, rather than
  running off a narrow card, as `SegmentedControl` does; `wrap={false}` keeps one fixed-height line
