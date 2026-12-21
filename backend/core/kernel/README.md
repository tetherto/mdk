# @tetherto/mdk-kernel

## Overview

**Kernel** is the orchestrator, the trusted coordination daemon at the center of the [MDK stack](../../../docs/concepts/architecture.md).
It discovers and registers [Workers](../../workers/README.md), maintains a live registry of devices, dispatches commands, collects
telemetry on a schedule, and monitors Worker health. The [Workers discovery model](../../workers/docs/architecture.md#discovery-model)
covers local, same-process, and DHT modes.

The Kernel discovers and registers Workers, dispatches commands through a crash-recoverable state machine, and pulls telemetry on a fixed schedule.
The Kernel is **pull-only and passive** — it never pushes to your app, and it never receives unsolicited MDK Protocol data from a
Worker (the one inbound exception is the public key a Worker offers once on the discovery swarm connection). It always
initiates, on the cadences set in `opts.cadences`, which is what keeps it from being overwhelmed by upstream pressure and why Workers
are described as passive. Callers connect over HRPC using the Kernel's public key (published to `~/.mdk/.kernel-key` on start).
For telemetry, the scheduler fans `telemetry.pull` out to ready Workers that do not collect their own telemetry; on-demand
queries route to the owning Worker for a specific device. Callers do send command requests to Kernel, but Kernel then
dispatches each one to the owning Worker via its own initiated call.

Kernel does **not** extend any Worker class. It is a standalone `EventEmitter`-based lib, independent of the
[`WorkerRuntime`](../mdk-worker/lib/worker-runtime.js) class that hosts [device Workers](../../workers/README.md).

Kernel is a pass-through coordinator, and the list of what it leaves alone is deliberately long: it has no HTTP surface, performs no
user authentication, holds no business logic, and computes no metric of its own: a fleet aggregate folds the accumulators Workers send,
and Kernel never sees a raw reading. Consumers reach it through the
[Gateway](../gateway/README.md)'s REST API, or through the standalone [`@tetherto/mdk-mcp`](../mcp/README.md) server's tools
(each backed by its own [`@tetherto/mdk-client`](../client/README.md), the same way the Gateway connects) — everything above routing is the
caller's responsibility — see
[responsibility boundaries](../../../docs/concepts/control-plane.md#responsibility-boundaries). Its one brush with permissions is the
write-action path, which checks `devices: write` on every device a push resolves to and on every vote.

> [!TIP]
> New to Kernel? The [control plane](../../../docs/concepts/control-plane.md) explains which layer owns what and how a request travels
> from a consumer down to a device.
> [Deployment topologies](../../../docs/concepts/deployment-topologies.md) cover the deployment shapes and the active/passive
> connection model.
> Most apps start Kernel via [`getKernel()`](../mdk/README.md) — the `@tetherto/mdk-core` bootstrap API — rather than calling
> `createKernel()` directly.

## Prerequisites

- Node.js [>= 24](../../../docs/reference/setup/environment.md#nodejs-support)

## Install

```bash
npm install @tetherto/mdk-kernel
```

Deep imports are closed: the package reference lists [every importable subpath](../../../docs/reference/setup/packages.md#export-subpaths) from the `exports` map in
[`package.json`](./package.json), and anything outside it fails to resolve with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## Quickstart

```js
const { createKernel } = require('@tetherto/mdk-kernel')

const kernel = createKernel({
  db: './data/kernel-db',
  root: './data',
  discovery: { topic: '<32-byte hex topic>', workerKeys: ['<worker RPC key hex>'] }
})

await kernel.init()
await kernel.start()

// kernel.registry, kernel.dispatcher, kernel.telemetry, etc. are now live
// kernel.getPublicKey() is the HRPC key clients connect with

await kernel.stop()
```

For a higher-level wrapper that also handles SIGINT, topic file management, and publishing the HRPC key to a well-known key file,
use `getKernel()` from `@tetherto/mdk-core`.

## API

### `createKernel(opts)` → `KernelManager`

Factory that returns a configured, unstarted `KernelManager`. Caller controls the lifecycle.

| Option                          | Status   | Type       | Default               | Description                                          |
| ------------------------------- | -------- | ---------- | --------------------- | ---------------------------------------------------- |
| `opts.db`                       | Optional | `string`   | `os.tmpdir()/mdk/...` | Hyperbee store directory                             |
| `opts.root`                     | Optional | `string`   | `os.tmpdir()/mdk`     | Config root directory                                |
| `opts.listeners.hrpc`           | Optional | `object\|false` | Enabled          | HRPC listener config; `false` to disable             |
| `opts.listeners.hrpc.bootstrap` | Optional | `array`    | Public DHT            | HyperDHT bootstrap nodes; pass the same list to every component on a private DHT network |
| `opts.listeners.hrpc.dhtHost`   | Optional | `string`   | All interfaces        | Interface the Kernel's DHT node binds: `127.0.0.1` on one machine, a LAN address on an isolated LAN ([private DHT](../../../docs/guides/deployment/private-dht.md)) |
| `opts.listeners.hrpc.maxEnvelopeBytes` | Optional | `number` | `4194304` (4 MiB, `MAX_ENVELOPE_BYTES`) | Largest request the listener parses, in bytes: an integer from 1024 to 67108864 (64 MiB), else `init()` throws `ERR_ENVELOPE_MAX_BYTES_INVALID`. A bigger request is received, then refused with `ERR_ENVELOPE_TOO_LARGE` before it is parsed; the transport caps a request at just under 16 MiB, so a limit above that changes nothing. `conf.kernel.hrpc.maxEnvelopeBytes` for a `KernelManager` |
| `opts.auth.allowlist`           | Optional | `Array<string\|{key}>` | `[]` (admits nobody) | The HRPC caller keys that may connect — see [Caller admission and authorization](#caller-admission-and-authorization). `getKernel()` in `@tetherto/mdk-core` names this option `hrpc.allowlist` |
| `opts.discovery.workerKeys`     | Optional | `string[]` | `[]` (admits nobody)  | Worker RPC keys accepted from the discovery topic — see [Kernel → Worker](#kernel--worker) |
| `opts.discovery.allowAnyWorker` | Optional | `boolean`  | `false`               | Admit every Worker that announces on the topic. Development only; logs a warning |
| `opts.discovery.topic`          | Optional | `string`   | None; no DHT listener without one | 32-byte hex DHT topic Workers join       |
| `opts.cadences.telemetryPullMs` | Optional | `number`   | `10000`               | Telemetry poll interval                              |
| `opts.cadences.healthPingMs`    | Optional | `number`   | `5000`                | Health ping interval                                 |
| `opts.cadences.statePullMs`     | Optional | `number`   | `5000`                | DHT Worker identity and device-list refresh interval |

`createKernel()` and the core SDK's `getKernel()` do not forward `commandResultTtlMs` or `healthFailureThreshold` options.
These settings are read from `conf.kernel` by `KernelManager`; the factories use the manager's defaults of 24 hours and three
failed health checks. Both factories construct their own configuration and disable config-file loading, so a separate `kernel.json`
does not supply these settings to a factory-created Kernel. A caller that needs to set them directly uses `new KernelManager(conf, ctx)`.

### `KernelManager`

Returned by `createKernel()` or `new KernelManager(conf, ctx)`.

```js
await kernel.init()    // Creates facilities, stores, modules
await kernel.start()   // Starts transports, discovery, scheduler, health monitor
await kernel.stop()    // Graceful shutdown

kernel.getPublicKey()        // Buffer — HRPC listener key (callers connect to it)
kernel.getClientPublicKey()  // Buffer — the key Kernel dials Workers with; Workers must allow it
kernel.allowKey(hex)         // admit an HRPC caller to connect; spec.rbac decides what it may do
kernel.revokeKey(hex)        // remove it; open connections stop being served
kernel.listAllowedKeys()     // hex keys admitted
kernel.allowWorkerKey(hex)   // admit a Worker RPC key on the discovery topic at runtime
kernel.registerWorker(hex)   // register a Worker by its RPC key directly (skips the topic); resolves { registered, workerId?, error?, ... }
```

Each running Kernel needs its own Hyperbee store directory. Two Kernel instances that use the same `opts.db` path contend for the same files
and fail on file locks. The default development root is `os.tmpdir()/mdk`; production deployments should use an explicit, instance-specific
path.

`createKernel()` leaves `init()`, `start()`, and `stop()` to the caller. The higher-level `getKernel()` API from `@tetherto/mdk-core`
initializes and starts Kernel, publishes its HRPC key, and registers signal-driven cleanup.

**Events:**
- `'started'` — emitted after `start()` completes
- `'stopped'` — emitted after `stop()` completes
- `'caller-allowed'` `{ key }` / `'caller-revoked'` `{ key }` — after `allowKey()` / `revokeKey()`. Workers allow only the
  Kernel's client key: a caller the Kernel admits is never let past it to a Worker
- `'worker-rejected'` `{ error, workerId, rpcKey, deviceId?, ownerId?, ownerPending? }`: a persisted
  [Worker binding](#worker-bindings) refused a Worker (`ERR_WORKER_KEY_CONFLICT` or `ERR_WORKER_DEVICE_CONFLICT`).
  Emitted once per key and conflict, however often local discovery offers the key again. `mdk run` and `mdk run kernel`
  print it as a warning.
- `'worker-admitted'` `{ workerId, rpcKey }`: a Worker a `worker-rejected` reported has registered, after the binding
  that refused it was released. `mdk run` and `mdk run kernel` print it.
- `'worker-unreachable'` `{ error, rpcKey }`: a discovered Worker never answered — the channel would not open
  (`ERR_CHANNEL_NOT_CONNECTED`) or `identity.request` went unanswered (`ERR_WORKER_IDENTITY_UNAVAILABLE`).
  The usual cause is the two sides being on different DHT networks. Deduped per key and error, like `worker-rejected`;
  `mdk run` and `mdk run kernel` print it, with a hint naming the stack's bootstrap

**Module access:**

```js
kernel.registry      // WorkerRegistry
kernel.deviceMetadata     // DeviceMetadataStore (device.query)
kernel.dispatcher    // CommandDispatcher
kernel.stateMachine       // CommandStateMachine
kernel.telemetryCollector // TelemetryCollector
kernel.scheduler          // Scheduler
kernel.healthMonitor      // HealthMonitor
kernel.actionCaller       // ActionCaller
kernel.actionManager      // ActionManager (write-action approval)
```

## Architecture

Kernel is organized into subsystems. Discovery, transport, storage, and protocol are the plumbing; coordination is the set
of single-responsibility modules that do the work. Modules communicate only through their declared interfaces — no cross-calling.

| Subsystem   | Modules / code | What it does                                                       |
|-------------|----------------|--------------------------------------------------------------------|
| Discovery   | [`discovery/dht-listener.js`](lib/discovery/dht-listener.js); local and same-process modes live in [`@tetherto/mdk-core`](../mdk/lib/local-discovery.js) | Obtains a Worker's RPC public key, then `WorkerRegistry` drives it to `READY` |
| Transport   | [`transport/hrpc-listener.js`](lib/transport/hrpc-listener.js), [`transport/envelope-router.js`](lib/transport/envelope-router.js), [`transport/worker-channel.js`](lib/transport/worker-channel.js) | Inbound HRPC connections; `WorkerChannel` is the outbound path Kernel uses to call Workers |
| Coordination | [`modules/worker-registry/`](lib/modules/worker-registry/index.js): `WorkerRegistry`, `CommandDispatcher`, `CommandStateMachine`, `TelemetryCollector`, `Scheduler`, `HealthMonitor`, `ActionManager`, `ActionCaller`; [`modules/device-metadata/`](lib/modules/device-metadata/index.js): `DeviceMetadataStore` | The single-responsibility modules detailed in the subsections below |
| Storage     | [`storage/stores.js`](lib/storage/stores.js), [`storage/wal.js`](lib/storage/wal.js) | Persists the registry, capabilities, command Write-Ahead Log (WAL), action-approver state, and device metadata in Hyperbee |
| Protocol    | [`@tetherto/mdk-protocol`](../protocol/README.md): [`actions.js`](../protocol/actions.js), [`envelope.js`](../protocol/envelope.js), [`schemas.js`](../protocol/schemas.js) | The MDK envelope and action set Workers and callers speak; holds `PROTOCOL_VERSION`. The Kernel re-exports it as `@tetherto/mdk-kernel/protocol/*` |

### `WorkerRegistry`

Two flat indexes — `deviceId → { workerId, channel, capabilities }` and `workerId → { state, deviceIds, channel, rpcKey, … }`.
Source of truth for routability.

A `worker.list` row (`client.listWorkers()`) carries:

| Field          | Value                                                                                                 |
|----------------|-------------------------------------------------------------------------------------------------------|
| `workerId`     | The id the Worker registered with                                                                     |
| `deviceIds`    | The devices it declared                                                                               |
| `state`        | Registry state, `DISCOVERED` for a persisted Worker that has not reconnected since the Kernel started |
| `healthState`  | `UNKNOWN`, `HEALTHY`, `SICK` or `DEAD` from the [health monitor](#healthmonitor)                      |
| `rpcKey`       | The Worker's RPC public key, only for a caller allowed `workers: read` on that Worker                 |
| `deviceFamily` | The contract's `metadata.deviceFamily`, `null` until the Worker has reached `READY` once              |
| `brand`        | The contract's `metadata.brand` as declared, `null` until the Worker has reached `READY` once         |

`deviceFamily` and `brand` are kept across a Kernel restart (the contract is persisted when the Worker turns `READY`), so a
recovered Worker keeps its RBAC name (`family/brand/worker`) and its row while it is not yet routable.

**State machine** (constants in [`lib/modules/worker-registry/states.js`](lib/modules/worker-registry/states.js)):
```text
UNREGISTERED → DISCOVERED → IDENTITY_SAVED → READY → TERMINATED
```

Workers progress through this lifecycle automatically as Kernel pulls their identity and capabilities over DHT, though the live path
is shorter than the table suggests: a Worker discovered over DHT is registered straight into `IDENTITY_SAVED` and then `READY`.
`DISCOVERED` is what a persisted Worker reloads into on `recover()` while it waits to reconnect. `UNREGISTERED` and `TERMINATED` are
declared in the transition table but never assigned at runtime — `terminate()` deletes the Worker's registry entry outright.

### Device metadata

A Worker declares the shape of its devices' metadata and each device's values, and the Kernel keeps them by `deviceId`
next to the device's routing entry. The Kernel gives no section or field a meaning: what a site places devices by
(container, PDU, socket, rack, row) is the site's to declare, so nothing about one site's layout is built into the Kernel.
In `mdk.yaml` the schema is the Worker's `config.metadata` and the values are each device's `metadata`:

```yaml
config:
  metadata:
    container: { type: string, required: true }
    socket: { type: number }
  devices:
    - id: miner-1-1-1
      opts: { host: 10.0.0.11 }
      metadata: { container: container-1, socket: 1 }
```

A schema maps names to fields, and a field is `{ type, required? }` with `type` one of `string`, `number` or `boolean`.
To group fields, a name can hold a section instead, a mapping of fields one level down
(`pdu: { id: { type: string } }`, valued as `pdu: { id: pdu-1 }`, queried as `metadata.pdu.id`). An entry whose `type` is a
string is a field, and any other mapping is a section. Names are letters, digits, `_` and `-`. The Worker reports both in `identity.response`
(`metadataSchema`, and `metadata` on each device). On registration and on each identity refresh the Kernel checks every
device's values against the schema. Metadata that fails (a malformed schema, an undeclared section or field, a value of the
wrong type or a missing required field) is not stored: the store keeps what it held, the Worker registers, and its devices
stay routable, and `registerWorker` reports the reason as `metadataError`. A store write that fails is logged under
`mdk:kernel:discovery`, and the registration stands. `DeviceMetadataStore` ([`device-metadata/store.js`](lib/modules/device-metadata/store.js))
keeps each Worker's schema and values by `workerId` in its own `kernel-device-metadata` store, so a query answers after a
restart before the Worker reconnects, and the periodic identity refresh picks up a device that moved. A query reads each
device's metadata from the Worker the registry routes it to, so a device two Workers report shows its owner's values.
`worker.terminate` drops the Worker's metadata with its registration, and `worker.list` reports the `metadataSchema` a
Worker declared.

`device.query` reads it, as `{ query?, fields?, limit? }` over every device as `{ deviceId, workerId, metadata }`:

| Field    | Type     | Meaning                                                                                       |
| -------- | -------- | --------------------------------------------------------------------------------------------- |
| `query`  | `object` | A mingo filter, e.g. `{ 'metadata.container': 'container-1' }`; the same operators as `action.query` |
| `fields` | `object` | A mingo projection (`0`/`1` per path); `deviceId` is always kept                              |
| `limit`  | `number` | At most this many devices, `1` to `10000` (the default)                                       |

The answer is `{ devices }` in `deviceId` order, holding only the devices the caller may `devices: read`. Those ids are
what a caller then reads or commands with the device actions (`telemetry.pull`, `command.request`), so acting on every
miner in a container is a query followed by a command per device.

### `CommandDispatcher`

Validates incoming command envelopes, resolves the owning Worker from the registry — by `deviceId` for `device` scope, by `workerId` for
`worker` and `rack` scope — checks that the command exists in the Worker's declared capabilities and that its params pass the contract's
`params` rules, then enqueues via the state machine. A target that declares no commands accepts none
(`ERR_COMMAND_NOT_IN_CAPABILITIES`), and params are checked with the same rules the Worker applies (`ERR_PARAM_REQUIRED`,
`ERR_PARAM_TYPE`, `ERR_PARAM_ENUM`, `ERR_PARAM_RANGE`), so a refused write is `REJECTED` before it is queued.
[Command control](#command-control) covers how scopes and targets are handled.

### Write-command log

Every `command.request` is recorded in the Kernel store, accepted or not: an `attempt` entry with the caller (its token's
subject, else its transport key, and the roles `spec.rbac` binds to it; `requesterId` for in-process callers), the app it came
`via` when an app acted for an operator or served a service account (`caller` is then the operator or the account, and `via` the
app's subject and roles), the `approvedBy` a served service account reported (`{ key, reportedBy }`: the approver as reported,
and the account that reported it; never checked), the command, its target (`scope`, `deviceId`, `workerId`, `targets`), its params with secret-looking fields replaced by `[REDACTED]`, the
outcome (`QUEUED` or `REJECTED`) and the error. A request `spec.rbac` refuses (`ERR_KERNEL_ACTION_FORBIDDEN`) is recorded too.
A `command.request-batch` is recorded as one `command.request` attempt per listed device, a batch `spec.rbac` refuses included.
Each accepted command adds a `settled` entry with its terminal state. Entries are kept for `kernel.commandLogTtlMs` (default 30
days) and read newest first with the `command.log` action, which needs `commands: read`
(`mdkClient.getCommandLog({ start, end, limit })`, `limit` up to 1000, default 100).

### `CommandStateMachine`

Tracks every command's full execution lifecycle, backed by a Write-Ahead Log (WAL) in Hyperbee. The guarantee that matters is on the
outbound side: a command's RPC to its Worker is issued only after the `DISPATCHED` and `EXECUTING` transitions have been appended to
the WAL, so a crash mid-flight leaves a durable record of what was in progress. A command that was sent but got no response may already
have run on the device, so Kernel never re-sends it: a send that times out or errors settles the command as `TIMEOUT` with
`ERR_COMMAND_UNCONFIRMED`, and the caller reconciles by reading the device state back. On restart, `recover()` sweeps the whole WAL: in-flight
commands settle the same way, `QUEUED` commands are restored, and terminal entries older than `kernel.commandResultTtlMs` (default 24 h)
are logically deleted from the current database view; the same pruning runs at most hourly while new commands arrive. These deletes
do not reclaim historical Hypercore blocks, so the result TTL is not a physical disk-space limit. `recover()` never calls `_dispatch`, so a
restored `QUEUED` command waits for a caller to drive it.

A command reports three result levels, and success at one level never stands in for the next:

1. **Accepted**: `command.request` answers `{ commandId, status: 'QUEUED' }`. Nothing has reached the device yet.
2. **Terminal**: `command.status` answers `SUCCESS`, `FAILED` or `TIMEOUT` once the Worker replies or the send goes unconfirmed. It stays
   readable for `commandResultTtlMs`.
3. **Device verified**: `command.status` carries `verification`. When the command's contract entry declares `verify`, Kernel reads the named
   telemetry back through the Worker every `kernel.commandVerifyIntervalMs` (default 5 s), starting one interval after `SUCCESS` or
   `TIMEOUT`, until it equals the requested param (`VERIFIED`) or `withinMs` passes (`UNVERIFIED`). It is `PENDING` while Kernel reads,
   `NOT_DECLARED` when the contract has no `verify`, and `null` for `FAILED` and in-flight commands. A Kernel restart settles `PENDING` as
   `UNVERIFIED`.

**State machine:**
```text
QUEUED → DISPATCHED → EXECUTING → SUCCESS
                              └→ FAILED
                              └→ TIMEOUT (sent, outcome unconfirmed; never retried)
```

### `TelemetryCollector`

Thin proxy. Routes `telemetry.pull` queries to the appropriate Worker and passes the response back to the caller. Workers own
all aggregation and storage — Kernel persists no telemetry at all. (It does hold an in-process subscriber list for callback fan-out,
so it is not literally stateless, but nothing it keeps survives the process; subscribers see live pulls only, never a polling
Worker's own sweeps.)

**Supported query types:** `metrics`, `list`, `count`, `logs`, `logs_multi`, `historical_logs`, `settings`, `config`,
`thing_config`, `stats`, `ext_data`, and the Worker-level `snapshot` and `aggregate`: a `telemetry.pull` with no
`deviceId` and `query.workers` fans out to each listed Worker and merges the answers (`devices` by id, aggregate
accumulators op by op) without ever seeing a raw metric; an aggregate no Worker answered has empty `ops`. Any other
type sent with `query.workers` and no `deviceId` runs on each listed Worker with no device addressed and comes back
per Worker, `{ workers: { [workerId]: payload }, errors? }`, as the Worker answered it (`client.pullWorkerQuery`).
Both forms are authorized as `devices: read` on every device of each listed Worker. `query.workers` holds at most
1000 distinct Worker ids of up to 256 characters each; a longer, repeated or malformed list is refused before
authorization with the protocol's [`ERR_PAYLOAD_WORKER_*`](../protocol/README.md#errors) errors. In both, a Worker that cannot answer is
reported under `errors[workerId]` while the others are merged or listed as usual: `ERR_WORKER_NOT_FOUND`,
`ERR_WORKER_NOT_ROUTABLE` (no channel, not `READY`, or `SICK`/`DEAD`: a fleet read skips a sick Worker that a
[per-device read](#per-device-reads) still asks), `ERR_WORKER_UNREACHABLE` (the send failed or timed out), the Worker's
own refusal (a bare `{ error }` reply, or an `error` in its payload, both kept as the Worker wrote them), or
`ERR_WORKER_RESPONSE_INVALID` for a reply with neither a payload nor a string `error`. `errors` is omitted when there are none.

#### Per-device reads

A `telemetry.pull` or `state.pull` for one device answers the Worker's payload, or `{ error }` when there is nothing to
read. A `SICK` or `DEAD` Worker is still asked.

| Case                                 | Answer                                                     |
| ------------------------------------ | ---------------------------------------------------------- |
| No registered Worker owns the device | [`{ error: 'ERR_DEVICE_NOT_FOUND' }`](#errors) |
| Its Worker has not reconnected since the Kernel started, or never will (a [stale binding](#worker-bindings)) | [`{ error: 'ERR_WORKER_NOT_ROUTABLE' }`](#errors) |
| The send fails, or times out (the Kernel's 30 s; a client on the default 30 s gives up first and throws [`ERR_MDK_REQUEST_TIMEOUT`](../client/README.md#errors)) | [`{ error: 'ERR_WORKER_UNREACHABLE' }`](#errors) |
| The Worker refuses the Kernel before dispatch | The Worker's `{ error }`, for example [`ERR_WORKER_CALLER_NOT_ALLOWED`](../mdk-worker/README.md#errors) |
| The Worker answers, but the device or query fails | The Worker's payload, `{ deviceId, error, timestamp }`, for example [`ERR_DEVICE_UNAVAILABLE`](../mdk-worker/README.md#errors) |

### `Scheduler`

System metronome. Runs non-overlapping interval jobs for telemetry pulls, health pings, and state pulls. Jobs are idempotent
— safe to restart with no state.

| Job              | Default  | Operation                                                               |
| ---------------- | -------- | ----------------------------------------------------------------------- |
| `telemetry.pull` | 10000 ms | Pulls telemetry over HRPC from ready Workers whose contract has no `telemetryPollIntervalMs`; a Worker that sweeps its own devices is not polled twice |
| `health.ping`    | 5000 ms  | Checks that each ready Worker process answers HRPC; it does not contact devices |
| `state.pull`     | 5000 ms  | Refreshes Worker identity and device lists when DHT discovery is active |

Configure all three intervals with `createKernel({ cadences: { telemetryPullMs, healthPingMs, statePullMs } })`. The higher-level
`getKernel()` API exposes `telemetryPullMs`, `healthPingMs` and `statePullMs` as flat options. These cadences affect scheduled HRPC calls
after discovery; they do not change DHT discovery traffic.

### `HealthMonitor`

Ping-based checker for the Worker process, not for the devices behind it. Sends `health.ping` to every `READY` Worker on the
`healthPingMs` cadence with a 3 s timeout; the Worker answers from memory with a constant `OK` and performs no device I/O. A miss
marks the Worker `SICK`, `healthFailureThreshold` misses in a row (default 3) mark it `DEAD`, and one reply restores `HEALTHY`. The
only effect of `SICK` and `DEAD` is routing: `isRoutable()` returns false, so command dispatch is refused and fleet reads skip the
Worker, while the registry state stays `READY` and [telemetry pulls](#per-device-reads) continue. A `READY` and `HEALTHY`
Worker says nothing about whether its devices are reachable; that is reported per device in its
[`health` telemetry channel](../mdk-worker/README.md#device-health-channel).

**State machine per Worker:**
```text
UNKNOWN → HEALTHY → SICK → DEAD
                ↑___________|  (reconnect)
```

### `ActionManager`

Handles the write-action approval lifecycle at the Kernel layer. Methods are invoked via MDK protocol envelopes (`action.push`,
`action.vote`, `action.cancel-batch`, and related query actions) rather than direct RPC handlers.

- `pushAction()` / `pushActionsBatch()` — stage an action, resolve targets via `ActionCaller`, record votes required
- Vote counting against `ACTION_NEG_VOTES_THRESHOLD`; delegates to Workers once the configured positive vote threshold is met
- Wraps `@tetherto/svc-facs-action-approver` behind MDK protocol envelopes
- Keeps, per action, the identities `spec.rbac` allowed to push or approve it (store `kernel-action-authz`), and checks them again
  against the policy in force when the action executes. The records go when it executes, and when the approver holds a canceled or
  voted-down action in `done`; start drops those of every action already in `done`, such as records a crash left
- `action.get`, `action.get-batch` and `action.query` return a copy of each record with secret-looking `params` fields
  (`password`, `secret`, `token`, `apiKey`, `privateKey`, `credentials`, and similar) replaced by `[REDACTED]`; the stored
  copy the approver executes is unchanged

### `ActionCaller`

Resolves a staged action into per-Worker write calls via `getWriteCalls(query, action, params)`, asking every ready Worker with a
device family; `ActionManager` then applies the caller's `spec.rbac` device rule to the calls that come back. Returns the targets
map, the device families those calls reach, and per-Worker call payloads that `ActionManager` passes to the action approver.

A Worker's `write.calls.response` is schema-checked (at most `LIMITS.writeCalls` calls, `reqVotes` an integer from 1 to
`LIMITS.reqVotes`). Only calls for devices that Worker owns are kept; a rack action keeps only the call for the rack id the
Kernel asked about.

Once an action clears its vote threshold, the approver calls back into `callTargets()`, which re-checks device ownership,
builds a `command.request` envelope and hands it to `CommandDispatcher` — the same path a direct write takes. Approval gates which writes
execute; it does not give them a
separate execution route.

[Approval-gated writes](../../../docs/concepts/control-plane.md#approval-gated-writes) carry the cross-layer flow.
Use the [write-actions how-to](../../../docs/guides/gateway/write-actions.md) to submit and approve actions from a Gateway
consumer.

## Transports

### HRPC (Hyperswarm RPC)

The only client transport: encrypted Noise connections over the Hyperswarm DHT, addressed by Kernel's public key. Kernel is the
**passive listener** — the caller always initiates the connection.

How the caller obtains that key depends on where it runs:

- **Same host (zero-config default)**: `getKernel()` writes Kernel's HRPC public key as hex to a well-known key file
  (`~/.mdk/.kernel-key`) after start, and the caller reads it from there automatically. The file is not deleted on
  shutdown, and the key stays stable across restarts because the RPC seed is persisted in Kernel's conf store rather than
  regenerated. Override the path with `opts.keyFile`, or pass `keyFile: false` to disable publishing
- **Remote or multi-host**: share the key from `kernel.getPublicKey()` with the caller out-of-band

### Caller admission and authorization

Two checks, both fail-closed, run on every request.

**Admission** decides who may connect. Only public keys on the allowlist may connect; an **empty allowlist admits
nobody**. The firewall rejects unknown keys at connect time, and every request is re-checked, so `revokeKey()` takes
effect on connections that are already open (`ERR_KERNEL_CALLER_NOT_ALLOWED`).

```js
createKernel({ auth: { allowlist: ['<gateway-pubkey-hex>', '<app-runtime-pubkey-hex>'] } })
kernel.allowKey('<mcp-pubkey-hex>')   // at runtime, after init()
```

> [!NOTE]
> The allowlist option has one name per start call. `createKernel()` in this package reads `auth.allowlist`.
> [`getKernel()`](../mdk/README.md#getkernelopts--promisekernelmanager) in `@tetherto/mdk-core` reads `hrpc.allowlist`.
> Both set this same list, and an entry has the same shape in each.

**Authorization** decides what an admitted caller may do. Every request but sign-in (`auth.*`) carries an access token in
`envelope.auth`, issued by this Kernel's [token issuer](../identity/README.md). A service account's token is bound to the
transport key that signed in, so it is refused from any other key. `KernelAuthorizer` verifies the token, then evaluates
its identity against the `spec.rbac` in force as the action's resource and verb (the `KERNEL_ACTIONS` table in
[`@tetherto/mdk-rbac`](../rbac/README.md#vocabulary)), once per instance the request touches:

| Request                             | Checked as                                                  |
| ----------------------------------- | ----------------------------------------------------------- |
| A device action (`telemetry.pull`, `state.pull`, `device.capabilities`, `command.request`) | `devices` on `family/brand/worker/device` |
| `command.request` scoped to a `worker` or `rack` | `devices: write` on every device the Worker owns                         |
| `telemetry.pull` listing `workers` (for example `pullSnapshot`, `pullAggregate`, `pullWorkerQuery`) | `devices: read` on every device of each listed Worker |
| `command.request-batch`            | `devices: write` on every listed device; one refused device refuses the batch |
| `command.status`, `command.cancel` | `devices` on the command's target |
| `command.status-batch`             | `devices: read` on every listed command's target                           |
| `worker.list`                      | `workers: list`, with no instance; each row's `rpcKey` needs `workers: read` on `family/brand/worker` |
| `worker.terminate`                 | `workers: delete` on `family/brand/worker`                                 |
| `action.push`, `action.push-batch` | `actions: write`, then `devices: write` on every device the push resolves to; one refused device refuses the push |
| `command.log`                      | `commands: read`                                                           |
| `device.query` | A `devices: read` rule, scoped or not, to query at all; then `devices: read` on each device it would return, where one refused device is left out, never refusing the query |
| Any other action                   | Its resource and verb, with no instance |

The family is the Worker contract's `metadata.deviceFamily` and the brand its `metadata.brand` as a slug (`Antminer`
becomes `antminer`). A device that is unknown, or whose Worker is not ready, has no name, so a rule scoped by
`resourceNames` never matches it. The token's identity also replaces self-asserted identity: `command.request` records
its subject as `requesterId`, and a caller votes, pushes and cancels as its subject unless a rule grants it
`actions: delegate` (an app voting for the user it authenticated). Each decision is emitted as `authz-decision`
(`{ action, kind, sub, actorSub?, actorRoles?, accountSub?, accountRoles?, allowed, reason, resource, resourceName?, policyVersion }`).

The per-row `rpcKey` on `worker.list` is checked against the same rules, but separately: it emits no `authz-decision`,
and it omits the field rather than refusing the row, so a caller reading `rpcKey` off a row it may not read gets
`undefined`. An in-process call, which is not checked at all, keeps every key.

**Operators via an app.** An app serving a Gateway request sends the signed-in operator in `envelope.actor`, beside its own
token in `envelope.auth`. What it sends is never the operator's own access token, which the Gateway keeps, but that token
delegated to the app (`auth.delegate`, which the Gateway or MCP server calls before forwarding): a user token from this issuer
that lives a minute at most and names the app's service account as `azp`. The Kernel verifies it like any token, and accepts it
only when it is current, bound to no transport key, and delegated to exactly the service account whose token is in
`envelope.auth`. The operator's own access token, a service account's token, a bound one, one delegated to another app, or one
revoked since (a password change, a disabled user) is refused. A delegated token is refused everywhere else: as a caller's own
`auth` here, and at the Gateway and the MCP server, so an app that captures one cannot replay it as the operator. The operator is then evaluated exactly as the caller is, for every instance, and the request runs only when
`spec.rbac` allows both. The operator becomes the `requesterId`, the voter on pushes, votes and cancels (`payload.voter` is
ignored), and the `by` of an `rbac.apply`; the app is recorded `via`. An `actor` without `auth` is refused, so an operator's
token never stands in for the app's.

**Service accounts via an app.** An app serving a service account's request (an agent calling an app route through the MCP
server or the Gateway) sends that account's token, delegated to the app (`auth.delegate`), in `envelope.account`, beside its own in `envelope.auth`. The Kernel
reads it on a `command.request` or `command.request-batch` only, so a read never fails over the account's token, and
verifies it there: it must be a current service account token from this issuer, bound to no transport key, and delegated to
the very app that sent `envelope.auth` (`azp`). The account's own access token is refused there, so an app never holds a token
it could replay at the Gateway or the MCP server as the account. It is never evaluated against `spec.rbac`: the app alone is authorized, so an agent whose
rules cover only app routes still writes through the app, and gains nothing the app does not hold. The account is recorded as
the `caller` in the write-command log, `via` the app, and with it the `envelope.approvedBy` it reported (the operator who
approved the write in the agent app), which is recorded only beside a verified account and dropped otherwise. The app stays
the voter on pushes, votes and cancels, the `by` of an `rbac.apply`, and the identity device writes are checked for. The account is the one whose request the app
was serving when it sent the command: the Kernel cannot tell a command the account asked for from one the app chose to send
during that request. A user's
token, the account's own (undelegated) token, one delegated to another app, a bound one, or one revoked since is refused, and so is an `account` beside an `actor`: a request is served for one
identity. An `account` without `auth` is refused like an `actor`.

A request with no token gets `ERR_KERNEL_TOKEN_REQUIRED`, a bad or foreign token `ERR_KERNEL_TOKEN_INVALID`, a bad operator
token `ERR_KERNEL_ACTOR_INVALID`, a bad service account token `ERR_KERNEL_ACCOUNT_INVALID`, and one no rule allows `ERR_KERNEL_ACTION_FORBIDDEN: <sub> may not <verb> <resource> [<name>]`
(`<operator> (via <sub>) may not ...` when the operator is the one refused). In-process calls (no transport caller) are not
checked.

Admission grants nothing beyond the connection: there are no allowlist roles, no full-access entries and no way to admit
every peer. An allowlist entry with `roles`, and `auth.allowAll` / `hrpc.allowAll`, are refused at start
(`ERR_KERNEL_CALLER_ROLES_UNSUPPORTED`, `ERR_KERNEL_ALLOW_ALL_REMOVED`), and `allowKey()` given any second argument, `[]`
and `null` included, throws `ERR_KERNEL_CALLER_ROLES_UNSUPPORTED` at runtime. `allowKey(key)` is the only form.

Which key each caller dials with, and how `@tetherto/mdk-core` admits it for you, is in
[`mdk-core`'s trust and admission](../mdk/README.md#trust-and-admission).

### Kernel → Worker

Workers are fail-closed too and admit only the Kernel's client key. Which key that is, and how each setup hands it to a
Worker, is in [`mdk-core`'s trust and admission](../mdk/README.md#trust-and-admission).

Topic discovery is fail-closed as well. Anyone who knows the topic can announce on it, so the Kernel registers only Worker RPC
keys on `discovery.workerKeys` (or added at runtime with `kernel.allowWorkerKey()`); an empty list admits nobody.
`discovery.allowAnyWorker: true` admits every topic peer; it exists for local experiments only and logs a warning at start.
`kernel.registerWorker()` and the `mdk-core` local-discovery mode hand the key in directly and skip the topic allowlist.
Identity and capability replies are validated against the protocol schemas.

### Worker bindings

The registry persists two bindings in the Kernel's store, so both survive a restart and a Worker going offline:

| Binding                | A Worker that breaks it   | Refusal                                      |
| ---------------------- | ------------------------- | -------------------------------------------- |
| `workerId` to the first RPC key it registered with | Claims the id with another key (its identity was regenerated, or another process uses the name) | [`ERR_WORKER_KEY_CONFLICT`](#errors) |
| `deviceId` to the first `workerId` that registered it | Lists a device another `workerId` owns (a Worker was renamed, or two declare one device) | [`ERR_WORKER_DEVICE_CONFLICT`](#errors) |

A refusal turns the whole Worker away, not only the conflicting device. `registerWorker()` resolves it as
`{ registered: false, error, ... }`, and the Kernel emits `worker-rejected`. Requests for the device keep resolving to the
bound Worker, which answers `ERR_WORKER_NOT_ROUTABLE` until it connects again.

A binding is released in two ways:

- The owner registers again without the device. Moving a device to another Worker, or renaming it, needs no action: once
  the old owner is back, the device is free. Until then the refusal carries `ownerPending: true`, meaning the claim comes
  from an earlier run and the owner has not registered in this one.
- `worker.terminate` of the bound `workerId` (`client.terminateWorker(workerId)`, `workers: delete` in `spec.rbac`). It
  drops that Worker's registration and its device mappings. Use it when a Worker was renamed or removed. This keeps the
  Kernel's key, users, policy history and command log, which moving the Kernel's store aside would reset.

The Kernel retries a refused Worker as soon as the Worker holding the binding registers or releases it, without waiting for
the key to be offered again, and emits `worker-admitted` when it gets in. A Worker that `mdk run` hosts is offered once, so
this retry is what admits it.

### Input limits

A request larger than `hrpc.maxEnvelopeBytes` (default 4 MiB, `MAX_ENVELOPE_BYTES` from
[`@tetherto/mdk-protocol/envelope`](../protocol/README.md)) is refused with `ERR_ENVELOPE_TOO_LARGE` before it is parsed, so
one caller cannot make the Kernel parse, validate and handle more than that. The listener has received the whole request by
then: what it receives is bounded by the transport, at just under 16 MiB a request
([request size limit](../protocol/README.md#request-size-limit)), so a limit above that changes nothing. The largest request the protocol limits allow, a
`command.request-batch` of 1000 devices with every token at its maximum, is about 160 KiB.

Every request runs `validateFull` (envelope plus per-action payload schema) before routing. Caller arrays are capped
(`LIMITS` in [`protocol/schemas.js`](../protocol/schemas.js): 1000 `targets`/`ids`, 1000 `deviceIds` or `commandIds` in a
batch, 100 `batchActionsPayload`, 50 `queries`, 256 `params`). `action.query` filters accept only plain comparison and logical operators
(`$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$and`, `$or`, `$nor`, `$not`, `$exists`, `$type`, `$size`,
`$all`, `$elemMatch`); `$regex`, `$where`, `$expr` and anything else is `ERR_QUERY_INVALID`.

Every `action.query` read is bounded. The Kernel builds each store read itself: an entry's `filter` keeps only integer
`gt`, `gte`, `lt` and `lte` action ids (timestamps), and its `opts` only `limit` (default and at most 1000) and a boolean
`reverse`; other keys are ignored. The read stops at `limit` records before the entry's `query` and the request's `suffix`
filter them, so a page can come back empty while later records match. To page, send `cursor: true` with the request:
the answer is then `{ actions, next }`, `actions` the usual one array per `type` and `next[type]` the id of the last record
that query's read reached when it stopped at `limit`, or `null` when it read to the end of its range. `next` is taken
before any filter, so it moves on even when nothing on the page matched: send the next page with `filter.gt` set to it
(`filter.lt` with `reverse`) until it is `null`. Without `cursor` the answer is the type map alone, with no sign that a
read was cut short. Without `cursor`, a query that leaves `opts.limit` to the default and gets that many records back logs a warning
(once per `type`) on the Kernel. Both maps are keyed by `type`, so a `type` may appear once in `queries`; a repeat is
`ERR_QUERIES_TYPE_DUPLICATE`.

With `groupBatch` (a boolean, or the string `'true'` or `'false'` read as one), one request expands at
most 200 distinct batches across all its queries. The Kernel counts them after each query's own read and before it reads
any batch, so a request over that is refused with `ERR_QUERY_GROUP_BATCH_TOO_MANY` without the expansion work. The action
store has no index by batch: each expansion reads the batch's 2-minute window in pages of 1000 records until the window
ends, so a busy window costs more reads but never gives part of a batch. Batches whose windows overlap share one read of
the merged span. One request reads at most 25,000 records in all,
its queries and batch expansions together; past that it is refused with `ERR_QUERY_READ_BUDGET`.

With `cursor` and `groupBatch` together, a page runs on past its `opts.limit` to the end of a batch it started, rather
than giving that batch whole on this page and again on the next. Every record it passes over on the way joins the page,
so the cursor never steps over one, and a record among them that belongs to a batch of its own pulls that batch in too,
until the page holds whole batches and nothing else moved; the batches pulled in this way count towards the 200. `next`
is then the last record the page covers, not where `limit` fell, so a batch is answered once. A page can therefore hold
more than `opts.limit` entries, and the extra reads count against the request's budget as any expansion does.

The records that join the page this way stop at the query's own `filter`: a batch running past `filter.lte` (past
`filter.gte` with `reverse`) still comes whole in its `actions`, but nothing out there is added as an entry of its own,
and no batch is pulled in by one. `next` can therefore sit outside the range the filter asked for — resume with it and
the original `filter`, and the next page comes back empty with `next` `null`.

> [!NOTE]
> The [`auth-allowlist` example](../../../examples/mvp-site/backend/auth-allowlist.example.js) shows the two-run key exchange with
> explicit admission. It starts the Gateway with `kernelKey` rather than the live Kernel, so the first run refuses the published
> Gateway key and the second admits it. Each run calls Kernel to show that admission alone grants nothing: the admitted Gateway is still
> refused until it presents an access token that `spec.rbac` allows.
> [Step 2 of the security blueprint](../../../docs/guides/security/index.md#step-2-admit-the-gateway-to-kernel) covers admitting the Gateway in
> production.

This is a transport-level check on which backend processes may connect. It says nothing about the person or agent behind a
request: [transport identity and admission](../../../docs/concepts/control-plane.md#transport-identity-and-admission) draws that
distinction.

## MDK protocol

Every message travels in the [MDK Protocol envelope](../../../docs/reference/api/protocol-messages.md#envelope), which
[`@tetherto/mdk-protocol`](../protocol/README.md) builds and validates.

**Action constants** (from [`@tetherto/mdk-protocol/actions`](../protocol/actions.js), `PROTOCOL_VERSION = '0.2.0'`):

| Constant                  | Wire value                 | Direction                   |
|---------------------------|----------------------------|-----------------------------|
| `IDENTITY_REQUEST`        | `identity.request`         | Kernel → Worker             |
| `CAPABILITY_REQUEST`      | `capability.request`       | Kernel → Worker             |
| `TELEMETRY_PULL`          | `telemetry.pull`           | Kernel → Worker (scheduled) |
| `COMMAND_REQUEST`         | `command.request`          | Kernel → Worker             |
| `HEALTH_PING`             | `health.ping`              | Kernel → Worker (scheduled) |
| `WORKER_LIST`             | `worker.list`              | Gateway → Kernel            |
| `DEVICE_CAPABILITIES`     | `device.capabilities`      | Gateway → Kernel            |
| `DEVICE_QUERY`            | `device.query`             | Gateway → Kernel            |
| `WORKER_TERMINATE`        | `worker.terminate`         | Gateway → Kernel            |
| `STATE_PULL`              | `state.pull`               | Kernel → Worker (scheduled) |
| `COMMAND_STATUS`          | `command.status`           | Gateway → Kernel            |
| `COMMAND_STATUS_RESPONSE` | `command.status.response`  | Kernel → Gateway            |
| `COMMAND_CANCEL`          | `command.cancel`           | Gateway → Kernel            |
| `COMMAND_CANCEL_RESPONSE` | `command.cancel.response`  | Kernel → Gateway            |
| `COMMAND_LOG`             | `command.log`              | Gateway → Kernel            |
| `COMMAND_REQUEST_BATCH`   | `command.request-batch`    | Gateway → Kernel            |
| `COMMAND_STATUS_BATCH`    | `command.status-batch`     | Gateway → Kernel            |
| `ACTION_PUSH`             | `action.push`              | Gateway → Kernel            |
| `ACTION_PUSH_BATCH`       | `action.push-batch`        | Gateway → Kernel            |
| `ACTION_GET`              | `action.get`               | Gateway → Kernel            |
| `ACTION_GET_BATCH`        | `action.get-batch`         | Gateway → Kernel            |
| `ACTION_QUERY`            | `action.query`             | Gateway → Kernel            |
| `ACTION_VOTE`             | `action.vote`              | Gateway → Kernel            |
| `ACTION_CANCEL_BATCH`     | `action.cancel-batch`      | Gateway → Kernel            |
| `RBAC_GET`                | `rbac.get`                 | CLI → Kernel                |
| `RBAC_APPLY`              | `rbac.apply`               | CLI → Kernel                |
| `AUTH_LOGIN`              | `auth.login`               | Gateway / CLI → Kernel      |
| `AUTH_REFRESH`            | `auth.refresh`             | Gateway / CLI / app → Kernel |
| `AUTH_TOKEN`              | `auth.token`               | App runtime / agent → Kernel |
| `AUTH_LOGOUT`             | `auth.logout`              | Gateway / CLI → Kernel      |
| `AUTH_JWKS`               | `auth.jwks`                | Gateway / MCP → Kernel      |
| `AUTH_DELEGATE`           | `auth.delegate`            | Gateway / MCP → Kernel      |
| `IDENTITY_USER_LIST`      | `identity.user.list`       | CLI → Kernel                |
| `IDENTITY_USER_UPSERT`    | `identity.user.upsert`     | CLI → Kernel                |
| `IDENTITY_USER_DELETE`    | `identity.user.delete`     | CLI → Kernel                |
| `IDENTITY_SA_LIST`        | `identity.sa.list`         | CLI → Kernel                |
| `IDENTITY_SA_UPSERT`      | `identity.sa.upsert`       | CLI → Kernel                |
| `IDENTITY_SA_DELETE`      | `identity.sa.delete`       | CLI → Kernel                |
| `IDENTITY_KEYS_ROTATE`    | `identity.keys.rotate`     | CLI → Kernel                |
| `WRITE_CALLS_REQUEST`     | `write.calls.request`      | Kernel → Worker             |
| `WRITE_CALLS_RESPONSE`    | `write.calls.response`     | Worker → Kernel             |

### Command control

Beyond the basic dispatch/result cycle, these exported constants extend the CSM with status queries, batches, cancellation, and scoped fan-out.

**`COMMAND_STATUS` / `COMMAND_STATUS_RESPONSE`**: query the state of an in-flight command, or of a settled one for `commandResultTtlMs`
after it settles. The Gateway sends `command.status` with a `commandId` (`mdkClient.getCommandStatus(commandId)`); Kernel replies with the
current CSM state (`QUEUED`, `DISPATCHED`, `EXECUTING`, `SUCCESS`, `FAILED`, or `TIMEOUT`), its `result` or `error`, and the device
`verification` described under [`CommandStateMachine`](#commandstatemachine). Routed by
[`envelope-router.js`](./lib/transport/envelope-router.js) → `dispatcher.getStatus(commandId)`.

**`COMMAND_REQUEST_BATCH` / `COMMAND_STATUS_BATCH`**: one command to a list of distinct devices (`deviceIds`, at most 1000), and the states of a list of commands in one read (`commandIds`, distinct, 1 to 1000). The Kernel admits, logs and verifies each device as its own `command.request`, so one device's rejection does not stop the others. The client's [`sendCommandBatch`](../client/README.md#sendcommandbatchdeviceids-command-params--promiseobject) and [`getCommandStatusBatch`](../client/README.md#getcommandstatusbatchcommandids--promiseobject) sections describe the replies. Routed → `dispatcher.dispatchBatch(envelope)` and `dispatcher.getStatusBatch(commandIds)`.

**`COMMAND_CANCEL` / `COMMAND_CANCEL_RESPONSE`**: attempt to cancel a command before or during execution. Cancellation succeeds only when the command is in a `QUEUED` or `DISPATCHED` state; commands already in `EXECUTING` or a terminal state return an error response. Routed → `dispatcher.cancel(commandId)`.

**`COMMAND_SCOPES`**: an object (`{ DEVICE: 'device', WORKER: 'worker', RACK: 'rack' }`) that sets the targeting resolution for a command:

| Scope    | Addresses                                       | Routed by                  |
|----------|-------------------------------------------------|----------------------------|
| `device` | A single target device                          | `deviceId` on the envelope |
| `worker` | Devices registered to a Worker                  | `workerId` in the payload  |
| `rack`   | Devices across the Workers in a rack            | `workerId` in the payload  |

The scope field is validated in [`@tetherto/mdk-protocol/schemas`](../protocol/schemas.js) against `VALID_COMMAND_SCOPES`. Both `COMMAND_SCOPES` and `VALID_COMMAND_SCOPES` are exported from [`@tetherto/mdk-protocol/actions`](../protocol/actions.js).

Kernel does not expand a scope into a device list. For `worker` and `rack` scope the caller supplies the `targets` array, and
`_resolveTarget` passes it through unchanged; for `device` scope `targets` is `null` and the envelope's `deviceId` routes the command.
Enumerating which devices a scope covers is the caller's job. A `targets` list over the protocol's limit is refused with
[`ERR_PAYLOAD_TARGETS_TOO_MANY`](../protocol/README.md#errors).

## Storage

All state is persisted in Hyperbee (append-only B-tree over Hypercore):

| Store                    | Purpose                                             |
|--------------------------|-----------------------------------------------------|
| `kernel-registry`        | Worker identities and state                         |
| `kernel-device-metadata` | Each Worker's device metadata schema and values     |
| `kernel-capabilities`    | Each Worker's contract, keyed by `workerId`         |
| `kernel-command-wal`     | Command WAL for crash recovery                      |
| `kernel-command-log`     | Every `command.request` attempt and its outcome     |
| `kernel-rbac`            | The `spec.rbac` in force and every applied version  |
| `kernel-identity`        | Users, service accounts, signing keys, and sessions |

`kernel-capabilities` holds the contract each Worker sent when it became ready. After a restart the Kernel reads it to give a
Worker that has not reconnected its `deviceFamily` and `brand`, so the Worker keeps its RBAC name and its `worker.list` row.

`ork-capabilities` is the deprecated key of the same store (`MDK-DEP-0001`). A Kernel that starts with an empty
`kernel-capabilities` copies every `ork-capabilities` entry into it and logs
`[mdk] MDK-DEP-0001: Kernel store key ork-capabilities is deprecated. Copied <n> entries to kernel-capabilities.`
It reads and writes `kernel-capabilities` only from then on and leaves `ork-capabilities` as it is, so a Kernel release that
reads the deprecated key still starts on the contracts it stored. The
[deprecations register](../../../docs/reference/releases.md#deprecations-register) gives the earliest release that can remove the
copy.

```mermaid
sequenceDiagram
  participant K as Kernel
  participant O as ork-capabilities
  participant N as kernel-capabilities
  K->>N: open at start
  alt N empty and O has entries
    K->>O: read all
    K->>N: copy (idempotent)
    K-->>K: log MDK-DEP-0001 once
  end
  Note over K,N: Reads and writes: N only.<br/>O is left as it was
```

`kernel-rbac` holds the [RBAC](../rbac/README.md) policy. `createKernel({ rbac })` (and `getKernel`) takes `spec.rbac` from
`mdk.yaml`: `init()` refuses an invalid one with `ERR_RBAC_POLICY_INVALID`, and `start()` applies it; `null` applies the empty
policy, which denies everything. Without the option the Kernel reloads the last applied policy. `rbac.apply` switches a running
Kernel to a new policy, and a refused one leaves the policy in force untouched.

`kernel-identity` holds the [token issuer](../identity/README.md). `createKernel({ serviceAccounts })` (and `getKernel`) takes the
stack's service accounts as `{ name, publicKey }`, and `start()` makes the registered set exactly that list; without the option the
registered accounts are kept. `createKernel({ identity })` sets the issuer name and token lifetimes. `auth.token` binds a service
account's tokens to the HRPC caller that signed in, unless the payload sends `bind: false`; `auth.refresh` of a bound session only
works from that caller. `kernel.verifyToken(token, { cnf })` verifies an access token the Kernel issued.

## Testing

```bash
npm test                                    # lint + unit + integration
npx brittle tests/unit/registry.test.js     # single test file
npx brittle tests/integration/csm.test.js   # integration test
```

Tests use real Corestore + `tmpdir` — no mocks for storage.

### Test helpers (`@tetherto/mdk-kernel/testing`)

`grantTestAdmin`, `grantTestToken`, `createTestAuth` and `mintToken` sign a service account in with full access, for
tests that talk to a Kernel over HRPC. They grant every permission, so they run only when `NODE_ENV=test` (every
package's `npm test` sets it) or when the process opts in with `MDK_ALLOW_TESTING=1`, for a script or benchmark that runs
outside a test runner. Otherwise they throw `ERR_KERNEL_TESTING_DISABLED`. With `NODE_ENV=production` they throw
`ERR_KERNEL_TESTING_IN_PRODUCTION`, even with the opt-in set. Never point them at a running site's store.

```bash
NODE_ENV=test node my-test.js           # a test runner that does not set NODE_ENV
MDK_ALLOW_TESTING=1 node my-script.js   # a script outside a test runner
```

## Errors

| Code                     | Fires when                              | Fix                                       |
| ------------------------ | ----------------------------------------| ------------------------------------------|
| `ERR_ACTION_INVALID`     | A write-call request's action is missing or not a string | Pass a non-empty string action name |
| `ERR_ACTION_INVALID_MISSING_ID` | An update-thing rack action omits the target record `id` in the first param  | Set `id` on the first param |
| `ERR_ACTION_INVALID_MISSING_WORKER_ID` | A rack action other than rack-reboot omits `workerId` in the first param | Set `workerId` on the first param |
| `ERR_ACTION_INVALID_QUERY_ID` | A forget-things rack action omits a string `query.id` in the first param | Provide `params[0].query.id` as a string |
| `ERR_AGGREGATE_PARTIAL_INVALID` | A Worker's aggregate partial is not a plain object, a requested op name maps to something that is not a plain object, or folding it throws; that Worker is dropped and the rest are still merged | Check that Worker's runtime version and its telemetry contract |
| `ERR_AGGREGATE_PARTIAL_MISSING` | A Worker answers an aggregate with no `partial` to fold; that Worker is dropped and the rest are still merged | Check that Worker's runtime version |
| `ERR_AGGREGATE_SPEC_INVALID` | A fleet aggregate names an unknown op, an op that cannot merge across Workers (`alerts_aggr`, `alerts_group_cnt`), an unsafe result name, or nested `objOps`/`nestedOps` that are not `{ src, op: 'sum' }`; the whole call is refused before any Worker is asked | Name only ops that merge across Workers, and keep nested ops to `sum` |
| `ERR_CANCELLED`         | A queued command is canceled before it executes | Resubmit the command if execution is still wanted |
| `ERR_CHANNEL_NO_SEND_METHOD` | The target channel exposes no usable send path (no HRPC key with an initialized RPC layer, and no `request()` function) | Use a channel created by `connect()`, or provide an in-process `request` handler |
| `ERR_CHANNEL_NOT_CONNECTED` | A send is attempted with no channel object | Establish the Worker channel before sending |
| `ERR_CHANNEL_RPC_KEY_REQUIRED` | `connect()` is called without the Worker's `rpcKey` | Pass the Worker's RPC public key to `connect()` |
| `ERR_CHANNEL_TIMEOUT`    | A Worker does not respond within the send timeout       | Confirm the Worker is reachable and healthy, or raise the timeout |
| `ERR_COMMAND_FAILED`     | A Worker returns a non-SUCCESS result carrying no error of its own | Check the Worker logs for why the command was rejected |
| `ERR_COMMAND_ID_REQUIRED` | A status or cancel request omits the `commandId`  | Supply the `commandId` returned when the command was queued |
| `ERR_COMMAND_IDS_REQUIRED` | A batch status request's `commandIds` is not an array | Pass `commandIds` as an array of the ids returned when the commands were queued |
| `ERR_COMMAND_NOT_FOUND`  | The requested `commandId` has no tracked command   | Use a `commandId` that is still tracked; a completed command may have been evicted |
| `ERR_COMMAND_NOT_IN_CAPABILITIES` | The requested command is not declared in the target Worker's capabilities | Issue a command the Worker advertises |
| `ERR_COMMAND_REQUIRED`   | A dispatched command payload omits `command` | Include the command name in the payload |
| `ERR_COMMAND_UNCONFIRMED` | A command was sent to its Worker but no response arrived (send timeout, channel error, or Kernel crash mid-flight); it may have run | Read the device state back and resubmit only if the command did not take effect; Kernel never retries it |
| `ERR_DEVICE_ID_REQUIRED` | A device-scoped command omits `deviceId` on the envelope | Set `deviceId` on the envelope |
| `ERR_DEVICE_METADATA_UNAVAILABLE` | A `device.query` reaches an envelope router built without a `DeviceMetadataStore` (in-process use only; a Kernel always has one) | Pass `deviceMetadata` in the router's deps |
| `ERR_DEVICE_NOT_FOUND`   | No registered Worker owns the given `deviceId` (a command, `telemetry.pull` or `state.pull`) | Target a `deviceId` registered by a ready Worker |
| `ERR_DEVICE_NOT_OWNED`   | A write call targets a device the named Worker no longer owns, re-checked when the action executes; returned on that call as `call.error`, not thrown | Re-resolve the device's Worker and push the action again |
| `ERR_KERNEL_ACTION_CALLS_EMPTY` | An action push resolves to no executable write calls, either for a specific Worker or across all Workers | Confirm the query matches a ready Worker whose contract declares a device family |
| `ERR_KERNEL_ACTION_FORBIDDEN` | The request's token is valid, but the action is not one the Kernel serves, or no rule in `spec.rbac` grants its identity the action's resource and verb for each instance the request touches. The message names the action or the refused instance | For an action the Kernel does not serve, send one it does. Otherwise bind the identity to a role that allows it in `mdk.yaml`, then `mdk rbac apply` |
| `ERR_KERNEL_ALLOW_ALL_REMOVED` | `auth.allowAll` or `hrpc.allowAll` is set                                  | Admit callers by key: `auth.allowlist` or `hrpc.allowlist`, `kernel.allowKey()`, or the trusted-keys dir |
| `ERR_KERNEL_WHITELIST_RENAMED` | `auth.whitelist` or `hrpc.whitelist` is set; the option was renamed | Rename the key to `auth.allowlist` or `hrpc.allowlist`; the value is unchanged |
| `ERR_KERNEL_CALLER_KEY_INVALID` | A key passed to `allowKey()` or `revokeKey()`, or an `auth.allowlist` or `hrpc.allowlist` entry, is not a 32-byte public key | Pass the key as 64 hex characters, or as a Buffer |
| `ERR_KERNEL_CALLER_NOT_ALLOWED` | A request arrives on a connection whose key was revoked after it connected, checked on every request so a revoked key stops at once. A key that was never admitted is refused at connect and does not receive this code | Add the caller's key to `auth.allowlist` or `hrpc.allowlist`, or admit it with `allowKey()` |
| `ERR_KERNEL_CALLER_ROLES_UNSUPPORTED` | An allowlist entry carries `roles`, or `allowKey()` gets any second argument, `[]` and `null` included | List the key alone; bind its token's identity to roles in `spec.rbac` |
| `ERR_KERNEL_NO_AUTHORIZER` | An HRPC caller reaches a router built without an authorizer | Route requests through a `KernelManager`, which wires its authorizer |
| `ERR_KERNEL_NO_DISCOVERY` | `registerWorker` or `allowWorkerKey()` runs on a Kernel started without discovery configured | Pass `discovery.topic` (DHT mode) or `discovery: { mode: 'local' }` before registering or admitting Workers |
| `ERR_KERNEL_NO_HRPC` | `allowKey()` is called before `init()`, or with the HRPC listener disabled | Call `init()` with HRPC enabled first |
| `ERR_KERNEL_NO_IDENTITY` | An `auth.*` or `identity.*` action reaches a listener built without a token issuer | Route identity actions through a `KernelManager`, which wires its issuer |
| `ERR_KERNEL_NO_RBAC`     | `rbac.get` or `rbac.apply` reaches a listener built without a policy store  | Route RBAC actions through a `KernelManager`, which wires its store |
| `ERR_KERNEL_NOT_INITIALIZED` | `start()`, `applyRbac()`, or `verifyToken()` is called before the Kernel is initialized | Call `init()` first |
| `ERR_KERNEL_NOT_STARTED` | `registerWorker` is called before the Kernel is started    | Start the Kernel before registering Workers |
| `ERR_KERNEL_SERVICE_ACCOUNTS_INVALID` | `ctx.serviceAccounts` is not a list           | Pass `[{ name, publicKey }]`, or omit it |
| `ERR_KERNEL_TESTING_DISABLED` | A helper from `@tetherto/mdk-kernel/testing` (`grantTestAdmin`, `grantTestToken`, `createTestAuth`, `mintToken`) runs without `NODE_ENV=test` or `MDK_ALLOW_TESTING=1` | Run the test with `NODE_ENV=test`, or set `MDK_ALLOW_TESTING=1` for a script outside a test runner; a deployment signs in with a real credential bound in `spec.rbac` |
| `ERR_KERNEL_TESTING_IN_PRODUCTION` | A helper from `@tetherto/mdk-kernel/testing` runs with `NODE_ENV=production`, whatever `MDK_ALLOW_TESTING` says | Remove the test helper from the deployment; sign in with a real credential bound in `spec.rbac` |
| `ERR_KERNEL_SHUTDOWN`    | A command is executing or dispatched when the Kernel drains for shutdown    | After the Kernel restarts, read the device state back and resubmit only if the command did not take effect |
| `ERR_KERNEL_ACCOUNT_INVALID` | On a command request, `envelope.account` fails verification: malformed, expired, revoked, not a service account's token, bound to a transport key, or not delegated to the calling app (the `ERR_IDENTITY_TOKEN_*` code follows); or it comes beside `envelope.actor` (`actor and account together`) | Delegate the service account's access token to the calling app (`auth.delegate`) and send that as the account, never the account's own token, and never beside an actor |
| `ERR_KERNEL_ACTOR_INVALID` | `envelope.actor` fails verification: malformed, expired, revoked, not a user's token, bound to a transport key, not delegated, or delegated to another service account than the caller's (the `ERR_IDENTITY_TOKEN_*` code follows) | Send the operator's token delegated to the calling app (`auth.delegate`), never their own access token; the operator signs in again if it was revoked |
| `ERR_KERNEL_TOKEN_INVALID` | `envelope.auth` fails verification: malformed, expired, signed by an unknown key, or bound to another transport key (the `ERR_IDENTITY_TOKEN_*` code follows) | Sign in again; use a token only from the caller it was issued to |
| `ERR_KERNEL_TOKEN_REQUIRED` | A request other than sign-in (`auth.*`) carries no `envelope.auth` | Sign in, and send the access token with every request (`kernelCredential` on the client) |
| `ERR_KERNEL_ALLOWLIST_INVALID` | `conf.kernel.hrpc.allowlist`, or the `auth.allowlist` option `createKernel` copies into it, is set but is not an array | Set it to an array of caller keys, or omit it |
| `ERR_PARAMS_INVALID`     | A write-call request's `params` is not an array. The protocol's [`ERR_PARAMS_INVALID`](../protocol/README.md#errors) checks a command's `params` instead | Pass `params` as an array |
| `ERR_PAYLOAD_INVALID`    | `pushActionsBatch` receives a `batchActionsPayload` that is not an array. The protocol's [`ERR_PAYLOAD_INVALID`](../protocol/README.md#errors) checks an auth or identity payload instead | Send `batchActionsPayload` as an array |
| `ERR_QUERIES_INVALID`    | `queryActions` receives a `queries` value that is not an array | Pass `queries` as an array |
| `ERR_QUERIES_TYPE_INVALID` | A query entry omits a string `type`               | Give every query entry a string `type` |
| `ERR_QUERIES_TYPE_DUPLICATE` | `queries` names one `type` in more than one entry, whose answers (and `cursor`s) would overwrite each other | Send each `type` once per request, and the others in their own requests |
| `ERR_QUERY_READ_BUDGET` | One `action.query` request would read more than 25,000 records across its queries and `groupBatch` window pages | Lower `opts.limit`, narrow `filter`, send fewer queries, or leave out `groupBatch` and page with `cursor` |
| `ERR_QUERY_GROUP_BATCH_TOO_MANY` | A `groupBatch` `action.query` request would expand more than 200 distinct batches across its queries; refused before any batch is read | Lower each query's `opts.limit`, narrow its `filter`, or send fewer queries |
| `ERR_QUERY_INVALID`      | A write-call `query` is not a plain object or is not a valid mingo query; or a `device.query`, or an `action.query` entry's `query` or `fields`, uses an operator outside the allowlist or a projection operator, nests deeper than 8 levels, holds more than 200 keys, or maps a projection field to a value other than `0`, `1`, `true`, or `false`; or a `device.query` `limit` is outside `1` to `10000`; or an `action.query` entry's `filter` or `opts` is not an object, or a `filter` bound is not a non-negative integer | Pass a valid mingo query object with the allowed operators, within those limits |
| `ERR_RPC_NOT_INITIALIZED` | A channel request runs before the transport's RPC layer is initialized | Initialize the Kernel transport before sending over the channel |
| `ERR_TARGETS_INVALID` | An approved action runs with `targets` that are not a plain object | Check the stored action's `targets`: it maps each Worker id to that Worker's calls |
| `ERR_UNEXPECTED_ACTION` | A Worker answers the identity or capability request with a different action; logged under `mdk:kernel:discovery`, and registration fails | Fix the Worker's reply action |
| `ERR_UNKNOWN_ACTION`     | An envelope routed in-process with no caller has an `action` with no route handler. Over HRPC the protocol check answers `ERR_ENVELOPE_ACTION_UNKNOWN` first, and an action the Kernel does not serve gets `ERR_KERNEL_ACTION_FORBIDDEN` | Send a supported action |
| `ERR_WORKERS_REQUIRED`    | A `telemetry.pull` with no `deviceId` is a `snapshot` or `aggregate` whose `query.workers` is missing or not a non-empty array of Worker id strings, or has any other or no `type` and a `query.workers` array that is empty or holds a non-string | List the Worker ids to read; a fleet read never defaults to every registered Worker |
| `ERR_WORKER_CONTRACT_INVALID` | A Worker's capability reply is missing, does not arrive within 10 seconds, or fails contract validation; `registerWorker` refuses it | Confirm the Worker is still running, and fix its `mdk-contract.json` (`mdk validate worker`) |
| `ERR_WORKER_DEVICE_CONFLICT` | A Worker lists a `deviceId` that another `workerId` owns; the whole Worker is refused | Terminate the owner (`worker.terminate`) if it was renamed or removed, or give the device another id |
| `ERR_WORKER_IDENTITY_UNAVAILABLE` | A Worker does not answer the identity request within 10 seconds, or answers without a `workerId` and device ids; `registerWorker` refuses it | Confirm the Worker is running and serves the MDK Protocol |
| `ERR_WORKER_ID_REQUIRED` | A `worker.terminate` envelope, or a Worker- or rack-scoped command, omits `workerId` | Include `workerId` in the payload |
| `ERR_WORKER_KEY_CONFLICT` | A `workerId` registered with one RPC key is claimed with another | Terminate the old registration (`worker.terminate`) if the new key is the one to keep |
| `ERR_WORKER_NOT_FOUND`   | The referenced `workerId` is not registered                                 | Register the Worker, or use a known `workerId` |
| `ERR_WORKER_NOT_ROUTABLE` | The resolved Worker is registered but not in a routable state; for a `telemetry.pull` or `state.pull`, it has not connected since the Kernel started | Wait until the Worker is ready, or release a [stale binding](#worker-bindings) |
| `ERR_WORKER_UNREACHABLE` | A `telemetry.pull` or `state.pull` send to the Worker fails or times out | Confirm the Worker is running and reachable |
| `ERR_WORKER_REGISTRATION_FAILED` | `registerWorker` fails on an unexpected error (the message is in the `mdk:kernel:discovery` debug log) | Rerun with `DEBUG=mdk:kernel:discovery` and fix the cause |
| `ERR_WORKER_RESPONSE_INVALID` | A Worker returns a response that is not an object, or a read reply with neither `payload` nor a string `error`. A device read returns it as `{ error }`; a fleet read (`snapshot`, `aggregate` or a Worker-level query) puts it under `errors[workerId]` for that Worker alone | Ensure the Worker returns a valid protocol response |
| `ERR_WRITE_CALLS_NOT_OWNED` | Every call a Worker returns for a write is dropped because it names a device that Worker does not own or, for a rack action, an id other than the one asked about; the error lands on that Worker's target | Return calls only for the Worker's own devices |

Kernel validates every inbound envelope, its payload, and a command's parameters with
[`@tetherto/mdk-protocol`](../protocol/README.md), and refuses a message that fails with the
[protocol's `ERR_ENVELOPE_*`, `ERR_PAYLOAD_*`, `ERR_PARAM_*`, and `ERR_PARAMS_INVALID` codes](../protocol/README.md#errors). Callers that go through
[`@tetherto/mdk-client`](../client/README.md) or a [`WorkerRuntimeV2`](../mdk-worker/lib/worker-runtime-v2.js) never construct
envelopes by hand, so they hit no `ERR_ENVELOPE_*` code but `ERR_ENVELOPE_TOO_LARGE`, which refuses a request over
`hrpc.maxEnvelopeBytes` before it is parsed. Because that check runs first, an HRPC caller gets the protocol's code in
place of `ERR_COMMAND_REQUIRED`, `ERR_COMMAND_ID_REQUIRED`, `ERR_COMMAND_IDS_REQUIRED`, `ERR_QUERIES_INVALID`, `ERR_PAYLOAD_INVALID`,
and, for a Worker- or rack-scoped command, `ERR_WORKER_ID_REQUIRED`; those rows are seen mostly in-process.

`init()` and `applyRbac()` (the `rbac.apply` action) refuse a `spec.rbac` that fails validation with the
[RBAC package's `ERR_RBAC_POLICY_INVALID`](../rbac/README.md#errors), and keep the policy in force.

## Directory layout

```text
kernel/
├── index.js                  # Exports: KernelManager, createKernel
├── setup-config.sh           # Copies config/*.example to real config files
├── config/
│   └── kernel.json.example   # Config template: HRPC allowlist (empty = nobody), discovery topic/workerKeys/allowAnyWorker, cadences
├── lib/
│   ├── kernel.manager.js     # KernelManager (EventEmitter) — lifecycle orchestration
│   ├── dht-port.js           # @tetherto/mdk-kernel/dht: re-export of @tetherto/mdk-protocol/dht
│   ├── testing.js            # @tetherto/mdk-kernel/testing: service-account sign-in for tests over HRPC (tests only: grants full access; needs NODE_ENV=test or MDK_ALLOW_TESTING=1)
│   ├── protocol/             # Re-exports of @tetherto/mdk-protocol (actions, envelope, params, schemas)
│   ├── modules/
│   │   ├── worker-registry/  # WorkerRegistry + states
│   │   ├── device-metadata/  # DeviceMetadataStore and device.query; schema and value checks from @tetherto/mdk-protocol
│   │   ├── command-dispatcher/
│   │   ├── command-state-machine/  # CSM + WAL + recovery
│   │   ├── command-log/      # Append-only log of every command.request and its outcome
│   │   ├── action-manager/   # ActionManager, caller-proxy, query guard, secret redaction
│   │   ├── action-caller/    # ActionCaller — resolve write calls
│   │   ├── telemetry-collector/
│   │   ├── scheduler/
│   │   └── health-monitor/
│   ├── transport/
│   │   ├── hrpc-listener.js  # Hyperswarm RPC server
│   │   ├── caller-auth.js    # Caller admission: which transport keys may connect
│   │   ├── authorizer.js     # KernelAuthorizer: access token and spec.rbac check on every request
│   │   ├── envelope-router.js # Routes client envelopes to modules
│   │   └── worker-channel.js # RPC channel to a discovered Worker
│   ├── discovery/
│   │   └── dht-listener.js   # Hyperswarm DHT presence detection
│   └── storage/
│       ├── wal.js            # Write-Ahead Log
│       └── stores.js         # Hyperbee stores (registry, capabilities, WAL, action approver)
└── tests/
    ├── fixtures/             # Test plugins and repro Kernel/Worker scripts
    ├── helpers/              # Fake authorizer
    ├── unit/                 # One suite per module
    └── integration/          # Against a real Hyperbee store and HyperDHT
```

## Next steps

- [Start Kernel and wire it to the Gateway](../../../docs/guides/gateway/run.md)
- [Secure the site](../../../docs/guides/security/index.md): the allowlist in production, end to end
- Understand [which layer owns what, and how a request reaches a device](../../../docs/concepts/control-plane.md)
- Learn how [Workers register devices and expose capabilities](../../workers/README.md), and how
  [Kernel discovers them](../../workers/docs/architecture.md#discovery-model)
- Follow the [write-action approval flow (UI → Gateway → Kernel)](../../../docs/guides/gateway/write-actions.md)
- Choose a [deployment shape](../../../docs/concepts/deployment-topologies.md)
- Review the [full MDK architectural model](../../../docs/concepts/architecture.md)

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
