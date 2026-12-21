# @tetherto/mdk-client

## Overview

MDK Protocol client for [Kernel](../kernel/README.md). Encodes MDK Protocol envelopes and sends them to Kernel over **HRPC** (the
`@hyperswarm/rpc` listener, by public key). This is the transport layer
used by the [Gateway](../gateway/README.md) (and any other process) to talk to Kernel. The client never dials a
[Worker](../../workers/README.md): every request goes to the Kernel, which authorizes it against `spec.rbac` and records every
command attempt in its [write-command log](../kernel/README.md#write-command-log).

> [!TIP]
> `@tetherto/mdk-client` is the protocol connector every Kernel caller uses — the [Gateway](../gateway/README.md) wraps
> it internally. For the full layer model, read the [Gateway README](../gateway/README.md)
> and/or the [architecture overview](../../../docs/concepts/architecture.md).

## When to use which client path

Use [`createMdkClient`](#createmdkclientconfig-opts--auto-connecting-client) for an app or any other consumer
talking to Kernel: device commands, status queries, and telemetry pulls. Use
[`createRawMdkClient`](#createrawmdkclientopts--client) when you need explicit lifecycle control.

Provision devices on a running Worker (`registerThing`, `updateThing`, `forgetThings`) through the Kernel's governed
[write actions](#write-action-methods): `pushAction` with the Worker's `workerId` in `params[0]`. Only a Worker whose host
injects a [`provisioning` service](../mdk-worker/README.md#store-services) serves these. A Worker on `WorkerRuntimeV2` has a
fixed device list, so its devices are declared in `mdk.yaml`. Read a device's history
(`logs`, `historical_logs`) with [`pullTelemetry`](#pulltelemetrydeviceid-querytype--promiseobject), which the Kernel routes to
the Worker that owns the device and which answers for that device; read a Worker's own records (its thing list, a `stat-*`
series) with [`pullWorkerQuery`](#pullworkerquery-workers-type-params---promise-workers-errors-), which the Kernel checks
on every device of the Worker.

> [!CAUTION]
> Provisioning actions and history query types belong to the deprecated
> [store services surface](../mdk-worker/README.md#store-services). Only a Worker started with `services` serves them.

## Prerequisites

- Node.js [>= 24](../../../docs/reference/setup/environment.md#nodejs-support). `@tetherto/mdk-client` ships as a Node.js package; no Python, Go, or other-language client exists yet

## Install

```bash
npm install @tetherto/mdk-client
```

Deep imports are closed: the package reference lists [every importable subpath](../../../docs/reference/setup/packages.md#export-subpaths) from the `exports` map in
[`package.json`](./package.json), and anything outside it fails to resolve with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## Usage

[`createMdkClient`](#createmdkclientconfig-opts--auto-connecting-client) is auto-connecting: [`connect()`](#connectopts--promisevoid)
is optional (only needed for an up-front warmup) — methods connect lazily on first use.

```js
const { createMdkClient } = require('@tetherto/mdk-client')

// kernelKey: from kernel.getPublicKey() in-process, or the key file the Kernel
// publishes on start (`.mdk/kernel.key` in an `mdk run` project). kernelCredential:
// the service account to sign in as; a credential file from `mdk sa add` stores the
// key as privateKeyPem, so pass { name, privateKey: privateKeyPem }. A script beside
// `mdk run` builds this whole config with clientConfigFromProject (see below).
// Inside an app, use config.mdkClient from require('@tetherto/mdk-gateway/plugin')
// instead: the app runtime builds it.
const client = createMdkClient({ kernelKey, kernelCredential: { name: 'operator-agent', privateKey } })

// Aggregated, retry-wrapped status (recommended for tooling/operators)
const { workers, totalDevices } = await client.getStatus()

// Pull telemetry for a device
const telemetry = await client.pullTelemetry('wm-001', 'metrics')

// Send a command
const result = await client.sendCommand('wm-001', 'reboot', {})

await client.close()
```

Want [`connect()`](#connectopts--promisevoid) mandatory before the first request instead of lazy, or need to inject a
raw test transport by hand? Use [`createRawMdkClient`](#createrawmdkclientopts--client), which
[`createMdkClient`](#createmdkclientconfig-opts--auto-connecting-client) wraps.

## API

### `createMdkClient(config, opts?)` → auto-connecting client

The client most consumers want: instantiate once from an ambient config and call action methods directly —
`mdkClient.listWorkers()` — like any connection-pooling DB client. The first method call connects (memoized); a
failed connect resets the memo so the next request retries. `connect()` is optional (explicit warm-up); `close()`
tears the connection down and lets a later call reconnect. There is no background reconnect loop and no backoff timer:
recovery is always driven by the next caller-initiated request.

| Argument               | Status                              | Type               | Default | Description |
|------------------------|-------------------------------------|--------------------|---------|-------------|
| `config.kernelKey` | Required unless `opts.transport` is set | `string \| Buffer` | None | The Kernel listener's public key |
| `config.kernelKeyPair` | Optional | `{ publicKey, secretKey } \| () => keyPair` | None | DHT keypair the client dials with, so the [Kernel allowlist](../kernel/README.md#transports) can name it; without it the caller key is random per process |
| `config.kernelBootstrap` | Optional | `array` | None | HyperDHT bootstrap list for the client's DHT node (a [private DHT](../../../docs/guides/deployment/private-dht.md)) |
| `config.kernelDhtHost` | Optional | `string` | All interfaces | Interface the client's DHT node binds |
| `config.kernelCredential` | Optional | `{ name, privateKey }` | None | The service account to sign in as (an app's `app:<name>`, or an agent). The client signs in on first use, sends the access token with every request, and renews it before it expires. `privateKey` may be a function returning the key, called at every sign-in: the app runtime passes one that re-reads its credential file, so a running app follows `mdk sa rotate` |
| `opts.tokenSource` | Optional | `{ getToken, reset }` | None | Any other source of access tokens, such as a user session, instead of `kernelCredential` |
| `opts.errorCode` | Optional | `string` | `'ERR_MDK_CLIENT_UNAVAILABLE'` | Overrides the rejection code every request-issuing method throws when there's no connection. Not validated against the [documented error codes](#errors): any string is accepted, since an app's controller commonly passes its own code instead. |
| `opts.timeout` | Optional | `number` (ms) | `30000` | Default per-request timeout. Every method also takes a trailing `{ timeout }` to override it for one call (see [Request timeouts](#request-timeouts)) |
| `opts.transport` | Required unless `config.kernelKey` is set | `object` | None | Pre-built transport (`{ connect, close, request }`). Test seam — satisfies the `kernelKey` requirement instead. |

The Kernel authorizes every request by its access token, against `spec.rbac`. A request it refuses for authorization
throws, with the code as `err.code`: `ERR_KERNEL_TOKEN_REQUIRED` (no credential or token source),
`ERR_KERNEL_TOKEN_INVALID` (retried once with a fresh token first), `ERR_KERNEL_ACTOR_INVALID` (the operator's token, not
retried), `ERR_KERNEL_ACCOUNT_INVALID` (a served service account's token, not retried) or `ERR_KERNEL_ACTION_FORBIDDEN` (no
rule allows it). A refusal never comes back as a reply, so `res.workers || []`
cannot mistake "may not" for "there are none".

`client.withActor(actorToken)` returns the same Kernel actions acting for an operator: each request carries `actorToken` in
`envelope.actor` beside the client's own token, and the Kernel allows it only when `spec.rbac` allows both. `actorToken` must
be the operator's token delegated to this client's service account (`delegateToken`, `auth.delegate`): the Kernel refuses
the operator's own access token there, and one delegated to another service account. It is
synchronous on both client forms, shares the connection, and has no `connect`, `close` or way to read the token back. An app
runtime hands it to controllers as `req.mdk` (see [`@tetherto/mdk-app-runtime`](../app-runtime/README.md)), so app code
rarely calls it directly.

`client.withContext(context)` returns the same view for whoever an app runtime serves a request for, and
`withActor(token)` is `withContext({ actor: token })`. A field that is `undefined` or `null` is left out:

| Field        | Type     | Sent as               | What the Kernel does with it |
| ------------ | -------- | --------------------- | ---------------------------- |
| `actor`      | `string` | `envelope.actor`      | Verifies the operator's token and allows the request only when `spec.rbac` allows both the app and the operator |
| `account`    | `string` | `envelope.account`    | On a command request, verifies a service account's token (an agent's), delegated to this client's service account (`delegateToken`), and records it as the caller in the write-command log, via the app. It authorizes the app alone. |
| `approvedBy` | `string` | `envelope.approvedBy` | Records the approver the account reported, at most 256 characters, beside the account. It needs an `account` |

`actor` and `account` together, an unknown field, or an `approvedBy` without an `account` throw
`ERR_MDK_CLIENT_CONTEXT_INVALID` before anything is sent.
Every other Kernel error is still a `{ error }` reply.

A host booted without a reachable Kernel keeps its routes up and fails per request with `opts.errorCode`, rather than
failing to boot. A request that fails without an `ERR_*` code is rejected as `opts.errorCode` (default
`ERR_MDK_CLIENT_UNAVAILABLE`), keeping the original failure as the error's `cause`; an error that already carries an
`ERR_*` code passes through unchanged.

### `createRawMdkClient(opts)` → client

The low-level factory `createMdkClient` wraps: opens a persistent connection and exposes the same method surface,
but the caller owns the lifecycle — call `connect()` before the first request. Use it directly for explicit
lifecycle control (an up-front warmup, a test transport) rather than [`createMdkClient`](#createmdkclientconfig-opts--auto-connecting-client)'s
ambient-config, auto-connecting form.

| Option      | Status                                  | Type     | Default | Description          |
|-------------|-----------------------------------------|----------|---------|----------------------|
| `opts.hrpc` | Required unless `opts.transport` is set | `object` | None | HRPC transport opts: `{ key, keyPair?, seed?, bootstrap?, dhtHost?, timeout?, dht?, rpc? }`. `dhtHost` is the interface the client's DHT node binds. `key` is the Kernel listener public key (hex string or Buffer). `keyPair` (a DHT keypair or a function returning one) pins the identity the client dials with, so the Kernel allowlist can name it. `timeout` is the default per-request timeout in ms (`30000`) |
| `opts.transport` | Required unless `opts.hrpc` is set | `object` | None | Pre-built transport (`{ connect, close, request }`). Test seam — satisfies the `hrpc` requirement instead. |

Throws one of the [documented error codes](#errors): `ERR_MDK_CLIENT_TRANSPORT_REQUIRED` or `ERR_MDK_CLIENT_HRPC_KEY_REQUIRED`.

### Client methods

#### `connect(opts?)` → `Promise<void>`

Open the connection to Kernel. Required before any other method on a `createRawMdkClient`
client; optional on a `createMdkClient` client, which connects itself on first use — call it
explicitly only for an up-front warmup.

| Option          | Status   | Type      | Default | Description                                    |
|-----------------|----------|-----------|---------|------------------------------------------------|
| `warmup`        | Optional | `boolean` | `false` | Issue a best-effort `listWorkers()` after connecting to absorb the first-request DHT-route flake, so the first *real* request (including commands) is stable. Never throws — a failed warmup is swallowed, so a `connect()` to a Kernel that is not running still resolves, having spent the warmup budget below. |
| `warmupRetries` | Optional | `number` | `3` | Warmup attempts |
| `warmupDelayMs` | Optional | `number` | `600` | Delay between warmup attempts |
| `warmupTimeoutMs` | Optional | `number` | transport timeout (30 s) | Bounds each warmup attempt, so a Kernel that is not running costs about `warmupRetries` times this, plus the delays |

`connect()` with no arguments behaves exactly as before (resolves once the transport connects; issues no request).

#### `close()` → `Promise<void>`

Close the connection.

#### `getStatus(opts?)` → `Promise<{ workers, totalDevices }>`

Read-only status aggregator over `listWorkers()` with built-in **first-request retry** and a timeout. Safe to retry because it only reads.
Returns a stable, shaped result for tooling.

```js
const { workers, totalDevices } = await client.getStatus()
// workers: [{ workerId, state, healthState, deviceIds, deviceCount, rpcKey, deviceFamily, brand }]
```

| Option      | Status   | Type     | Default | Description               |
|-------------|----------|----------|---------|---------------------------|
| `retries`   | Optional | `number` | `3`     | Attempts before giving up |
| `retryDelayMs` | Optional | `number` | `600` | Delay between attempts   |
| `timeoutMs` | Optional | `number` | `8000`  | Per-attempt timeout. After the last attempt, `getStatus()` rejects with that attempt's error: `ERR_MDK_STATUS_TIMEOUT` when the Kernel didn't answer in time, or the error the request failed with, such as an `ERR_KERNEL_*` code or `CHANNEL_CLOSED`. A sign-in that outlasts the timeout ends in `ERR_MDK_REQUEST_TIMEOUT`, with the sign-in's failure as `cause` if it had already failed |

#### `listWorkers()` → `Promise<{ workers }>`

Raw `WORKER_LIST` response from the Kernel registry. Prefer `getStatus()` for the shaped, retry-wrapped form. A row carries
`rpcKey` only when the caller may `workers: read` that Worker. `deviceFamily` and `brand` are the Worker contract's
`metadata.deviceFamily` and `metadata.brand` as declared (`miner`, `Whatsminer`), `null` until the Worker has reached `READY`
once; they classify a Worker without addressing one of its devices, and `brandSlug(brand)` from `@tetherto/mdk-rbac` is the
brand segment of its RBAC name.

```js
const { workers } = await client.listWorkers()
// workers: [{ workerId, state, deviceIds, healthState, rpcKey, deviceFamily, brand, metadataSchema }]
```

`metadataSchema` is the device metadata shape the Worker declared (its `mdk.yaml` `config.metadata`), or `null`.

#### `waitForWorkers(opts?)` → `Promise<worker[]>`

Poll `getStatus()` until `count` Workers are READY, then resolve the matching Workers. Out-of-process readiness wait for callers holding
only the Kernel key (the in-process equivalent is `@tetherto/mdk-core`'s `waitForDiscovery`). Throws `ERR_MDK_WAIT_WORKERS_TIMEOUT` on timeout.

| Option  | Status   | Type     | Default | Description |
|---------|----------|----------|---------|-------------|
| `count` | Optional | `number` | `1` | Number of READY Workers to wait for |
| `requireDevices` | Optional | `boolean` | `true` | Only count Workers with ≥1 device |
| `timeoutMs` | Optional | `number` | `30000` | Overall timeout |
| `intervalMs` | Optional | `number` | `1000` | Poll interval |

#### `waitForDevice(deviceId, opts?)` → `Promise<true>`

Poll until `deviceId` appears in the Kernel registry (optionally under a specific `workerId`). Used after provisioning to confirm the device synced.
Throws `ERR_MDK_WAIT_DEVICE_TIMEOUT` on timeout.

| Option       | Status   | Type     | Default | Description                       |
|--------------|----------|----------|---------|-----------------------------------|
| `workerId`   | Optional | `string` | `null`  | Restrict the match to this Worker |
| `timeoutMs`  | Optional | `number` | `30000` | Overall timeout                   |
| `intervalMs` | Optional | `number` | `1000`  | Poll interval                     |

#### `queryDevices({ query?, fields?, limit? })` → `Promise<{ devices }>`

Query the device metadata the Workers declared, which the Kernel keeps. `query` is a mingo filter and `fields`
a mingo projection over `{ deviceId, workerId, metadata }`; `deviceId` is always kept. Devices come back in `deviceId`
order, and only the ones this caller may `devices: read`; a caller with no `devices: read` rule at all is refused with
`ERR_KERNEL_ACTION_FORBIDDEN`. An unsafe operator or a `limit` outside 1 to 10000 comes back as
`{ error: 'ERR_QUERY_INVALID: …' }`, and a malformed payload as an [`ERR_PAYLOAD_*`](../protocol/README.md#errors) code. The [Kernel's device metadata](../kernel/README.md#device-metadata) section has the
schema rules.

```js
const { devices } = await client.queryDevices({
  query: { 'metadata.container': 'container-1' },
  fields: { 'metadata.socket': 1 }
})
// devices: [{ deviceId: 'miner-1-1-1', metadata: { socket: 1 } }, ...]
// a batch takes at most 1000 devices and refuses an empty list, so send the matches in slices
for (let i = 0; i < devices.length; i += 1000) {
  await client.sendCommandBatch(devices.slice(i, i + 1000).map((d) => d.deviceId), 'reboot')
}
```

#### `getCapabilities(deviceId)` → `Promise<{ capabilities }>`

Fetch the `mdk-contract.json` capabilities for a device as declared by its Worker.

#### `pullTelemetry(deviceId, queryType?)` → `Promise<object>`

Pull telemetry from the Worker managing the given device. `queryType` defaults to `'metrics'`, and may be
a string or a full query object (`{ type, key, tag, start, end, limit, ... }`).

Available query types:

| Type          | Returns                                       |
|---------------|-----------------------------------------------|
| `metrics`     | Live hashrate, power, temperature, fan speeds |
| `snapshot`    | The latest stored point for the device, or a series with `from`/`to`/`granularity` (polling Workers only) |
| `aggregate`   | An op spec run over the device's latest stored point (polling Workers only) |
| `list`        | Device entries                                |
| `count`       | Device count                                  |
| `logs`        | Recent log entries                            |
| `logs_multi`  | Log entries for one or more devices           |
| `historical_logs` | Historical log entries                    |
| `settings`    | Worker settings                               |
| `config`      | Worker config                                 |
| `thing_config` | Individual device config                     |
| `stats`       | Aggregated statistics                         |
| `ext_data`    | Pool Worker extended data                     |

The types from `list` on are served by the Worker's [store services](../mdk-worker/README.md#store-services), where it
runs them; those services set what a read addressed to one device returns and where it reaches past that device. Use
[`pullWorkerQuery`](#pullworkerquery-workers-type-params---promise-workers-errors-) to read across a Worker's devices.

A reply is the Worker's payload, or `{ error }` when the Kernel has nothing to read: `ERR_DEVICE_NOT_FOUND` (no Worker owns
the device), `ERR_WORKER_NOT_ROUTABLE` (its Worker has not reconnected since the Kernel started) or `ERR_WORKER_UNREACHABLE`
(the Worker did not answer in the Kernel's time). A Worker that answers but cannot read the device replies
`{ deviceId, error, timestamp }`. None of these throw, so check `res.error` before the field you expect. A device that does
not answer comes back as `ERR_DEVICE_TIMEOUT` in the payload, inside the Worker's
[device read time limit](../mdk-worker/README.md#device-read-time-limit). A read that takes longer than about 10 s throws
instead; see [Request timeouts](#request-timeouts). The Kernel's
[per-device reads](../kernel/README.md#per-device-reads) list every case.

#### `pullSnapshot({ workers, metrics?, from?, to?, granularity? })` → `Promise<{ devices, snapshotTs, errors? }>`

Read the stored telemetry of every listed Worker in one Kernel round-trip, with no device call. Kernel fans the query out
to `workers` and merges `devices` by `deviceId`; `snapshotTs` is the newest point returned. A Worker that could not
answer is reported under `errors[workerId]` while the others are still returned ([fleet-read errors](#fleet-read-errors)).
Only Workers that poll (`telemetryPollIntervalMs` in the contract or in `mdk.yaml` config) hold a store; the
rest answer `ERR_TELEMETRY_STORE_DISABLED: snapshot` under `errors`.

```js
const { workers } = await client.listWorkers()
const snap = await client.pullSnapshot({ workers: workers.map((w) => w.workerId), metrics: ['hashrate_rt'] })
// snap.devices['wm-001'].metrics.hashrate_rt.value, snap.devices['wm-001'].ts, snap.snapshotTs

const series = await client.pullSnapshot({ workers: ['wm-rack-1'], metrics: ['hashrate_rt'], granularity: '1m', from: Date.now() - 3600000 })
// series.devices['wm-001'].metrics.hashrate_rt.points: [{ ts, value }, ...], one reading per minute
```

| Field     | Required | Type       | Description                                           |
|-----------|----------|------------|-------------------------------------------------------|
| `workers` | Yes      | `string[]` | Worker ids to read; `ERR_WORKERS_REQUIRED` when empty |
| `metrics` | No       | `string[]` | Metric names to return; all when omitted |
| `from`    | No       | `number`   | Start of a range (ms); switches each metric from `{ value }` to `{ points }` |
| `to`      | No       | `number`   | End of the range (ms), default now |
| `granularity` | No       | `string \| number` | One reading per step (`'5s'`, `'1m'`, `'1h'`, `'1d'`, or a whole number of ms, at least 1), the stored reading nearest to each step. A range over 100000 steps is refused with `ERR_GRANULARITY_TOO_FINE` |

A point the Worker's retention rolled up carries `n`, the readings it stands for; raw points have no `n`. A Worker
whose config sets `telemetryArchive: true` keeps the raw points it rolled up: `pullTelemetry(deviceId, { type: 'archive' })`
lists its day files and `sendCommand(deviceId, 'restoreTelemetry', { from, to })` puts a range back at full resolution,
after which a ranged `pullSnapshot` returns it raw again (see the
[Worker Runtime's archive](../mdk-worker/README.md#archive)).

#### `pullAggregate({ workers, ops })` → `Promise<{ ops, deviceCount, errors? }>`

Run an op spec over the latest stored point of every device on the listed Workers and get one result per op. Each
Worker validates the spec against its own contract and computes a partial; Kernel merges the partials and tallies, so
an `avg` is the fleet average, not an average of averages. `ops` is keyed by result name:
`{ op, src?, group?, filter?: { src, eq }, srcs?, objOps?, nestedOps? }`, where `src` and `group` are
`metrics.<declared name>`, `metadata.<field>` (a label the operator gives the device in `mdk.yaml`
`config.devices[].metadata`, declared in the Worker's `config.metadata`, such as `metadata.container`) or `deviceId`; see
the [Worker Runtime's device metadata](../mdk-worker/README.md#device-metadata). `deviceCount` is the number of devices whose stored
point holds a reading; a Worker whose partial is missing or malformed is reported under `errors` as
`ERR_AGGREGATE_PARTIAL_MISSING` or `ERR_AGGREGATE_PARTIAL_INVALID` and left out, as is one that could not answer
([fleet-read errors](#fleet-read-errors)), and when no Worker answered `ops` is `{}` rather than a tally of nothing. Both reads need `devices` `read` on every device of
the listed Workers. The ops and the types each accepts are listed in the
[Worker Runtime's telemetry collector](../mdk-worker/README.md#telemetry-collector).

```js
const agg = await client.pullAggregate({
  workers: workers.map((w) => w.workerId),
  ops: {
    hashrate_total: { op: 'sum', src: 'metrics.hashrate_rt' },
    hashrate_avg: { op: 'avg', src: 'metrics.hashrate_rt' },
    mining: { op: 'cnt', filter: { src: 'metrics.status', eq: 'mining' } },
    by_status: { op: 'group_sum', src: 'metrics.power', group: 'metrics.status' }
  }
})
// agg.ops.hashrate_total, agg.ops.by_status.mining, agg.deviceCount
```

#### `pullWorkerQuery({ workers, type, ...params })` → `Promise<{ workers, errors? }>`

Run one query on each listed Worker with no device addressed, and get each Worker's answer as it returned it:
`{ workers: { [workerId]: payload }, errors? }`. This is how an app reads a Worker's own records rather than one
device's: the store builtins of a Worker on the [Worker Runtime's store services](../mdk-worker/README.md#store-services)
(`list` with `status`, `count`, `logs` on a `stat-*` key, `historical_logs`, `stats`, `settings`, `ext_data`), which
addressed to a device answer for that device only. The Kernel checks `devices` `read` on every device of each listed
Worker, as for `pullSnapshot`; a Worker with no devices resolves to no device name, so only an unscoped rule covers
it. A Worker that could not answer is under `errors` with its code while the others are still returned
([fleet-read errors](#fleet-read-errors)). `snapshot` and `aggregate` are merged instead: use `pullSnapshot` and `pullAggregate`.

```js
const { workers: things, errors } = await client.pullWorkerQuery({ workers: ['container-a'], type: 'list', status: true, limit: 200 })
// things['container-a'].things: [{ id, code, type, tags, info, comments, address, port, last }], errors?.['container-a']

const history = await client.pullWorkerQuery({ workers: ['container-a'], type: 'logs', key: 'stat-1D', tag: 't-container', start, end })
// history.workers['container-a'].logs: the Worker's retained series, readable with no device to address
```

#### Fleet-read errors

`pullSnapshot`, `pullAggregate` and `pullWorkerQuery` share one fan-out in the Kernel's
[`TelemetryCollector`](../kernel/README.md#telemetrycollector), so they report a Worker that could not answer the same way:
under `errors`, keyed by Worker ID, while the other Workers' data still comes back. `errors` is omitted when there are no
per-Worker errors; a Worker that answers with a refusal, or with no payload at all, counts as one. What else counts is per
method: `pullAggregate` reports a missing or malformed partial, while `pullSnapshot` skips an answer with no `devices`
without an error, so an absent `errors` does not prove every Worker contributed. Per-Worker failures the Kernel detects
come back under `errors` and never make the call throw. The request as a whole can still reject, on an authorization
refusal (`ERR_KERNEL_ACTION_FORBIDDEN`, `ERR_KERNEL_TOKEN_*`) or the client's own timeout, and a malformed call answers a
top-level `{ error }` (`ERR_WORKERS_REQUIRED`, `ERR_AGGREGATE_SPEC_INVALID`) with no `errors` at all.

The codes are the Kernel's: its [error table](../kernel/README.md#errors) lists each with its fix, and its
[`TelemetryCollector`](../kernel/README.md#telemetrycollector) section says which Worker states a fleet read skips and how a
Worker's own refusal, as a bare `{ error }` reply or an `error` in its payload, is kept as the Worker wrote it.

A Worker that hangs usually shows as `ERR_MDK_REQUEST_TIMEOUT` thrown by the client, whose own timeout runs out first.
`pullAggregate` adds its partial checks, listed with the method.

#### `pullState(deviceId)` → `Promise<object>`

Fetch a snapshot of the Worker's state machine status for the given device. Failures answer `{ error }` as
[`pullTelemetry`](#pulltelemetrydeviceid-querytype--promiseobject) does.

#### `sendCommand(deviceId, command, params?)` → `Promise<object>`

Dispatch a command, through the Kernel, to the Worker managing `deviceId`. The command must be declared in the Worker's
`mdk-contract.json`. Commands are **never auto-retried** (the Kernel, not the transport, removes duplicate command IDs).

```js
await client.sendCommand('wm-001', 'reboot', {})
await client.sendCommand('wm-001', 'setPowerMode', { mode: 'low' })
await client.sendCommand('wm-001', 'setupPools', {
  pools: [{ url: 'stratum+tcp://pool.example.com:3333', user: 'worker1', pass: 'x' }]
})
```

**Return value:** the Kernel's acceptance, not the command's outcome. Read the outcome with `getCommandStatus`.

| Field       | Type     | Description                                                              |
| ----------- | -------- | ------------------------------------------------------------------------ |
| `commandId` | `string` | Correlation ID generated by Kernel. Pass it to `getCommandStatus`        |
| `status`    | `string` | `'QUEUED'` when Kernel accepted the command, `'REJECTED'` when it did not |
| `error`     | `string` | Why the command was rejected (present when `status` is `'REJECTED'`): an undeclared command (`ERR_COMMAND_NOT_IN_CAPABILITIES`) or params that break the contract's rules (`ERR_PARAM_*`)         |

```js
const res = await client.sendCommand('wm-001', 'setPowerMode', { mode: 'low' })
// res.commandId  — 'a3f7...'
// res.status     — 'QUEUED'
```

#### `getCommandStatus(commandId)` → `Promise<object>`

Read a command's state from Kernel while it runs and for `kernel.commandResultTtlMs` (default 24 h) after it settles.

| Field    | Type     | Description                                                                 |
| -------- | -------- | --------------------------------------------------------------------------- |
| `status` | `string` | `QUEUED`, `DISPATCHED`, `EXECUTING`, `SUCCESS`, `FAILED` or `TIMEOUT` (sent, outcome unconfirmed) |
| `result` | `object \| null` | The Worker's result on `SUCCESS` |
| `error`  | `string \| null` | Why it failed or timed out |
| `verification` | `object \| null` | Device-state readback: `{ state, telemetry, expected, observed, at }`, `state` one of `PENDING`, `VERIFIED`, `UNVERIFIED`, `NOT_DECLARED` |

`SUCCESS` means the Worker's handler returned; only `verification.state === 'VERIFIED'` means telemetry shows the device in the requested
state. A command is read back only when its contract entry declares `verify` (see [Build a Worker](../../../docs/guides/workers/build-a-worker.md)).

```js
const { commandId } = await client.sendCommand('wm-001', 'setPowerMode', { mode: 'low' })
const res = await client.getCommandStatus(commandId)
// res.status       — 'SUCCESS'
// res.verification — { state: 'VERIFIED', telemetry: 'power_mode', expected: 'low', observed: 'low', at: 1792158359941 }
```

#### `sendCommandBatch(deviceIds, command, params?)` → `Promise<object>`

Send one command to each device in `deviceIds` (distinct, at most 1000) in one request. Kernel admits each device as its own
`sendCommand`: each one is validated, logged in the write-command log, queued and verified separately, and one device's rejection does
not stop the others. Authorization covers the whole list: the request is refused unless the caller may write every listed device.

| Field | Type | Description |
| --- | --- | --- |
| `status` | `string` | `'QUEUED'` when every device was accepted, `'PARTIAL'` when some were, `'REJECTED'` when none were |
| `queued` | `number` | Devices accepted |
| `rejected` | `number` | Devices rejected |
| `results` | `object[]` | One `{ deviceId, commandId, status, error? }` per device, in request order; `commandId` is `null` when rejected |

```js
const res = await client.sendCommandBatch(['wm-001', 'wm-002', 'wm-003'], 'setPowerMode', { mode: 'low' })
// res.status  — 'PARTIAL'
// res.queued  — 2
// res.results — [{ deviceId: 'wm-001', commandId: 'a3f7...', status: 'QUEUED' }, ..., { deviceId: 'wm-003', commandId: null, status: 'REJECTED', error: 'ERR_DEVICE_NOT_FOUND' }]
```

#### `getCommandStatusBatch(commandIds)` → `Promise<object>`

Read many commands' states in one request: [`getCommandStatus`](#getcommandstatuscommandid--promiseobject) for each id (distinct, 1 to
1000), plus totals. An empty list is refused with `ERR_PAYLOAD_COMMAND_IDS_REQUIRED` rather than answered as settled.
An unknown or expired id answers `{ status: 'REJECTED', error: 'ERR_COMMAND_NOT_FOUND' }` in its place.

| Field | Type | Description |
| --- | --- | --- |
| `commands` | `object[]` | One `getCommandStatus` result per id, in request order |
| `counts` | `object` | How many commands are in each status, for example `{ SUCCESS: 2, FAILED: 1 }` |
| `verification` | `object` | How many commands are in each `verification.state`, for example `{ VERIFIED: 2, PENDING: 1 }` |
| `settled` | `boolean` | `true` once no command can change status; verification can still be `PENDING` |

```js
const { results } = await client.sendCommandBatch(deviceIds, 'setPowerMode', { mode: 'low' })
const ids = results.filter((r) => r.commandId).map((r) => r.commandId)
const res = await client.getCommandStatusBatch(ids)
// res.settled      — true
// res.counts       — { SUCCESS: 3 }
// res.verification — { VERIFIED: 3 }
```

#### `getCommandLog({ start?, end?, limit? })` → `Promise<{ entries }>`

Read the Kernel's [write-command log](../kernel/README.md#write-command-log), newest first: every `command.request` attempt with
its caller, target, redacted params and outcome, and each accepted command's terminal state. `start`/`end` bound the entry time
in ms (inclusive); `limit` is 1 to 1000 (default 100). Needs `commands: read` (`ERR_KERNEL_ACTION_FORBIDDEN` otherwise).

```js
const { entries } = await client.getCommandLog({ limit: 20 })
// [{ ts, event: 'attempt', commandId, caller: { key, roles }, command, scope, deviceId, workerId, targets, params, outcome, error }, ...]
```

#### `getWorkerKey(workerId)` → `Promise<string | null>`

Resolve a Worker's RPC public key (hex) from the Kernel registry (the Kernel learned it via discovery), or `null` if the Worker isn't
registered or the caller may not `workers: read` it. This is a registry lookup for identifying and correlating Workers: matching a
`workerId` against the key the Kernel [bound it to](../kernel/README.md#worker-bindings) when a registration is refused with
`ERR_WORKER_KEY_CONFLICT`, or against a `discovery.workerKeys` allowlist entry. It is not a way to reach one: the client has no
Worker-direct path, and every device call goes through the Kernel. The `null` does not say which case applies; `listWorkers()`
does, since a Worker the caller may not read is still listed, without its `rpcKey`.

#### `terminateWorker(workerId)` → `Promise<object>`

Signal Kernel to evict a Worker from the registry. The Worker process itself continues running; it re-registers the next time it connects.

#### `getRbac()` → `Promise<{ record }>`

Read the [RBAC](../rbac/README.md) record the Kernel enforces: `{ version, appliedAt, source, previous, policy }`, or `null` when no
policy was ever applied. Needs `policy: read`.

#### `applyRbac(rbac)` → `Promise<object>`

Apply `spec.rbac` (`null` for no policy, which denies everything). Resolves `{ changed, version, appliedAt, previous? }`, or
`{ error, errors }` listing every problem when the Kernel refuses the policy and keeps the one in force. Needs `policy: write`.

### Sign-in methods

These call the Kernel's [token issuer](../identity/README.md). Each sign-in resolves
`{ tokenType, accessToken, expiresIn, refreshToken, refreshExpiresIn }`, or `{ error }` with an `ERR_IDENTITY_*` code.

| Method                      | Sends          | Does                                               |
| --------------------------- | -------------- | -------------------------------------------------- |
| `login(username, password)` | `auth.login`   | Password sign-in for a user                        |
| `refreshToken(refreshToken)` | `auth.refresh` | Trades a refresh token for new tokens; the old one is used up |
| `serviceAccountToken(assertion, { bind })` | `auth.token`  | Service-account sign-in; tokens bind to this client's key unless `bind: false`  |
| `logout(refreshToken)`     | `auth.logout`  | Ends the session: `{ revoked }`                     |
| `getJwks()`                | `auth.jwks`    | The issuer's public keys for verifying access tokens: `{ keys }` |
| `delegateToken(token, to)` | `auth.delegate` | Trade an operator's or a service account's access token for a short-lived one only the service account `to` (`app:<name>`) may present: an operator's as the actor (see `withActor`), a service account's as the account. Resolves `{ tokenType, accessToken, expiresIn }`. |

### Identity administration methods

The list calls need `identities: read`; every other call here needs `identities: write`.

| Method                                     | Sends                  | Resolves                                  |
| ------------------------------------------ | ---------------------- | ----------------------------------------- |
| `listUsers()`                              | `identity.user.list`   | `{ users }`, without password hashes      |
| `upsertUser({ name, email, groups, password, disabled })` | `identity.user.upsert` | `{ created, user }`        |
| `deleteUser(name)`                         | `identity.user.delete` | `{ deleted }`                             |
| `listServiceAccounts()`                    | `identity.sa.list`     | `{ serviceAccounts }`                     |
| `upsertServiceAccount({ name, publicKey })` | `identity.sa.upsert`  | `{ created, changed, serviceAccount }`    |
| `deleteServiceAccount(name)`               | `identity.sa.delete`   | `{ deleted }`                             |
| `rotateSigningKey()`                       | `identity.keys.rotate` | `{ kid }`                                 |

### Write-action methods

The write-action methods wrap the `action.*` protocol envelope set and call through to the Kernel's `ActionManager`. They bypass the Gateway auth
layer, so the caller is responsible for its own access control. A Kernel error, such as `ERR_ACTION_ID_NOT_FOUND` from
`getAction` on an unknown `id`, resolves as `{ error }`; only the `ERR_KERNEL_*` authorization refusals throw.

> [!NOTE]
> MDK ships no React hooks for actions: a UI calls the HTTP routes an app exposes for them, as
> [developer surfaces](../../../docs/concepts/control-plane.md#developer-surfaces) describes.

#### `pushAction(opts)` → `Promise<object>`

Stage a single write action for approval. `opts`: `{ query, action, params, voter, batchActionUID }`. Kernel checks the caller's
`spec.rbac` rules on every device the push resolves to.

#### `pushActionsBatch(opts)` → `Promise<object>`

Stage a batch of write actions in one envelope. `opts`: `{ batchActionsPayload, voter, batchActionUID, suffix }`.

#### `getAction({ id, type })` → `Promise<object>`

Fetch a single staged action by `id` and `type` (for example `'voting'`).

#### `getActionsBatch({ ids })` → `Promise<object>`

Fetch multiple staged actions by an array of ids.

#### `queryActions(opts)` → `Promise<object>`

Query staged actions with MongoDB-style filter expressions. `opts`: `{ queries, suffix, groupBatch, cursor }`. Resolves one
array per query `type`. Each query reads at most its `opts.limit` records (default and most 1000), before its `query`
filters them. With `cursor: true` it resolves `{ actions, next }` instead: `actions` is that type map, and `next[type]` the
id to resume from with `filter.gt` (`lt` with `reverse`), or `null` once the range is read to its end. With `cursor` and
`groupBatch` together, a page runs past `opts.limit` to finish a batch it started, so no batch is answered twice. See the
Kernel's [`action.query` bounds](../kernel/README.md#input-limits).

#### `voteAction(opts)` → `Promise<1>`

Cast an approve or reject vote on a staged action. `opts`: `{ id, voter, approve }`. Kernel checks the voter's `devices: write` rule on
every device of the stored action before recording the vote. Resolves `1` once the vote is recorded, or `{ error }`:
`ERR_ACTION_ID_NOT_FOUND` when no action with that `id` is still open for votes (it never existed, or is already approved
or denied), and `ERR_VOTER_EXISTS` when this voter has already voted on it.

#### `cancelActionsBatch(opts)` → `Promise<object[]>`

Cancel one or more staged actions by ids. `opts`: `{ ids, voter }`.

## Errors

These are the codes the client raises itself. A code in a reply's `error` or `errors`, or a Kernel refusal the client throws
(such as `ERR_KERNEL_ACTION_FORBIDDEN`), comes from the [Kernel](../kernel/README.md#errors) or the
[Worker Runtime](../mdk-worker/README.md#errors). A refused envelope, payload, or command parameter (`ERR_ENVELOPE_*`,
`ERR_PAYLOAD_*`, `ERR_PARAM_*`) comes from [`@tetherto/mdk-protocol`](../protocol/README.md).
`ERR_MDK_REQUEST_TIMEOUT` and `ERR_MDK_STATUS_TIMEOUT` carry their code as `err.code`, so match on it rather than the
message.

| Code                         | Fires when                          | Fix                          |
| ---------------------------- | ----------------------------------- | ---------------------------- |
| `ERR_MDK_CLIENT_UNAVAILABLE` | `createMdkClient`'s `config.kernelKey` is missing, connecting failed, or a request could not reach the Kernel. A `CHANNEL_CLOSED` in the message means the Kernel is not running, is on another DHT, or does not admit the caller's key | Supply `config.kernelKey` (or `opts.transport`), or check Kernel connectivity. Against an `mdk run` stack, build the config with [`clientConfigFromProject`](#read-your-stack-from-a-script) |
| `ERR_MDK_CLIENT_TRANSPORT_REQUIRED` | `createRawMdkClient` called with neither `opts.hrpc` nor `opts.transport` | Pass one of them |
| `ERR_MDK_CLIENT_HRPC_KEY_REQUIRED` | `createRawMdkClient({ hrpc: {...} })` called without `hrpc.key` | Pass the Kernel's public key as `hrpc.key` |
| `ERR_MDK_CLIENT_ACTOR_REQUIRED` | `withActor()` is called without a token string, or `withContext()` with an `actor` that is not a non-empty string | Pass the operator's token delegated to this client's service account |
| `ERR_MDK_CLIENT_ACCOUNT_INVALID` | `withContext()` is called with an `account` that is not a non-empty string | Pass the service account's access token delegated to this client's service account (`delegateToken`) |
| `ERR_MDK_CLIENT_APPROVED_BY_INVALID` | `withContext()` is called with an `approvedBy` that is not a non-empty string of at most 256 characters, or that holds a control character such as a line break | Pass the approver's id, or leave it out |
| `ERR_MDK_CLIENT_CONTEXT_INVALID` | `withContext()` is called with something other than an object, an unknown field, `actor` and `account` together, or `approvedBy` without `account` (the message names which) | Pass `{ actor }` or `{ account, approvedBy? }` |
| `ERR_MDK_CLIENT_NO_SUCH_METHOD` | A `createMdkClient` call names a property that isn't an own method of the raw client (inherited members such as `constructor` or `toString` included) | Check the method name |
| `ERR_HRPC_NOT_CONNECTED` | A `createRawMdkClient` client's request-issuing method (not e.g. `close()`) is called before `connect()` has run, or after `close()` | Call `connect()` first |
| `ERR_MDK_REQUEST_TIMEOUT` | A request got no reply within its timeout (default `30000` ms, `opts.timeout` / `hrpc.timeout`, or a per-call `{ timeout }`). After an earlier attempt or sign-in failed, the message reads `ERR_MDK_REQUEST_TIMEOUT: the last failed attempt ended with <message>`, such as `CHANNEL_CLOSED: …`, and `err.cause` holds that failure | Read `err.cause` first. Otherwise check the peer's reachability, or raise the timeout for slow calls |
| `ERR_MDK_CLIENT_TIMEOUT_INVALID` | A `timeout` option is not a positive finite number of milliseconds | Pass a positive number |
| `ERR_MDK_RESPONSE_INVALID` | A reply is not valid JSON; the message carries the reason (`ERR_RESPONSE_NOT_JSON`) | Check that `hrpc.key` is the Kernel listener key and the Kernel runs a compatible protocol version |
| `ERR_MDK_STATUS_TIMEOUT` | `getStatus()`'s per-attempt timeout elapsed without Kernel answering `listWorkers()` | Increase `timeoutMs`, or check Kernel reachability |
| `ERR_MDK_WAIT_WORKERS_TIMEOUT` | `waitForWorkers()` gave up: fewer than `count` Workers were READY (and, since `requireDevices` defaults `true`, had at least one device) within `timeoutMs` | Increase `timeoutMs`, or lower `count`, or confirm the Workers are actually starting with devices |
| `ERR_MDK_WAIT_DEVICE_TIMEOUT` | `waitForDevice()` gave up: `deviceId` never appeared in the Kernel registry within `timeoutMs`, optionally scoped to a specific `workerId` | Confirm the device is being provisioned (on that Worker, if `workerId` was passed); increase `timeoutMs` |

## Request timeouts

Every request is bounded. The default is 30 seconds (`DEFAULT_TIMEOUT_MS` in `lib/hrpc-client.js`); set another
default with `createMdkClient(config, { timeout })` or `hrpc.timeout`, and override it for one call with a trailing
options argument:

```js
await mdkClient.listWorkers({ timeout: 5000 })
await mdkClient.sendCommand('wm-001', 'reboot', {}, { timeout: 60000 })
await mdkClient.pushAction({ query, action, params, voter }, { timeout: 10000 })
```

A request that runs out of time rejects with `ERR_MDK_REQUEST_TIMEOUT`. When an earlier attempt or the sign-in failed, the error
carries that failure as `cause`. `getStatus({ timeoutMs })` passes its
per-attempt timeout to the request as well. A client that signs in with a credential first waits for its access token,
also for at most `timeout`: a sign-in in progress is shared by every request that needs it, so it keeps the default
timeout, and a request with a shorter one stops waiting on it without canceling it.

A request still pending about 10 s after it was sent fails sooner than its timeout, with
`ERR_MDK_CLIENT_UNAVAILABLE: CHANNEL_DESTROYED: channel destroyed`: `@hyperswarm/rpc` tears its pooled connection down 10 s
after the last request on it was sent, answered or not. Two telemetry reads can run that long:

- A Worker-scoped `metrics` read through `pullWorkerQuery({ workers, type: 'metrics' })`, which reads the Worker's devices
  one after another by default, so each device that does not answer adds the Worker's per-device limit
- Any live read of a Worker whose `telemetryTimeoutMs` is raised close to the connection's 10 s limit

The [device read time limit](../mdk-worker/README.md#device-read-time-limit) says how a Worker bounds both. Fleet reads
from the store, `pullSnapshot` and `pullAggregate`, make no device call and are not affected.

## Transport details

HRPC is the only transport: each request is an independent `@hyperswarm/rpc` call to the listener's `mdk` responder, so concurrent requests are
multiplexed by the RPC layer (no FIFO queue). It addresses the Kernel listener by public key.
The first request after `connect()` can flake while the DHT route settles — use `getStatus()` (built-in retry) or `connect({ warmup: true })`.

Every message is a fully formed MDK Protocol envelope and the model is request/response (one response per request).

### Connection recovery and command outcomes

After a pooled HRPC connection closes, a later call establishes a new connection to the same public key as needed. This requires
the peer and DHT network to be reachable; reconnection does not guarantee that the next call succeeds. The caller handles failed
requests. Ordinary client calls do not automatically retry a failed request; `getStatus()` has its own bounded retry loop.

Reconnecting does not replay a request that failed. A lost response also does not prove that a command failed to execute.
Kernel's [command lifecycle](../kernel/README.md#commandstatemachine) records commands durably and marks a Worker send that times out
or errors as `TIMEOUT` with `ERR_COMMAND_UNCONFIRMED`, without resending it. A caller reconciles an unconfirmed command by reading
the device state back. These command records are separate from the transport: HRPC does not provide an offline delivery queue.

## Use in an app

An app does not build a client. Its [app runtime](../app-runtime/README.md) builds one, signed in as the app's service
account (`app:<name>`), and hands it to every controller as `config.mdkClient`; Kernel fields are stripped from the app's
config, so `createMdkClient(config)` inside an app has no `kernelKey` and fails every call. The scaffold's `lib/client.js`
re-exports the runtime's client, and every controller in the app requires that module:

```js
// plugin/lib/client.js
const { config } = require('@tetherto/mdk-gateway/plugin')

module.exports = config.mdkClient
```

For a custom Gateway or a standalone tool talking to Kernel outside a plugin, `@tetherto/mdk-client` is the package to use. A
script beside a stack started with `mdk run` builds its whole config with one call: [read your stack from a
script](#read-your-stack-from-a-script). Every request past sign-in carries an access token, so a client with neither
`kernelCredential` nor `opts.tokenSource` gets
`ERR_KERNEL_TOKEN_REQUIRED`. The following must exist before the client connects:

- A service account the Kernel knows. [`mdk sa add <name>`](../../../packages/cli/README.md#users-and-service-accounts) creates one,
  registers its public key with a running Kernel, and writes `.mdk/credentials/agents/<name>.json` (`{ name, publicKey,
  privateKeyPem }`, mode `0600`). Naming an account in `kernelCredential` does not create it.
- A rule for that account in the [policy](../rbac/README.md#policy). `getStatus()` and `waitForWorkers()` issue the `worker.list`
  action, which the [vocabulary](../rbac/README.md#vocabulary) governs as `workers: list`. Without it, the Kernel answers
  `ERR_KERNEL_ACTION_FORBIDDEN`.
- The Kernel's HRPC listener public key as `kernelKey`, which is not the account's signing key. Take it from
  `kernel.getPublicKey()` in process, or from the key file the Kernel publishes on start: `.mdk/kernel.key` in an `mdk run`
  project, or the `keyFile` passed to `getKernel` (default `~/.mdk/.kernel-key`, which belongs to whichever Kernel last
  started with the default).
- A `config.kernelKeyPair` when the Kernel's [caller allowlist](../kernel/README.md#caller-admission-and-authorization) names its
  callers, so the client dials with a key the allowlist can hold. Without one, the caller key is random per process, and a
  fail-closed Kernel refuses the connection. This is transport admission, separate from signing in.

```js
// client-status.cjs, run as:
//   node client-status.cjs <kernel-public-key> .mdk/credentials/agents/<name>.json
'use strict'

const fs = require('fs')
const { createMdkClient } = require('@tetherto/mdk-client')

const [kernelKey, credentialFile] = process.argv.slice(2)
const { name, privateKeyPem } = JSON.parse(fs.readFileSync(credentialFile, 'utf8'))

async function main () {
  const client = createMdkClient({ kernelKey, kernelCredential: { name, privateKey: privateKeyPem } })

  try {
    // Wait for the fleet to come up, then read the site-wide device list.
    await client.waitForWorkers({ count: 4 })
    const { workers } = await client.getStatus()
    console.log(workers.flatMap((w) => w.deviceIds).join('\n'))
  } finally {
    await client.close()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
```

`waitForWorkers({ count: 4 })` resolves once four Workers are READY, each with at least one device, and throws
`ERR_MDK_WAIT_WORKERS_TIMEOUT` otherwise, so set `count` to the fleet this tool expects.

## Read your stack from a script

A Node script beside a stack started with `mdk run` connects as a service account of that stack.
`clientConfigFromProject` from [`@tetherto/mdk-core`](../mdk/README.md#clientconfigfromprojectprojectdir-opts--promiseconfig) reads
what `mdk run` leaves in the project's `.mdk` directory and resolves to the whole `createMdkClient` config:

| Config key         | Comes from                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `kernelKey`        | `.mdk/kernel.key`, which the Kernel writes when it starts                                          |
| `kernelKeyPair`    | A key pair kept in `.mdk/scripts/<caller>/identity/`, created on first use. Its public key is published to `.mdk/trusted-keys/script-<caller>.pub`, the directory the Kernel admits callers from |
| `kernelCredential` | The account's credential file: `.mdk/credentials/agents/<name>.json`, or `.mdk/credentials/apps/<app>.json` for `app:<app>`. The file's `privateKeyPem` becomes `privateKey` |
| `kernelBootstrap`, `kernelDhtHost` | `.mdk/network.json`, the private DHT the stack resolved from `spec.network.dht`; absent on the public DHT |

> [!IMPORTANT]
> `clientConfigFromProject` was added in 1.0.0. On an earlier release, requiring `@tetherto/mdk-core/lib/project-client` fails
> with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

Create the account the script signs in as. A running Kernel registers it at once, a stopped one at its next start:

```bash
npx mdk sa add reader
```

Grant it what the script reads. `getStatus()` is the `worker.list` action, governed as `workers: list`, and a telemetry pull is
`devices: read`. Add a role and a binding to `spec.rbac` in `mdk.yaml`, beside the ones already there:

```yaml
spec:
  rbac:
    roles:
      - name: site-reader
        rules:
          - resources: [workers]
            verbs: [list]
          - resources: [devices]
            verbs: [read]
    bindings:
      - role: site-reader
        subjects:
          - kind: ServiceAccount
            name: reader
```

Apply it to the running Kernel:

```bash
npx mdk rbac apply
```

Install both packages where the script lives, at the version of the stack's other MDK packages:

```bash
npm install @tetherto/mdk-client @tetherto/mdk-core
```

The script requires `@tetherto/mdk-core/lib/project-client` rather than the package root, which loads the Kernel and the
Gateway:

```js
// read-site.cjs, run as: node read-site.cjs <project-dir>
'use strict'

const { createMdkClient } = require('@tetherto/mdk-client')
const { clientConfigFromProject } = require('@tetherto/mdk-core/lib/project-client')

async function main () {
  // Resolves once the Kernel has had time to admit this script's key: about 3 s the first time.
  const client = createMdkClient(await clientConfigFromProject(process.argv[2], { account: 'reader' }))
  try {
    const { workers, totalDevices } = await client.getStatus()
    const devices = (n) => `${n} device${n === 1 ? '' : 's'}`
    for (const w of workers) console.log(`${w.workerId} ${w.state} ${devices(w.deviceCount)}`)
    console.log(devices(totalDevices))
  } finally {
    await client.close()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
```

Expected output for a project with one Worker, `rig`, scaffolded by `mdk create worker rig`:

```text
rig READY 1 device
1 device
```

The first run with a new key pair waits about 3 s before it resolves, whether or not the stack is running; a later run
does not. On the public DHT the first request of every run then takes about 3.4 s more to find the Kernel; on a private
DHT it answers in milliseconds. With the stack stopped, `getStatus()` fails after about 13 s, and a single call such as
`listWorkers()` after about 4 s.

| Option        | Default    | Description |
| ------------- | ---------- | ----------- |
| `account`     | None       | The service account: an agent name from `mdk sa add`, or `app:<app>`. Pass this or `credential` |
| `credential`  | None       | The path of a credential file, relative to the project, in place of `account` |
| `caller`      | `'script'` | Names the key pair. Scripts that should be told apart in the trusted-keys directory pass their own |
| `stack`       | None       | A stack started with `mdk run --file <stack>.yaml`, whose state is in `.mdk/stacks/<stack>/` |
| `admitWaitMs` | `3000`     | How long after its key is published the call resolves. `0` suits a script that retries its first request itself |

`clientConfigFromProject` throws `ERR_KERNEL_KEY_FILE_NOT_FOUND` before the stack's first `mdk run`, naming any
`--file` stacks the project has run, and `ERR_MDK_CREDENTIAL_NOT_FOUND` for an account with no credential in the stack;
the [mdk-core errors](../mdk/README.md#errors) list the rest.

> [!IMPORTANT]
> A script that builds the config by hand and skips the trusted-keys step fails: `listWorkers()` with
> `ERR_MDK_CLIENT_UNAVAILABLE: CHANNEL_CLOSED: channel closed: the Kernel is not running, is on another DHT, or does not
> admit the caller's key` after about 8 s, and `getStatus()`, which retries, with `ERR_MDK_REQUEST_TIMEOUT: the last failed
> attempt ended with CHANNEL_CLOSED: ...` after about 25 s. The Kernel admits only keys it was given, so publish the key
> pair the client dials with, or use `clientConfigFromProject`, which does.

## Directory layout

```text
client/
├── index.js              # Exports createMdkClient, createRawMdkClient
├── lib/
│   └── hrpc-client.js     # HRPCClient — @hyperswarm/rpc transport (by key)
└── tests/
    └── unit/              # One suite per lib module + client-facing behavior
```

## Next steps

- [Run Kernel and the Gateway](../../../docs/guides/gateway/run.md) — Kernel must be running before `client.connect()` can succeed
- [Understand how an app's runtime hands it a `mdk-client` and what the Gateway adds around it](../gateway/README.md#extend-the-gateway)
- [Understand the MDK Protocol and Kernel's role as the kernel](../../../docs/concepts/architecture.md)
- [MVP site example](../../../examples/mvp-site/README.md): MDK's example mining site, with `createMdkClient` used end-to-end with Kernel and Workers
- [`startGateway()` option reference](../mdk/README.md) — if you are wiring `mdk-client` into a custom Gateway
- [Restrict Kernel callers](../../../docs/guides/security/index.md): the allowlist that names this keypair

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
