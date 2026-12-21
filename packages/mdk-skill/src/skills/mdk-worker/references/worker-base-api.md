# Worker base API — `@tetherto/mdk-worker`

Load this when hosting a plugin, debugging envelope dispatch, or deciding what
belongs in the plugin vs the caller. Two Worker Plugin shapes exist side by
side: the module-exporting shape below, hosted on `WorkerRuntime`, and the
directory-loaded shape (see [Directory-loaded plugins](#directory-loaded-plugins-workerruntimev2)
below), hosted on `WorkerRuntimeV2` — the shape `mdk create worker` scaffolds
today. Source: [`backend/core/mdk-worker/lib/worker-runtime.js`](../../../../../../backend/core/mdk-worker/lib/worker-runtime.js),
[`lib/worker-runtime-v2.js`](../../../../../../backend/core/mdk-worker/lib/worker-runtime-v2.js), and
[`lib/plugin-loader.js`](../../../../../../backend/core/mdk-worker/lib/plugin-loader.js);
package entry [`backend/core/mdk-worker/index.js`](../../../../../../backend/core/mdk-worker/index.js) exports
`{ WorkerRuntime, WorkerRuntimeV2, loadPlugin, loadContract, createInstance, createModuleContext }`.

## The plugin contract (`loadPlugin`)

A Worker Plugin is `{ contract, dir, connect, disconnect? }`:

- `contract` — the parsed `mdk-contract.json`.
- `dir` — `__dirname` of the plugin; handler paths resolve against it.
- `connect(config, { deviceId }) => device` — build (and probe) one device
  client. Throwing here holds the device `offline` without failing the boot.
- `disconnect(device, { deviceId })` — optional; close sockets etc.

`loadPlugin` **eagerly requires every handler** declared under
`capabilities.telemetry` and `capabilities.commands` — a missing file,
non-function export, missing `handler` field, or duplicate name aborts with
`ERR_PLUGIN_HANDLER_NOT_FOUND` / `ERR_PLUGIN_HANDLER_NOT_FUNCTION` /
`ERR_PLUGIN_HANDLER_MISSING` / `ERR_PLUGIN_DUPLICATE_NAME`. Nothing loads
lazily at request time. It returns
`{ contract, publishedContract, handlers, connect, disconnect }` where
`publishedContract` has all `handler` paths stripped (that copy is what
`capability.response` sends).

## Handler signature

Telemetry and command handlers are identical in shape:

```js
module.exports = async (ctx, params) => result
```

`ctx` is frozen per device: `{ deviceId, device, config, services }`.
`device` is whatever `connect()` returned; `services` is `null` unless the
caller injected store services. Handlers never see envelopes or
transport — the runtime wraps their return value (or thrown error) into the
response envelope.

## `new WorkerRuntime(plugin, opts)`

| Option | Required | Meaning |
| --- | --- | --- |
| `workerId` | yes | Identity string; [`ERR_WORKER_ID_REQUIRED`](../../../../../../backend/core/mdk-worker/README.md#errors) otherwise |
| `devices` | yes* | `[{ deviceId, config? }]`; duplicates/missing ids throw. *`allowEmptyDevices: true` permits a device-less provisioning-first boot |
| `kernelTopic` | no | Hex string or Buffer; when set, the runtime announces on this DHT topic |
| `store` | no | Persistent store (Hyperbee-style) for the DHT/RPC seeds → stable public key across restarts; without it keys are random per boot |
| `storeDir` | no | Directory for file-backed DHT/RPC seeds (same stability as `store`, for hosts that do not own a Hyperbee). Ignored when `store` is set |
| `config` | no | The per-instance block from `mdk.yaml` `spec.workers[].config`. A directory-loaded plugin ([`WorkerRuntimeV2`](#directory-loaded-plugins-workerruntimev2)) reads it as `device.config`; a [`WorkerRuntime`](#handler-signature) plugin never sees it, since its `ctx.config` is the device's own `devices[].config`. The runtime reads its own keys from it (`telemetryPollIntervalMs`, `aggregateCacheTtlMs`, `telemetryRetention`, `telemetryArchive`) ahead of the contract's |
| `telemetryStoreDir` | yes* | Where the telemetry collector keeps its series. *Only when the collector is on and `store` is unset; without any of `store`, `telemetryStoreDir` or `storeDir` the constructor throws [`ERR_TELEMETRY_STORE_REQUIRED`](../../../../../../backend/core/mdk-worker/README.md#errors). Defaults to `<storeDir>/telemetry` |
| `telemetryArchiveDir` | no | Where `telemetryArchive` writes its NDJSON day files. Defaults to `<telemetryStoreDir>-archive` or `<storeDir>/telemetry-archive`; with none of them the constructor throws [`ERR_TELEMETRY_ARCHIVE_DIR_REQUIRED`](../../../../../../backend/core/mdk-worker/README.md#errors) |
| `allowedKeys` | yes* | Hex strings or Buffers naming the RPC callers the runtime accepts, normally `[kernel.getClientPublicKey()]`; `start()` throws [`ERR_WORKER_ALLOWED_KEYS_REQUIRED`](../../../../../../backend/core/mdk-worker/README.md#errors) when empty. *Or `allowAll` |
| `allowAll` | no | `true` accepts any caller and logs a warning at `start()`; local development only |
| `services` | no | Store services, such as the logs, settings, stats, and comments services from [`@tetherto/mdk-worker/kit`](../../../../../../backend/core/mdk-worker/lib/kit/index.js). Served as built-ins ahead of plugin handlers and exposed to handlers as `ctx.services` |
| `bootstrap` | no | Custom DHT bootstrap nodes: a private network's list, or `hyperdht/testnet` in hermetic tests |
| `dhtHost` | no | Interface the DHT node binds, such as `127.0.0.1` for a same-machine private network |

One runtime hosts N same-type devices behind one HRPC channel. The device
list is fixed at construction.

## Lifecycle

- `await start()` — opens device contexts (`connect` per device; failures →
  `offline`), starts the HRPC server responding on the `'mdk'` method, and —
  if `kernelTopic` is set — joins the topic in server mode, writing its public
  key to each incoming connection and re-announcing every 30 s. Returns
  `{ publicKey }`.
- `await stop()` — tears down swarm/RPC/DHT and calls `disconnect` per online
  device.
- `getPublicKey()` — HRPC public key (null before `start`).
- `getDeviceContext(deviceId)` — the frozen ctx of an *online* device, for the
  process that owns the runtime (e.g. a sampler loop); null while offline. On
  `WorkerRuntimeV2` this returns `{ deviceId, config, services }` with no
  `device` key — see [below](#directory-loaded-plugins-workerruntimev2).
- `await handleRequest(envelope)` — the entire protocol surface; usable
  directly in-process for tests (no `start()` needed for identity/capability;
  device-touching actions need contexts opened by `start()`).

## Directory-loaded plugins (`WorkerRuntimeV2`)

A directory-loaded Worker Plugin exports no module of its own: the package
ships only `mdk-contract.json` at its root plus the handler files it declares
under `src/`. There is no `plugin/index.js` and no `connect()`/`disconnect()`.
`new WorkerRuntimeV2(dir, opts)` takes the package's directory in place of a
plugin object — it calls `loadContract(dir)` internally to resolve the
contract and every handler path, then builds one plugin instance per
configured device via `createInstance({ dir, entries, device })` when each
device's context opens.

- **Handler signature**: `async (params) => result` — no `ctx` argument.
  Handlers instead `require('@tetherto/mdk-worker/device')`, an ambient module
  giving `{ id, opts, env, config, logger }` for the device the handler is
  currently bound to. `opts` is that device's own connection config (the
  `config` entry from `opts.devices` at construction); `env` and `config` are
  the plugin-wide blocks passed as `opts.env`/`opts.config` to the runtime.
- **Isolation**: `WorkerRuntimeV2` loads the package's files into a private
  module registry per device, so a client module that binds to the ambient
  device at load time already gets one instance per device with no explicit
  per-device construction, and `require('../client')` inside one device's
  handlers always resolves to that device's own instance.
- **No boot-time probe, no offline state**: every declared device reports
  `online` as soon as `runtime.start()` returns. An unreachable device
  surfaces as an error inside the telemetry payload for the channel that
  touched the network (or `status: 'FAILED'` for a command), not as
  `ERR_DEVICE_UNAVAILABLE`.
- **No `disconnect()`**: whatever a handler module opens at load time (a
  socket, a file handle) lives until the process exits; nothing closes it
  automatically.
- **Builtin `health` channel**: every plugin answers
  `telemetry.pull { query: { type: 'health' } }` automatically — `{ reachable,
  lastSuccessAt, lastError, lastErrorAt }` from the addressed device's last
  metrics poll (never `env`, `opts` or `config`) — unless the contract itself
  declares a `health` channel, which always wins and should answer the same
  fields.
- **Per-sweep read memo**: `require('@tetherto/mdk-worker/sweep-memo')()`,
  called in the plugin's own module, returns `sweep(params, name, read)`. It
  memoizes `read` on the identity of the `params` object the runtime passes,
  which is shared by every handler of one poll sweep and fresh for every other
  read, so channels of a device share one device call per sweep and a later
  pull re-reads.

`loadContract(dir)` and `createInstance({ dir, entries, device })` are also
usable directly, without a runtime, for contract-level tests — see
[`local-testing.md`](./local-testing.md).

## Envelope dispatch (`handleRequest`)

| Action | Behavior |
| --- | --- |
| `identity.request` | `{ workerId, devices: [{ deviceId }] }` |
| `capability.request` | `{ contract: publishedContract }` (built-in commands merged in when services are present) |
| `telemetry.pull` | `query.type` routing — see [`../../mdk/references/protocol.md`](../../mdk/references/protocol.md). `metrics` runs every telemetry handler; a channel name runs one; `list` returns device statuses; service built-ins (`logs`, `settings`, `stats`, …) take precedence over plugin channels |
| `command.request` | Built-ins first (provisioning/store commands work for offline devices); then device must exist and be online; unknown command → [`ERR_UNKNOWN_COMMAND`](../../../../../../backend/core/mdk-worker/README.md#errors); handler success → `{ commandId, status: 'SUCCESS', result }`, throw → `{ status: 'FAILED', error }` |
| `health.ping` | `{ status: 'OK' }` |
| `state.pull` | `{ state: { <deviceId>: { status } }, deviceCount, workerId }` |
| `write.calls.request` | Answered for the commands `config.writeActions` allowlists ([write actions](../../../../../../backend/core/mdk-worker/README.md#write-actions)), or by an injected `services.actions`; otherwise `ERR_UNKNOWN_ACTION` |
| anything else | [`ERR_UNKNOWN_ACTION`](../../../../../../backend/core/mdk-worker/README.md#errors) |

Failure isolation: a handler that throws poisons only that field
(`metrics.<name> = { error }`) or that command — never the Worker. An offline
device answers `ERR_DEVICE_UNAVAILABLE`; a wrong id `ERR_DEVICE_NOT_FOUND`. A
live telemetry read of a device that runs past `telemetryTimeoutMs` (default
8000, all its handlers together; a sweep allows the longer of that and the poll
interval) answers `ERR_DEVICE_TIMEOUT: <deviceId>` for the channels it did not
fill, and marks the device unreachable only when no channel answered; the late
result is dropped. Each telemetry handler gets `{ signal }` as its last
argument: `(ctx, params, { signal })` on `WorkerRuntime`,
`(params, { signal } = {})` on `WorkerRuntimeV2`. Keep the V2 default:
`mdk validate worker --smoke` calls a handler with `params` alone. The
`AbortSignal` aborts at that limit and on `stop()`, so a handler passes it to
its own I/O, and one that keeps a cursor advances it only while the signal is
not aborted, so rows of a dropped result are read again. Command handlers have
no runtime limit, so a handler must fail on its own (with its `ERR_*` code) when
its device does not answer. A sweep and a Worker-scoped `metrics` read go device
by device unless the contract sets `telemetryConcurrency` (1..64).

## Param normalization

Legacy write paths dispatch positionally (`{ value: x }` or
`{ args: [...] }`). The runtime maps those onto your contract-declared param
names before your handler runs, so handlers only ever see named params —
provided the contract declares params accurately.

## What the runtime does NOT do

- It does not validate contracts against the JSON Schema (that's
  [`../scripts/validate-contract.mjs`](../scripts/validate-contract.mjs) and the catalog lint).
- It does not enforce param types or `min`/`max` bounds — the **Kernel's**
  dispatcher does, and only for declared bounds. In-process callers of
  `handleRequest` bypass that check (the smoke harness replicates it).
- It has no HTTP mode and no CLI — a caller process constructs it (see
  the minimal caller in [`local-testing.md`](./local-testing.md#3-standalone-protocol-check-workerruntimev2-real-envelopes-still-no-kernel)).
