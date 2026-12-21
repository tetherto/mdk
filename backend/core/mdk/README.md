# @tetherto/mdk-core

## Overview

Lifecycle utilities for MDK. This package starts the [Kernel](../kernel/README.md), the [Gateway](../gateway/README.md)
HTTP server, and the services, such as [device Workers](../../workers/README.md), and runs local discovery and a private
HyperDHT, without you wiring the lower-level APIs yourself.

## Prerequisites

- Node.js [>= 24](../../../docs/reference/setup/environment.md#nodejs-support)

## Install

This package is part of the MDK monorepo and requires both core and Worker dependencies. After cloning, install from the repo root:

```bash
npm install
```

Deep imports are closed: the package reference lists [every importable subpath](../../../docs/reference/setup/packages.md#export-subpaths) from the `exports` map in
[`package.json`](./package.json), and anything outside it fails to resolve with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

The package covers lifecycle only: `initialize`, `getKernel`, `startKernel`, `startGateway`, `waitForDiscovery`, `onShutdown`,
`shutdown`, `startServices`, the private-DHT helpers (`startDhtBootstrap`, `dhtFromEnv`, `parseBootstrap`, `parseDhtHost`,
`resolveDhtHost`) and the `DEFAULT_TOPIC_FILE`, `DEFAULT_KEY_FILE` and `DEFAULT_TRUSTED_KEYS_DIR` constants. Device-domain
code (`Thing`, `Miner`, `PoolService`, the store-backed services, templates, `libStats`) is in
[`@tetherto/mdk-worker/kit`](../mdk-worker/README.md#device-kit-tethertomdk-workerkit).

The [run a mining site tutorial](../../../docs/tutorials/run-a-site.md) is the full clone-and-install walkthrough.
> [!IMPORTANT]
> No Worker Plugin is published to npm: `@tetherto/mdk-worker-avalon` and every other `@tetherto/mdk-worker-*` under
> [`backend/workers/`](../../workers/README.md) is a private workspace member. The `WorkerRuntimeV2` examples on this page host
> `./workers/demo-miner`, the Worker `mdk create worker demo-miner` scaffolds from the published `@tetherto/mdk-cli`, with its
> device simulator. [`startServices`](#generated-stacks) runs from an MDK checkout and resolves a Worker by package name, so its
> examples name `@tetherto/mdk-worker-avalon`, which resolves only inside the monorepo after the root `npm install`.

## Usage

Scaffold a Worker with `mdk create worker`, install the packages the host script requires (the scaffold does not), and start
the device simulator the Worker ships, which listens on `127.0.0.1:18080`:

```bash
npx @tetherto/mdk-cli create worker demo-miner --dir .   # → ./workers/demo-miner
npm install @tetherto/mdk-core @tetherto/mdk-worker
npm run mock --prefix workers/demo-miner
```

Then, in another terminal, host it from the project root (`WorkerRuntimeV2` resolves `./workers/demo-miner` from
`process.cwd()`):

```js
const { getKernel, startGateway, waitForDiscovery, shutdown } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

// 1. Start Kernel
const kernel = await getKernel()

// 2. Start a Worker: WorkerRuntimeV2 hosts a Worker package by directory (see
//    @tetherto/mdk-worker). Worker RPC is fail-closed: allow only the key the
//    Kernel dials with, so every command goes through the Kernel.
const runtime = new WorkerRuntimeV2('./workers/demo-miner', {
  workerId: 'demo-miner-rack-1',
  storeDir: './data/demo-miner',
  allowedKeys: [kernel.getClientPublicKey()],
  devices: [{ deviceId: 'DEMO-001', config: { host: '127.0.0.1', port: 18080 } }]
})
await runtime.start()

// 3. Register the Worker with Kernel (same-process mode, no DHT/local discovery needed)
await kernel.registerWorker(runtime.getPublicKey())

// 4. Wait for Kernel to discover and register the Worker
await waitForDiscovery(kernel)

// 5. Optionally start the HTTP API (admits the Gateway's key on the Kernel; the
//    Worker keeps allowing the Kernel alone)
const server = await startGateway({ kernel, port: 3000 })

// The SDK installs no SIGINT/SIGTERM handlers unless asked
// (getKernel({ handleSignals: true })). Tear down explicitly:
// await shutdown(kernel)
```

> [!NOTE]
> - There is no single generic `startWorker(WorkerClass, opts)` entry point: a Worker package is a directory that
> [`WorkerRuntimeV2` hosts](#start-a-worker).
> - [Worker deployment options](../../../docs/concepts/deployment-topologies.md) include same-process, local, and DHT.
> - `getKernel()` with no `rbac` keeps the policy last applied to its store, and a fresh store has none, so every HRPC
> request is refused until a policy binds its caller. The `rbac` and `serviceAccounts`
> [options](#getkernelopts--promisekernelmanager) apply a policy and register the accounts that sign in under it; the
> [host-script credential step](../../../docs/guides/workers/test-a-worker.md#give-the-host-script-an-identity) runs it
> end to end with `kernelCredential` on the client.

## API

### `getKernel(opts?)` → `Promise<KernelManager>`

Start the Kernel with defaults suited for single-process development. Automatically:
- In DHT mode, reads the topic from `DEFAULT_TOPIC_FILE` or generates one if absent
- In local mode, watches a shared Worker-key directory and does not create or join a DHT topic
- Publishes the HRPC public key as hex to `DEFAULT_KEY_FILE` after start, so out-of-process clients can connect without configuration
- Starts the HRPC listener **fail-closed**, admitting only the keys in `opts.hrpc.allowlist` (none by default) and
  [those added later](#trust-and-admission)
- Applies `opts.rbac` and registers `opts.serviceAccounts` at boot, before any caller is admitted. Without them the
  store's last policy stands, and a fresh store has none: a request with no token gets `ERR_KERNEL_TOKEN_REQUIRED`, one
  with a token gets `ERR_KERNEL_ACTION_FORBIDDEN`
- Publishes `kernel.pub` (its worker-dialing key, `kernel.getClientPublicKey()`) to the trusted-keys dir and admits the
  other keys published there
- With `opts.handleSignals: true` only, registers `SIGINT`/`SIGTERM` handlers that drain `kernel._cleanup`, stop the
  Kernel, and exit with code `0`. The process exits with code `1` instead, with the reason on stderr, when a `_cleanup` step
  throws, `stop()` rejects, or the shutdown outlasts `opts.shutdownForceMs`, as the
  [`onShutdown` outcomes](#onshutdowncleanupfn-opts--handler) describe. The default (library use) leaves the process's
  signals alone; call [`shutdown(kernel)`](#shutdownhandle--promisevoid) yourself.

The key file is not deleted on shutdown: the key is stable across restarts (HRPC seeds persist in the Kernel store), so a leftover
file stays correct for the same store directory.

```js
const kernel = await getKernel()
// kernel.topic — hex DHT topic used, or undefined in local mode
// kernel.getPublicKey() — HRPC public key
```

| Option            | Status   | Type     | Default  | Description |
| ----------------- | -------- | -------- | -------- | --- |
| `opts.root`       | Optional | `string` | `~/.mdk` | Data root directory |
| `opts.storeDir`   | Optional | `string` | Under `opts.root` | Override Hyperbee store path |
| `opts.discovery`  | Optional | `object` | DHT mode | Discovery config: `{ mode: 'dht' \| 'local', dir?, workerKeys?, allowAnyWorker? }`. In DHT mode a Worker announcing on the topic is admitted only if its RPC key is in `workerKeys` (or added later with `kernel.allowWorkerKey()`); an empty list admits nobody unless `allowAnyWorker: true` (development only, logs a warning). Local mode and `registerWorker()` do not use this list |
| `opts.topic` | Optional | `string` | Read from `opts.topicFile` if it exists, else a fresh random topic (not persisted) | 32-byte hex DHT topic; overrides the topic file |
| `opts.topicFile`  | Optional | `string` | `DEFAULT_TOPIC_FILE` | Path to the topic file |
| `opts.keyFile`    | Optional | `string\|false` | `DEFAULT_KEY_FILE` | Path for the HRPC key file; `false` to disable publishing |
| `opts.hrpc`       | Optional | `object\|false` | Enabled, empty allowlist (admits nobody) | HRPC config; `false` disables the listener |
| `opts.hrpc.allowlist` | Optional | `Array<string\|{key}>` | `[]` | Caller allowlist. Who may connect; what a caller may do is set by its access token and `spec.rbac` ([authorization](../kernel/README.md#caller-admission-and-authorization)). `createKernel()` in `@tetherto/mdk-kernel` names this option `auth.allowlist` |
| `opts.hrpc.allowAll` | Removed | `boolean` | None | Refused at start ([`ERR_KERNEL_ALLOW_ALL_REMOVED`](../kernel/README.md#errors)): admission never admits every peer. An entry with `roles` is refused too ([`ERR_KERNEL_CALLER_ROLES_UNSUPPORTED`](../kernel/README.md#errors)) |
| `opts.hrpc.bootstrap` | Optional | `array` | Public DHT | HyperDHT bootstrap nodes; pass the same list to every component on a private DHT network |
| `opts.hrpc.dhtHost` | Optional | `string` | All interfaces | Interface the Kernel's DHT node binds: `127.0.0.1` on one machine, a LAN address on an isolated LAN |
| `opts.trustedKeysDir` | Optional | `string\|false` | `<root>/.trusted-keys` | Same-machine key rendezvous (see [Trust and admission](#trust-and-admission)); `false` disables |
| `opts.rbac`      | Optional | `object\|null` | The policy last applied to this store; a fresh store has none, which denies everything | `spec.rbac` from `mdk.yaml`, validated ([`ERR_RBAC_POLICY_INVALID`](../rbac/README.md#errors)) and applied at boot. `null` means no policy, which denies everything |
| `opts.serviceAccounts` | Optional | `Array<{ name, publicKey }>` | The accounts already registered | The exact set of service accounts to register at boot: `app:<name>` for an app, a lowercase name for an agent or script, each with its 32-byte hex Ed25519 public key (`generateCredential()` in [`@tetherto/mdk-identity`](../identity/README.md#usage)). An account not listed is removed |
| `opts.identity` | Optional | `object` | The issuer's defaults | [Token issuer](../identity/README.md#tokens) settings: `issuer`, `accessTtlSec`, `refreshTtlSec`, ... |
| `opts.telemetryPullMs` | Optional | `number` | The Kernel's own default | Telemetry poll interval in ms |
| `opts.healthPingMs` | Optional | `number` | The Kernel's own default | Health ping interval in ms |
| `opts.statePullMs` | Optional | `number` | The Kernel's own default | Worker identity and device-list refresh interval in ms |
| `opts.handleSignals` | Optional | `boolean` | `false` | Install `SIGINT`/`SIGTERM` handlers that stop the Kernel and exit the process, with code `1` and the reason on stderr when a cleanup step throws, `stop()` rejects, or the shutdown is forced. Set it in a standalone Kernel process |
| `opts.shutdownForceMs` | Optional | `number` | `3000` | With `handleSignals`: time in ms for draining `kernel._cleanup` and stopping the Kernel before the process force-exits with code `1`. Anything other than a number from `0` to `2147483647` (Node's timer limit) throws [`ERR_SHUTDOWN_FORCE_MS_INVALID`](#errors) before the Kernel starts |

Cadence options are flat on `getKernel()`. For nested `cadences` configuration, use the
[`createKernel()` API](../kernel/README.md#createkernelopts--kernelmanager).

### Start a Worker

There is no generic `startWorker(WorkerClass, opts)` export in this package. A Worker package (such as
the one `mdk create worker` scaffolds) is a directory `@tetherto/mdk-worker`'s
[`WorkerRuntimeV2`](../mdk-worker/lib/worker-runtime-v2.js) hosts; the host connects it to Kernel through [DHT, local, or
same-process discovery](../../../docs/concepts/deployment-topologies.md) (`kernelTopic`, the trusted-keys dir, or direct
`kernel.registerWorker(runtime.getPublicKey())`).

`registerWorker()` resolves `{ registered: true, workerId }`, or `{ registered: false, error, ... }` when the Kernel
refuses the Worker: most often a `workerId` or `deviceId` already bound to another registration, a Worker that never
answered, or one whose contract fails validation. It does not throw on a refusal, so test `registered` rather than the
result itself. The Kernel's [Worker bindings](../kernel/README.md#worker-bindings) cover the two binding conflicts, and
its [error table](../kernel/README.md#errors) lists every refusal code.

```js
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const runtime = new WorkerRuntimeV2('./workers/demo-miner', {
  workerId: 'demo-miner-rack-1',   // one runtime process = one workerId
  storeDir: './data/demo-miner',
  allowedKeys: [kernel.getClientPublicKey()],
  kernelTopic: null,               // omit/null to register by key instead of a DHT topic
  devices: [{ deviceId: 'DEMO-001', config: { host: '127.0.0.1', port: 18080 } }]
})
await runtime.start()
const stop = () => runtime.stop()

await kernel.registerWorker(runtime.getPublicKey()) // same-process discovery
```

A new Worker package is built as [Build a third-party Worker](../../../docs/guides/workers/build-a-worker.md) describes.
The device-domain building blocks a Worker package may use (the `Thing` class family, the store-backed services,
`PoolService`, the alert and stats templates, `HttpClient`) ship in
[`@tetherto/mdk-worker/kit`](../mdk-worker/README.md#device-kit-tethertomdk-workerkit), not in this package.
`WorkerRuntimeV2` takes its sweep interval and retention from the contract's `telemetryPollIntervalMs` and
`telemetryRetention`, overridable per Worker through `opts.config`. The
[telemetry collector](../mdk-worker/README.md#telemetry-collector) documents those keys and their defaults.

### `startGateway(opts?)` → `Promise<WrkServerHttp>`

Start the Fastify-based HTTP server. Writes config files under `opts.root`, deep-merging any override objects
with the example defaults.

```js
const server = await startGateway({
  kernel,
  port: 3000,
  root: './data/gateway',
  apps: [{ name: 'site', appDir: './apps/site', keyFile: './run/site.key' }],
  gatewayKeyFile: './run/gateway.key'
})
```

| Option      | Status   | Type     | Default | Description |
| ----------- | -------- | -------- | ------- | --- |
| `opts.root` | Optional | `string` | `~/.mdk/gateway` | Config/data root |
| `opts.port` | Optional | `number` | `3000` | HTTP port |
| `opts.env`  | Optional | `string` | `'development'` | Environment string |
| `opts.kernel` | Optional, one of `opts.kernel`/`opts.kernelKey`/`opts.keyFile` must resolve a key | `KernelManager` | None | Kernel instance; Gateway stop is registered on cleanup. Its `getPublicKey()` also resolves the Kernel key. |
| `opts.kernelKey` | Optional, one of `opts.kernel`/`opts.kernelKey`/`opts.keyFile` must resolve a key | `string\|Buffer\|false` | None | Kernel HRPC listener public key (hex or Buffer); `false` to run without one. The Gateway passes it to no app; each [app runtime](../app-runtime/README.md) takes its own `kernelKey` |
| `opts.keyFile` | Optional, one of `opts.kernel`/`opts.kernelKey`/`opts.keyFile` must resolve a key | `string` | `DEFAULT_KEY_FILE` | Key file to resolve the Kernel key from |
| `opts.bootstrap` | Optional | `array` | None | DHT bootstrap nodes for every DHT node the Gateway starts: its net facility, Kernel client, and app runtime client |
| `opts.dhtHost` | Optional | `string` | All interfaces | Interface those DHT nodes bind |
| `opts.common` | Optional | `object` | `{}` | Overrides for `common.json`, the only home of `staticRootPath` and the Gateway's [app forwarding options](../gateway/README.md#app-forwarding); see [config management](#config-management) for how an existing file is merged |
| `opts.httpd` | Optional | `object` | `{}` | Deprecated: `{ h0: { host } }`; its `host` is written to `common.json` (use `opts.common.host`) |
| `opts.store` | Optional | `object` | `{}` | Overrides for `store.config.json` |
| `opts.additionalRoutes` | Optional | `array` | None | Extra Fastify route definitions; a raw escape hatch, prefer `apps`. With an authority, each needs a bearer token and a `spec.rbac` rule unless it sets `config.public: true`; see [Raw Fastify routes](../gateway/README.md#raw-fastify-routes) |
| `opts.apps` | Optional | `array` | None | The complete set of apps this Gateway mounts, and nothing else is registered; [Apps](#apps) covers the shape |
| `opts.gatewayKeyFile` | Optional | `string` | None | File the Gateway writes the public key it presents to app runtimes to, once it is serving |
| `opts.statusProbeTokenFile` | Optional | `string` | None | File the Gateway writes (mode `0600`) a random token to at start. A loopback `GET /` carrying it in the `x-mdk-status-probe` header is left out of the request log; `mdk run` sets it to `.mdk/gateway/status-probe.token`, so `mdk status` probes stay out of the `mdk run` terminal |
| `opts.handleSignals` | Optional | `boolean` | `false` | Standalone Gateway (no `opts.kernel`) only: install `SIGINT`/`SIGTERM` handlers that stop it and exit the process, with code `1` and the reason on stderr when the shutdown is forced |
| `opts.shutdownForceMs` | Optional | `number` | `3000` | With `handleSignals`: time in ms for stopping the Gateway before the process force-exits with code `1`. Anything other than a number from `0` to `2147483647` (Node's timer limit) throws [`ERR_SHUTDOWN_FORCE_MS_INVALID`](#errors) before the Gateway starts |
| `opts.trustedKeysDir` | Optional | `string\|false` | `opts.kernel.trustedKeysDir`, else `DEFAULT_TRUSTED_KEYS_DIR` | Where the Gateway publishes its client key (`status.rpcClientKey`) as `gateway.pub`; `false` disables. With `opts.kernel` the key is also admitted in-process |
| `opts.trustedKeyName` | Optional | `string` | `'gateway'` | File name for that key (set it when several Gateways share a dir) |
| `opts.authority` | Optional | `object` | From `opts.kernel` or `opts.gatewayCredential` | What checks every app route against `spec.rbac` and serves `/auth/*` (`@tetherto/mdk-app-runtime/lib/authority`). Default: the in-process `opts.kernel`'s issuer and policy |
| `opts.gatewayCredential` | Optional | `{ name, privateKey }` | None | The Gateway's service account for a Kernel in another process (`opts.kernelKey`); it reads the policy, so it needs `policy: read`. `privateKey` may be a function returning the key, called at every sign-in: `mdk run gateway` passes one that re-reads the credential file, so a running Gateway follows `mdk sa rotate`; a file it cannot use keeps the last key, with a warning |

### Apps

Each `opts.apps` entry is `{ name, appDir, keyFile, mount? }`. The Gateway reads only the app's route table (`mdk-plugin.json` in
`appDir` or `appDir/plugin`) and forwards every request over HRPC to the app's runtime
([`@tetherto/mdk-app-runtime`](../app-runtime/README.md)), whose public key it re-reads from `keyFile` on every request; until the
file holds a key the app's routes answer `503`. `name` matches `^[a-z][a-z0-9-]*$` and is unique; `mount` defaults to `/apps/<name>`,
and `/` mounts the app at the root. Entries are validated before any boot side effect, and an invalid entry throws one of the
[`ERR_GATEWAY_APP*` errors](#errors).

Every runtime sees the same Gateway key, stable across restarts (seeded from `<root>/identity/seedRuntimeClient`); point each
runtime's `allowedKeyFiles` at `opts.gatewayKeyFile`.

### Declaring apps

`opts.apps` is the whole list; MDK bundles no apps.

```js
const { startGateway } = require('@tetherto/mdk-core')

await startGateway({
  kernel,
  port: 3847,
  gatewayKeyFile: './run/gateway.key',
  apps: [
    { name: 'demo', appDir: path.join(__dirname, 'apps', 'demo'), keyFile: './run/demo.key' },
    { name: 'site', appDir: path.join(__dirname, 'apps', 'site'), keyFile: './run/site.key', mount: '/' }
  ]
})
```


The Kernel HRPC key is resolved **before any boot side effects**, in this order:

1. `opts.kernelKey`: hex or Buffer; `false` means run without a Kernel connection.
2. `opts.kernel.getPublicKey()`: in-process Kernel handle.
3. Key file: `opts.keyFile` or `DEFAULT_KEY_FILE`. It is read only when it is a regular file (not a symlink) owned by this
   user, not group/world-writable, and holding a 64-hex key; otherwise `ERR_KERNEL_KEY_FILE_INVALID`. The Kernel writes
   it atomically (`0644`, a public key), replacing rather than following a symlink at its path.
4. Otherwise throws: `ERR_KERNEL_KEY_FILE_NOT_FOUND`.

The Gateway worker opens no Kernel connection: each app runtime builds its own [`@tetherto/mdk-client`](../client/README.md), and
a failed connect fails that app's calls with
[`ERR_MDK_CLIENT_UNAVAILABLE`](../client/README.md#createmdkclientconfig-opts--auto-connecting-client) so as not to crash it.

### `startKernel(opts?)` → `Promise<KernelManager>`

Lower-level Kernel start. Prefer `getKernel()` for new code. Does not register SIGINT or read the topic file, and writes the key file only when
`opts.keyFile` is explicitly passed.
For caller-managed construction and lifecycle, use
[`createKernel()` from `@tetherto/mdk-kernel`](../kernel/README.md#createkernelopts--kernelmanager).

### `startDhtBootstrap(opts?)` → `Promise<{ bootstrap, host, port, close }>`

Run a private HyperDHT bootstrap: a bootstrap node at `host:port` plus persistent DHT nodes that join through it, following HyperDHT's
isolated-network pattern. Hand the returned `bootstrap` list to every component, with `dhtHost` set to the interface they bind. The
[local and air-gapped profile](../../../docs/guides/deployment/private-dht.md) walks through a whole stack.

| Option      | Status   | Type     | Default       | Description                                   |
| ----------- | -------- | -------- | ------------- | --------------------------------------------- |
| `opts.host` | Optional | `string` | `'127.0.0.1'` | IPv4 address the bootstrap is reached at and advertised as |
| `opts.port` | Optional | `number` | `31737` | UDP port of the bootstrap node; not `49737`, HyperDHT's own default, which other HyperDHT apps such as QVAC take first |
| `opts.bindHost` | Optional | `string` | `opts.host` | Interface to bind when it differs from `host` |
| `opts.nodes` | Optional | `number` | `2` | Persistent DHT nodes to run alongside it; announce and lookup need at least one |

```js
const net = await startDhtBootstrap({ host: '127.0.0.1' })
const kernel = await getKernel({ hrpc: { bootstrap: net.bootstrap, dhtHost: '127.0.0.1' } })
```

`dhtFromEnv(env?)` reads `MDK_DHT_BOOTSTRAP` (comma-separated `host:port`) and `MDK_DHT_HOST` into `{ bootstrap, dhtHost }`.
`parseBootstrap(value)` normalizes a list or a comma-separated string. Both refuse public `*.hyperdht.org` nodes.

### `dhtFromProject(projectDir)` → `{ bootstrap?, dhtHost? }`

The DHT settings of a *stack*, for a component you host in a process that never reads `mdk.yaml` — for example, a Worker you start
yourself alongside `mdk run`. The process that runs the Kernel (`mdk run` or `mdk run kernel`)
publishes what it resolved from `spec.network.dht` to `<projectDir>/.mdk/network.json`; this reads it back, so the host and
the stack cannot drift.

```js
const { dhtFromProject } = require('@tetherto/mdk-core')

// `{}` on the public DHT and before the stack's first run, so spreading it is always safe.
const runtime = new WorkerRuntimeV2(pkgDir, { workerId, storeDir, devices, allowedKeys, ...dhtFromProject(projectDir) })
```

Start the Kernel first: the file is written when the Kernel starts, and a host that reads it earlier joins the public DHT. A
file that cannot be read or parsed throws `ERR_MDK_NETWORK_FILE_UNREADABLE` or `ERR_MDK_NETWORK_FILE_INVALID`, and a
bootstrap entry or `dhtHost` that `parseBootstrap` or `parseDhtHost` refuses throws that function's error, rather than falling
back to the public network. `dhtFromProject(projectDir, { stack })` reads a stack started with `mdk run --file <stack>.yaml`
instead, from `.mdk/stacks/<stack>/network.json`. `projectStateDir(projectDir, stack)` from `@tetherto/mdk-core/lib/dht-bootstrap`
returns that state dir, `.mdk` or `.mdk/stacks/<stack>`, and throws `ERR_MDK_STACK_NAME_INVALID` for a `stack` that is not a plain file name
(empty, `.`, `..`, or a path). `createMdkClient` names the same settings `kernelBootstrap` and `kernelDhtHost`, so a client takes
them from [`clientConfigFromProject`](#clientconfigfromprojectprojectdir-opts--promiseconfig), not from this result.

### `clientConfigFromProject(projectDir, opts)` → `Promise<config>`

The [`createMdkClient`](../client/README.md#createmdkclientconfig-opts--auto-connecting-client) config of a script that reads
the stack in `projectDir`, started with `mdk run`, signed in as one of its service accounts. Require it from
`@tetherto/mdk-core/lib/project-client`: the package root also loads the Kernel and resolves the Gateway. It was added
in 1.0.0.

```js
const { createMdkClient } = require('@tetherto/mdk-client')
const { clientConfigFromProject } = require('@tetherto/mdk-core/lib/project-client')

async function main (projectDir) {
  const client = createMdkClient(await clientConfigFromProject(projectDir, { account: 'reader' }))
  try {
    return await client.getStatus()
  } finally {
    await client.close()
  }
}
```

| Argument           | Status   | Type     | Default    | Description |
| ------------------ | -------- | -------- | ---------- | ----------- |
| `projectDir`       | Required | `string` | None       | The directory holding the stack's `mdk.yaml` |
| `opts.account`     | One of `account` and `credential` | `string` | None | The service account to sign in as: an agent name from `mdk sa add <name>`, or `app:<app>` |
| `opts.credential`  | One of `account` and `credential` | `string` | None | The path of the account's credential file, relative to `projectDir`, in place of `account` |
| `opts.caller`      | Optional | `string` | `'script'` | Names the script's key pair: lowercase letters, digits, and dashes |
| `opts.stack`       | Optional | `string` | None       | A stack started with `mdk run --file <stack>.yaml`: its state, credentials included, is read from `.mdk/stacks/<stack>/` |
| `opts.admitWaitMs` | Optional | `number` | `TRUSTED_KEYS_RESCAN_MS` + 1000 (3000) | How long after the key file was written the call resolves; `0` for a script that retries its first request itself |

It resolves to `{ kernelKey, kernelKeyPair, kernelCredential, kernelBootstrap?, kernelDhtHost? }`: the Kernel key from
`kernel.key`, a key pair whose seed is kept at `scripts/<caller>/identity/seed` (created on first use, like
`callerKeyPair`), the account's credential file loaded as `{ name, privateKey }`, and the DHT settings
[`dhtFromProject`](#dhtfromprojectprojectdir---bootstrap-dhthost-) reads, renamed for the client. Every path is under the
stack's state directory, `.mdk` or `.mdk/stacks/<stack>`.

It publishes the key pair's public key as `trusted-keys/script-<caller>.pub`, the directory the Kernel admits callers from.
A request sent before the Kernel admits a key fails with `CHANNEL_CLOSED`, so the call resolves no sooner than
`admitWaitMs` after that file was written: a new key, or one another process published a moment ago, waits out the rest
of the window, and a later run does not wait. It cannot tell whether the stack is running, so a new key waits the full
window either way. Every check of the arguments, Kernel key, and credential runs before anything is written.

The [script walkthrough](../client/README.md#read-your-stack-from-a-script) creates the account, binds its role, and runs a
script end to end.

### `waitForDiscovery(kernel, timeout?)` → `Promise<WorkerEntry[]>`

Poll the registry until at least one Worker reaches `READY` state with devices populated, or `timeout` ms elapses
(default: 30 000 ms). Returns the full list of registered Workers.

```js
await waitForDiscovery(kernel, 15000)
const workers = kernel.registry.listWorkers()
```

### `onShutdown(cleanupFn, opts?)` → handler

Register a one-shot cleanup handler on `SIGINT` / `SIGTERM`. Returns the handler so tests can invoke it directly.

Every `onShutdown` in the process shares one shutdown. The first signal runs each registered cleanup once, last-registered
first, then exits with code `0`. Removing the returned handler from its signals before then cancels its cleanup. A cleanup
you register after `getKernel({ handleSignals: true })` or `startGateway({ handleSignals: true })` therefore finishes before
the Kernel or Gateway stops.

The process exits with code `1` instead, and prints the reason to stderr, so a supervisor and the operator both see a failed
shutdown:

| Cleanup outcome           | Exit code | Stderr                                                    |
| ------------------------- | --------- | --------------------------------------------------------- |
| Every cleanup resolves    | `0`       | Nothing                                                   |
| A cleanup throws          | `1`       | `[mdk] shutdown: cleanup failed:` and the error's stack. The remaining cleanups still run first |
| A cleanup is still running when the force timeout fires | `1`   | `[mdk] shutdown: forced exit after <forceMs> ms`. The cleanups registered before the hung one, such as the Kernel's or Gateway's stop, never run |

A second `SIGINT` or `SIGTERM` while the cleanups run, such as Ctrl+C pressed twice, doesn't stop the shutdown: it prints
`[mdk] shutdown: SIGINT received again` to stderr and the cleanups carry on, still bounded by the force timeout.

| Option         | Status   | Type       | Default | Description                                    |
| -------------- | -------- | ---------- | ------- | ---------------------------------------------- |
| `opts.signals` | Optional | `string[]` | `['SIGINT', 'SIGTERM']` | Signals to listen for |
| `opts.forceMs` | Optional | `number` | `3000` | Force-exit timeout in ms if cleanup hangs. The shutdown force-exits with code `1` after the longest `forceMs` registered, counted from the signal. Anything other than a number from `0` to `2147483647` (Node's timer limit) throws [`ERR_SHUTDOWN_FORCE_MS_INVALID`](#errors) |

> [!NOTE]
> `getKernel()` registers its own `onShutdown` handler only with `handleSignals: true`, and `startGateway()` only with
> `handleSignals: true` and no `opts.kernel`. Without `handleSignals`, a signal runs no teardown for them: call `shutdown()`
> on the handle from your own handler. If nothing handles the signal, Node ends the process with no cleanup. A Gateway
> started with `opts.kernel` stops when that Kernel shuts down, so it follows the Kernel's `handleSignals`. Call
> `onShutdown` for teardown outside a boot handle: closing a database, for example.

### `shutdown(handle)` → `Promise<void>`

Gracefully stop any MDK boot handle: Kernel, Gateway, or Worker. Drains the handle's `_cleanup` array last-registered first,
then calls `.stop()` on the handle itself. A cleanup step that throws is skipped and the rest still run. Idempotent: calling
`shutdown` twice on the same handle is safe.

```js
await shutdown(kernel) // stops Gateway and Workers (chained), then stops Kernel
```

Prefer `shutdown(kernel)` over calling `shutdown` on each handle separately: passing the Kernel handle tears everything down in the
reverse of the order services registered with it, so a Gateway started after a Worker stops first. `getKernel({ handleSignals: true })`
drains in the same order on `SIGINT` or `SIGTERM`.

### Constants

```js
const { DEFAULT_TOPIC_FILE, DEFAULT_KEY_FILE, DEFAULT_TRUSTED_KEYS_DIR } = require('@tetherto/mdk-core')
// DEFAULT_TOPIC_FILE        — ~/.mdk/.dht-topic
// DEFAULT_KEY_FILE          — ~/.mdk/.kernel-key (Kernel HRPC public key, hex)
// DEFAULT_TRUSTED_KEYS_DIR  — ~/.mdk/.trusted-keys (kernel.pub, gateway.pub, ...)
```

These are the defaults of a Kernel started without a `keyFile` or `trustedKeysDir`. A stack started with `mdk run` uses its
project's `.mdk/kernel.key` and `.mdk/trusted-keys/` instead, so a client of that stack never reads `DEFAULT_KEY_FILE`, which
can hold the key of another Kernel.

## Generated stacks

`startServices(config)` writes `ecosystem.config.js` and `mdk/` into the current directory. `config.runtime` must be
`'pm2'`, the only runtime it generates; any other value, or none, throws `Unsupported runtime`. To run services in
containers, run `mdk/worker.js` under your own supervisor.
`config.repoRoot` (required, `ERR_MDK_REPO_ROOT_REQUIRED`) names the folder each Worker creates its `tmp` config tree in:
any writable folder, since a Worker loads from where `@tetherto/mdk-core` is installed. It is never searched for, and it
reaches each process as `MDK_REPO_ROOT`. The Workers it starts join the DHT topic,
so the Kernel you start with `getKernel()` must admit them: pass their RPC keys in `discovery.workerKeys` (or call
`kernel.allowWorkerKey()`), or set `discovery.allowAnyWorker: true` for local development. Each
file carries a `@generated by @tetherto/mdk-core` marker; a file without it is never overwritten
(`ERR_MDK_GENERATED_FILE_CONFLICT`) unless `config.overwrite: true`.

Each entry in `config.services` is a Gateway or a Worker:

| Key    | Applies to    | Required | Effect                                                        |
| ------ | ------------- | -------- | ------------------------------------------------------------- |
| `kind` | Every service | Yes      | `'gateway'`, or `'worker'` |
| `name` | Every service | Yes      | Service name; the PM2 app is `mdk-<name>`. A Worker name uses only letters, digits, `.`, `_` and `-` |
| `port` | Gateway | Yes | Gateway HTTP port |
| `worker` | Worker | Yes | The Worker package to boot, such as `@tetherto/mdk-worker-avalon` (the `WORKER` variable) |
| `type` | Worker | Yes, except a `minerpool` Worker | The device model, from the contract's `metadata.modelsSupported` or `boot.models` (the `TYPE` variable) |
| `rack` | Worker | Yes | Rack name, the last part of the Worker id (the `RACK` variable) |
| `devices` | Worker | Yes | Non-empty array of `{ id, opts, info? }`, the `mdk.yaml` `devices` shape |
| `env` | Worker | No | Object of Worker env, such as `{ F2POOL_API_SECRET: '...' }` |
| `writeActions` | Worker | No | The commands an approval-gated write may stage, each with the approve votes it needs, such as `{ reboot: 2 }`: the `mdk.yaml` [`config.writeActions`](../mdk-worker/README.md#write-actions) shape |

Every Worker package runs on `WorkerRuntimeV2` and boots with a fixed device list, so every Worker entry needs `devices`. `startServices`
writes them to `mdk-workers/<name>.devices.json`, and `env` to `mdk-workers/<name>.env.json`, both mode `0600`, and points the process
at them with `MDK_WORKER_DEVICES_FILE` and `MDK_WORKER_ENV_FILE`. Device credentials and secrets stay out of `ecosystem.config.js`.
`writeActions` holds no secret, so it goes to the process as `MDK_WORKER_WRITE_ACTIONS`, and the runtime checks it at boot.
The example reads the miner's password from `AVALON_PASSWORD`: export it, or start the script with `node --env-file=.env`.

```js
await startServices({
  runtime: 'pm2',
  repoRoot,
  services: [
    { kind: 'gateway', name: 'gw', port: 3000 },
    {
      kind: 'worker',
      name: 'avalon-r1',
      worker: '@tetherto/mdk-worker-avalon',
      type: 'A1346',
      rack: 'r1',
      devices: [{ id: 'av-1', opts: { address: '10.0.0.21', port: 4028, password: process.env.AVALON_PASSWORD } }]
    }
  ]
})
```

`config.dht` switches the stack to a private HyperDHT:

| `config.dht` key | Default | Effect                                                 |
| ---------------- | ------- | ------------------------------------------------------ |
| `bootstrap`      | None    | An existing private bootstrap list; when set, no bootstrap service is generated |
| `host`           | `'127.0.0.1'` with a generated bootstrap; every interface with `bootstrap` | Interface every process binds, and where the generated bootstrap is reached; a loopback `host` with a non-loopback `bootstrap` is refused |
| `port`           | `31737` | UDP port of the generated bootstrap |

A generated `SERVICE=worker` process boots one Worker package on `WorkerRuntimeV2`. `WORKER` is the package name (for
example `@tetherto/mdk-worker-avalon`, or a vendor package such as `whatsminer-mdk-worker`), resolved by name, and the
package's `mdk-contract.json` decides how it boots:

| Contract                               | `TYPE`                      | Worker id                  |
| -------------------------------------- | --------------------------- | -------------------------- |
| `metadata.deviceFamily` is `minerpool` | Not used; one pool per rack | `<prefix>-<rack>` |
| Any other device family | Required: a key of `boot.models`, or one of `metadata.modelsSupported` (case-insensitive, `_` and `-` alike); the model id is the `boot.models` value, else that entry lowercased | `<prefix>-<model>-<rack>` |

`<prefix>` is the contract's `boot.workerIdPrefix`, else the package name without its scope and its `mdk-worker-` prefix or
`-mdk-worker` suffix. The device list comes from `MDK_WORKER_DEVICES` (or `MDK_WORKER_DEVICES_FILE`).

`initialize({ root })` creates the `<root>/tmp` config tree and seeds it from the example configs shipped in the installed
`@tetherto/mdk-kernel` and `@tetherto/mdk-gateway` packages, leaving existing files untouched. `root` is required
(`ERR_MDK_INIT_ROOT_REQUIRED`); `opts.sources` is accepted as its default. MDK packages (the Gateway, Worker packages, this
package) are always resolved by package name.

## Single-process full stack

The typical pattern for running everything in one process during development. It hosts the Worker that
`mdk create worker demo-miner` scaffolds as two racks, each against its own device simulator. The `require` of the
simulator resolves relative to the script file, while `WorkerRuntimeV2('./workers/demo-miner')` resolves from
`process.cwd()`, so save the script at the project root and run it from there:

```js
const { getKernel, startGateway, waitForDiscovery } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')
const { createServer } = require('./workers/demo-miner/mock/server')

async function main () {
  const kernel = await getKernel()
  const allowedKeys = [kernel.getClientPublicKey()]

  for (const rack of [1, 2]) {
    // Ports start at 18081 to stay clear of `npm run mock`, which takes 18080.
    // `serial` is for the simulator only; the Worker reads `host` and `port`.
    const device = { host: '127.0.0.1', port: 18080 + rack, serial: `DEMO-00${rack}` }
    createServer(device)

    const runtime = new WorkerRuntimeV2('./workers/demo-miner', {
      workerId: `demo-miner-rack-${rack}`,
      storeDir: `./data/demo-miner-${rack}`,
      allowedKeys,
      devices: [{ deviceId: `DEMO-00${rack}`, config: device }]
    })
    await runtime.start()
    await kernel.registerWorker(runtime.getPublicKey())
  }

  await waitForDiscovery(kernel)

  await startGateway({ kernel, port: 3000 })
  console.log('MDK running at http://localhost:3000')
}

main()
```

## Trust and admission

The Kernel HRPC listener and every Worker RPC server are **fail-closed**: they reject public keys they were not told
about, and an empty allowlist admits nobody. The Kernel's rules and refusal codes are in
[caller admission and authorization](../kernel/README.md#caller-admission-and-authorization). A Worker's `allowAll: true`
(`MDK_WORKER_ALLOW_ALL`) still admits everyone; it is for throwaway local experiments only, logs a warning, and `mdk run`
never sets it.

Who dials whom, and with which key:

| Caller       | Dials   | With key                                   | Admitted by                 |
| ------------ | ------- | ------------------------------------------ | --------------------------- |
| Kernel       | Workers | `kernel.getClientPublicKey()` (the Kernel's DHT keypair, stable across restarts) | Worker `allowedKeys` |
| Gateway      | Kernel  | `status.rpcClientKey` (Gateway DHT keypair, persisted) | Kernel allowlist |
| App runtimes | Kernel  | each runtime's own keypair, derived from a seed in its store and written to its `kernelKeyFile` | same |
| MCP / CLI clients | Kernel | a persistent `callerKeyPair(dir)` passed as `kernelKeyPair` | same |

Workers admit the Kernel's key and no other, so every command reaches a device through the Kernel's checks and its
[write-command log](../kernel/README.md#write-command-log). `@tetherto/mdk-client` has no Worker-direct path; every
other caller reaches devices through the Kernel.

The SDK wires the local cases:

- **Same process.** `startGateway({ kernel })` calls `kernel.allowKey(gatewayKey)`. Workers allow
  `kernel.getClientPublicKey()` and nothing else (`trustKernel(runtime, kernel)`): every device call goes through the
  Kernel's `spec.rbac` check, so no caller it admits is let past it to a Worker. A script's own client is admitted with
  `kernel.allowKey()` and signs in as a service account from `getKernel({ rbac, serviceAccounts })`, passed to it as
  `kernelCredential`; the
  [host-script credential step](../../../docs/guides/workers/test-a-worker.md#give-the-host-script-an-identity) runs
  that end to end.
- **Same machine, separate processes.** Every component meets in a trusted-keys dir (`getKernel` default
  `<root>/.trusted-keys`, `DEFAULT_TRUSTED_KEYS_DIR` = `~/.mdk/.trusted-keys`). The Kernel publishes `kernel.pub` and
  admits every other `<name>.pub` to connect (its token decides what it may do); a standalone `startGateway` publishes
  `gateway.pub`; `mdk run` uses `.mdk/trusted-keys/` and adds `mcp.pub` for the MCP server and `app-<name>.pub` for each
  app runtime, and any CLI command that calls the Kernel publishes `cli.pub`; a Worker process allows only the Kernel's `kernel.pub`
  from there (`trustKeysFromDir(runtime, dir)`, after `waitForKernelKey(dir)`). The dir is created `0700`; key files
  that are group/world-writable or owned by another user are ignored. Anyone who can write the dir is trusted, so keep it
  private, or pass `trustedKeysDir: false` and configure keys explicitly.
- **Across machines.** Nothing is shared automatically: put the Gateway/MCP keys in the Kernel's `hrpc.allowlist`, and
  the Kernel client key in each Worker's `allowedKeys`. A Worker that cannot learn a key fails to
  start with `ERR_WORKER_ALLOWED_KEYS_REQUIRED` rather than admitting everyone.

Helpers in `@tetherto/mdk-core/lib/local-discovery`: `trustedKeysDir(root)`, `publishTrustedKey(dir, name, key)`,
`readTrustedKeys(dir)`, `watchTrustedKeys(dir, onKey)`, `admitTrustedKeys(kernel, dir)`, `trustKeysFromDir(runtime, dir)`,
`waitForKernelKey(dir, { timeoutMs })`, `trustKernel(runtime, kernel)`, `callerKeyPair(dir)`. `trustedKeyFileProblem(file)` says
why `readTrustedKeys` skips a key file, or returns `null` when it reads it. `watchTrustedKeys` rescans every
`rescanMs`, `TRUSTED_KEYS_RESCAN_MS` (2000 ms) by default: the longest a published key waits when `fs.watch`
misses it. A script beside `mdk run` takes
its key pair, published to `.mdk/trusted-keys/`, from [`clientConfigFromProject`](#clientconfigfromprojectprojectdir-opts--promiseconfig).

`publishWorkerKey(dir, workerId, key)` / `discoverWorkerKeys(kernel, dir)` (local discovery) apply the same rules as the
trusted-keys dir: `workerId` must match `[A-Za-z0-9._-]+`, the dir is `0700` (an existing one that is a symlink, owned by
another user, or group/world-writable is refused with `ERR_KEYS_DIR_UNSAFE`), files are written `0600` atomically, and only
regular, owned, non-group/world-writable `<name>.key` files holding a 64-hex key are dialled.

The trusted-keys dir follows the same rule: `publishTrustedKey` and `watchTrustedKeys` refuse one that is a symlink, owned by
another user, or group/world-writable (`ERR_KEYS_DIR_UNSAFE`), since anyone who can write it is admitted.

`utils/service-bootstrap.js` (`SERVICE=worker`, which also needs `MDK_REPO_ROOT`) admits the keys in `DEFAULT_TRUSTED_KEYS_DIR` plus
`MDK_WORKER_ALLOWED_KEYS` (comma-separated hex); `MDK_WORKER_ALLOW_ALL=1` opts out for development.
Every service passes `MDK_DHT_BOOTSTRAP` and `MDK_DHT_HOST` to the DHT nodes it starts (the Worker's `WorkerRuntimeV2`, the Gateway's
`--kernelBootstrap` and `--kernelDhtHost` flags). `SERVICE=dht-bootstrap` runs `startDhtBootstrap()` from `MDK_DHT_HOST`,
`MDK_DHT_PORT` and `MDK_DHT_NODES` until `SIGINT` or `SIGTERM`.

## Config management

`startGateway()` copies example config files into its `opts.root/config/` on first run.
A later start with no override objects leaves the files alone, so your edits survive restarts. Pass override objects to
`startGateway()` to set specific values without editing files: they are deep-merged over the file on disk (or over the
`.example` template on first run) and written back, so an override outlives the boot option that set it until you edit the file.
A file on disk that is not valid JSON is replaced by the overrides alone, with no error, so fix a broken file before passing them.

Config file precedence:
1. Deep-merged overrides from `opts.*`, written into the file.
2. Existing file on disk.
3. `.example` template from the package.

## Errors

| Code                        | Fires when                         | Fix                            |
| --------------------------- | ---------------------------------- | ------------------------------ |
| `ERR_CALLER_SEED_MALFORMED` | The `seed` file in a `callerKeyPair(dir)` directory is not 32 bytes | Restore the seed, or delete it and trust the new key it generates |
| `ERR_GATEWAY_APPS_INVALID` | `startGateway()` is called with an `apps` option that is not an array | Pass `apps` as an array of `{ name, appDir, keyFile, mount? }` entries |
| `ERR_GATEWAY_APP_DIR_REQUIRED` | An `apps` entry has no `appDir`, or it is not a non-empty string | Set `appDir` to the app's directory |
| `ERR_GATEWAY_APP_DUPLICATE` | Two `apps` entries share a `name` | Give each app a unique `name` |
| `ERR_GATEWAY_APP_KEY_REQUIRED` | An `apps` entry has no `keyFile`, or it is not a non-empty string | Set `keyFile` to the file the app's runtime writes its public key to |
| `ERR_GATEWAY_APP_MOUNT_DUPLICATE` | Two `apps` entries resolve to the same mount, other than `/` | Give each app its own `mount` |
| `ERR_GATEWAY_APP_MOUNT_INVALID` | An `apps` entry's `mount` is not a string starting with `/`, or a segment of it is not a literal path segment (a `:` parameter, a `*` wildcard, `.`, or `..`) | Use a literal path such as `/apps/site`, or omit `mount` |
| `ERR_GATEWAY_APP_NAME_INVALID` | An `apps` entry's `name` is not a string matching `^[a-z][a-z0-9-]*$` | Use a lowercase name that starts with a letter, such as `site-app` |
| `ERR_GATEWAY_EXTRA_PLUGIN_DIRS_UNSUPPORTED` | `startGateway()` is called with `extraPluginDirs` | Run each app with `@tetherto/mdk-app-runtime` and pass it in `apps` |
| `ERR_KERNEL_CLIENT_KEY_NOT_FOUND` | `waitForKernelKey` finds no `kernel.pub` in the trusted-keys dir in time | Start the Kernel first, or pass the Worker's `allowedKeys` explicitly |
| `ERR_KERNEL_CLIENT_KEY_UNAVAILABLE` | `trustKernel` is called with a Kernel that has no HRPC client key | Start the Kernel (with HRPC enabled) before its Workers |
| `ERR_KERNEL_KEY_FILE_INVALID` | The key file exists but is a symlink, owned by another user, group/world-writable, or not a 64-hex key; or `clientConfigFromProject` reads a `kernel.key` that does not hold a 32-byte hex key | Delete it and start the stack again with `mdk run`, which rewrites it |
| `ERR_KERNEL_KEY_FILE_NOT_FOUND` | `startGateway` cannot resolve a Kernel key from options or the key file, or `clientConfigFromProject` finds no `kernel.key` because the stack has never run. When the default stack has not run, the message names the `--file` stacks the project has | Start the Kernel first (`mdk run`, or `mdk run --file <stack>.yaml` with the `stack` option); for `startGateway`, pass `opts.kernelKey` or `opts.kernel`, or set `kernelKey: false` to run without a Kernel |
| `ERR_MDK_WORKER_ALLOWED_KEYS_REQUIRED` | `service-bootstrap` boots a Worker with no trusted key | Start the Kernel first, set `MDK_WORKER_ALLOWED_KEYS`, or `MDK_WORKER_ALLOW_ALL=1` for development |
| `ERR_MDK_ACCOUNT_INVALID` | `clientConfigFromProject`'s `account` is not a string, or is neither an agent name (lowercase letters, digits, and dashes) nor `app:<app>` | Pass the name `mdk sa list` shows |
| `ERR_MDK_ADMIT_WAIT_INVALID` | `clientConfigFromProject`'s `admitWaitMs` is not a finite number of 0 or more | Pass milliseconds, or omit it for the default |
| `ERR_MDK_CALLER_KEY_NOT_PUBLISHED` | `clientConfigFromProject` wrote the caller's key file, but the Kernel would ignore it: it is not a regular file, is group/world-writable, or is owned by another user. The message names the reason | Fix the trusted-keys directory's ownership and permissions (`0700`, owned by the user running the stack) |
| `ERR_MDK_CALLER_NAME_INVALID` | `clientConfigFromProject`'s `caller` is not lowercase letters, digits, and dashes | Rename it, for example `nightly-report` |
| `ERR_MDK_CREDENTIAL_INVALID` | `clientConfigFromProject` reads a credential file that is not JSON, has no `name` and `privateKeyPem`, or whose `name` is not `opts.account` | Rotate it with `mdk sa rotate <name>`, or pass the account the file belongs to |
| `ERR_MDK_CREDENTIAL_NOT_FOUND` | `clientConfigFromProject` finds no credential file for `account` under `.mdk/credentials/`, or none at `credential` | Create it with `mdk sa add <name>`; an app's is created by `mdk add app` |
| `ERR_MDK_CREDENTIAL_REQUIRED` | `clientConfigFromProject` is called without an options object, with neither `opts.account` nor `opts.credential`, with both, or with a `credential` that is not a non-empty string | Pass one of them |
| `ERR_MDK_DHT_BOOTSTRAP_INVALID` | A bootstrap entry is not `host:port` with a port from 1 to 65535 | List entries as `host:port`, for example `127.0.0.1:31737` |
| `ERR_MDK_DHT_BOOTSTRAP_PUBLIC` | A private bootstrap list names a public `*.hyperdht.org` node or its address | List only your own bootstrap nodes |
| `ERR_MDK_DHT_CONFIG_INVALID` | `config.dht` is not an object | Pass an object |
| `ERR_MDK_DHT_HOST_INVALID` | `dhtHost`, `MDK_DHT_HOST` or `config.dht.host` is not an IP address, or a bootstrap host is not IPv4 | Use an IP literal such as `127.0.0.1` or the machine's LAN address |
| `ERR_MDK_DHT_HOST_UNREACHABLE` | `config.dht.host` is loopback and the bootstrap list names a non-loopback address | Set the host to this machine's LAN address, or leave it unset to bind every interface |
| `ERR_MDK_DHT_NODES_INVALID` | `startDhtBootstrap` is asked for fewer than one persistent node | Pass `nodes` of 1 or more |
| `ERR_MDK_DHT_PORT_INVALID` | The bootstrap port is not an integer from 1 to 65535 | Pass a valid UDP port |
| `ERR_MDK_GENERATED_FILE_CONFLICT` | `startServices` would overwrite a file in the site dir it did not generate | Move the file away or pass `overwrite: true` |
| `ERR_MDK_INIT_ROOT_REQUIRED` | `initialize()` is called without `opts.root` (or `opts.sources`) | Pass `opts.root`, the directory the `tmp` config tree is created in |
| `ERR_MDK_NETWORK_FILE_INVALID` | `dhtFromProject` (or `clientConfigFromProject`, which calls it) reads a `<projectDir>/.mdk/network.json` that is not valid JSON, or is not a JSON object | Delete it and start the Kernel again; `mdk run` rewrites it |
| `ERR_MDK_NETWORK_FILE_UNREADABLE` | `dhtFromProject` (or `clientConfigFromProject`) cannot read that file (permissions, or it is a directory) | Fix its ownership, or delete it and start the Kernel again |
| `ERR_MDK_PROJECT_DIR_NOT_FOUND` | `clientConfigFromProject`'s `projectDir` does not exist or is not a directory | Pass the directory that holds the stack's `mdk.yaml` |
| `ERR_MDK_PROJECT_DIR_REQUIRED` | `dhtFromProject` or `clientConfigFromProject` is called without a non-empty project directory path | Pass the directory that holds the stack's `mdk.yaml` |
| `ERR_MDK_REPO_ROOT_REQUIRED` | `startServices` has no `config.repoRoot`, or the service bootstrap runs a Worker without `MDK_REPO_ROOT` | Pass `repoRoot` / set `MDK_REPO_ROOT` to a writable folder for the Workers' config tree |
| `ERR_KEYS_DIR_UNSAFE` | A Worker-keys dir is not a real directory, is owned by another user, or is group/world-writable | Use a private (`0700`) directory owned by the service user |
| `ERR_MDK_SERVICE_ENV` | The `SERVICE` env var is unset | Set `SERVICE` to `gateway`, `worker` or `dht-bootstrap` |
| `ERR_MDK_SERVICE_NAME_INVALID` | A service `name` (gateway or Worker) is not letters, digits, `.`, `_` and `-`, or two services share one | Rename the service; the name becomes a PM2 app and its `mdk-workers/` file name |
| `ERR_MDK_SERVICE_NAME_RESERVED` | A service is named `dht-bootstrap` while `config.dht` generates that service | Rename the service |
| `ERR_MDK_SERVICE_PORT_INVALID` | A gateway service's `port` is not an integer from 1 to 65535 | Pass the port as a number |
| `ERR_MDK_SERVICE_RACK_INVALID` | A Worker service's `rack` is not letters, digits, `.`, `_` and `-` | Rename the rack; it becomes a path segment under `data/` |
| `ERR_MDK_SERVICE_UNKNOWN` | `SERVICE` is set to something other than `gateway`, `worker` or `dht-bootstrap` | Set `SERVICE` to `gateway`, `worker` or `dht-bootstrap` |
| `ERR_MDK_SERVICES_INVALID` | `config.services` is not an array of objects | Pass an array of gateway and Worker services |
| `ERR_MDK_SERVICES_OPTION_UNSUPPORTED` | `config` sets `image`, `host`, `dht.subnet`, `dht.internal` or a service `host`, none of which `startServices` reads | Remove them; to run services in containers, run `mdk/worker.js` under your own supervisor |
| `ERR_MDK_STACK_NAME_INVALID` | The `stack` option of `clientConfigFromProject` or `dhtFromProject` is empty, `.`, `..`, or holds a path separator | Pass the `--file` spec's file name without `.yaml`, for example `lab` for `lab.yaml` |
| `ERR_MDK_TOPIC_FILE_INVALID` | The DHT topic file (`DEFAULT_TOPIC_FILE`) does not hold a 64-hex topic | Delete it; the next Kernel or Worker writes a new one |
| `ERR_MDK_WORKER_ENV` | A Worker is started without both `WORKER` and `RACK`, with a `RACK` other than letters, digits, `.`, `_` and `-`, or a non-pool Worker without `TYPE` | Set `WORKER` and a plain `RACK`, and set `TYPE` for non-pool Workers |
| `ERR_MDK_WORKER_METADATA_SCHEMA_INVALID` | `MDK_WORKER_METADATA_SCHEMA` is not a JSON object | Set it to the `config.metadata` shape, for example `{"container":{"type":"string"}}` |
| `ERR_MDK_WORKER_CONTRACT_MISSING` | The `WORKER` package has no `mdk-contract.json` | Point `WORKER` at a Worker package |
| `ERR_MDK_WORKER_UNKNOWN` | `WORKER` is not a package name or does not resolve, or the package supports no model matching `TYPE` | Install the package and set `WORKER` to its name; set `TYPE` to a `boot.models` key or a `metadata.modelsSupported` entry |
| `ERR_MDK_WORKER_DEVICES_INVALID` | A device list (`services[].devices`, `MDK_WORKER_DEVICES` or the devices file) is not valid JSON, is empty, or has a device with no `id` | Pass a non-empty array of `{ id, opts }` |
| `ERR_MDK_WORKER_DEVICES_REQUIRED` | `startServices` gets a WorkerRuntimeV2 Worker with no `services[].devices`, or `worker.js` boots one with neither `MDK_WORKER_DEVICES` nor `MDK_WORKER_DEVICES_FILE` | Add `devices` to the service entry, or set one of the variables |
| `ERR_MDK_WORKER_ENV_INVALID` | `services[].env`, `MDK_WORKER_ENV` or the env file is not a JSON object | Pass an object |
| `ERR_MDK_WORKER_WRITE_ACTIONS_INVALID` | `services[].writeActions` or `MDK_WORKER_WRITE_ACTIONS` is not a JSON object | Pass a map of command name to votes, such as `{ reboot: 2 }` |
| `ERR_SHUTDOWN_FORCE_MS_INVALID` | `onShutdown`'s `forceMs`, or the `shutdownForceMs` of `getKernel` or `startGateway`, is not a number from `0` to `2147483647` | Pass the timeout in ms as a number in that range |
| `ERR_TRUSTED_KEY_INVALID` | `publishTrustedKey()` or `publishWorkerKey()` is given a key that is not 32-byte hex | Pass the caller's public key |
| `ERR_TRUSTED_KEY_NAME_INVALID` | `publishTrustedKey()` or `publishWorkerKey()` is given a name with characters outside `A-Z a-z 0-9 . _ -` | Rename the key or the Worker |

## Directory layout

```text
mdk/
├── index.js              # `initialize`, `getKernel`, `startKernel`, `startGateway`, `waitForDiscovery`, `shutdown`; re-exports `startServices` and the DHT helpers
├── services.js           # `startServices` — facility bootstrap helpers
├── worker.js             # Process entry for PM2, your own supervisor and `node mdk/worker.js`; runs service-bootstrap
├── lib/
│   ├── dht-bootstrap.js    # `startDhtBootstrap`, `dhtFromEnv`, `dhtFromProject`: private HyperDHT network
│   ├── local-discovery.js  # `discovery: { mode: 'local' }` helpers and the trusted-keys (admission) helpers
│   └── project-client.js   # `clientConfigFromProject`: a script's client config for an `mdk run` stack
├── utils/
│   ├── constants.js        # MDK_STORE and other well-known names
│   ├── initialize.js       # `initialize()`: seeds the `<root>/tmp` config tree
│   └── service-bootstrap.js # `SERVICE=gateway|worker|dht-bootstrap` process entry; the gateway runs from a site-local root (`mdk/gateway`, or `MDK_GATEWAY_ROOT`)
└── tests/
    ├── unit/                # One suite per lib/util module
    └── integration/         # Kernel key file, module exports and `initialize`
```

## Next steps

- [Run the Gateway](../../../docs/guides/gateway/run.md): programmatic and standalone startup, auth configuration, and HRPC key setup
- [Add hardware devices](../../workers/README.md): understand how Workers register devices and expose them to Kernel
- [Add custom routes with apps](../../../docs/guides/gateway/apps.md): extend the Gateway with its own route handlers
- [See the MVP site example](../../../examples/mvp-site/README.md): MDK's example mining site, a multi-Worker, multi-device setup in a
  separate-process topology
- [Understand the full MDK layer model](../../../docs/concepts/architecture.md)

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
