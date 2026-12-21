# @tetherto/mdk-worker

`WorkerRuntime` hosts a Worker Plugin's devices behind one HRPC channel to Kernel. Every
Worker package in this monorepo (miners, containers, power meters, temperature, minerpools, …) is a directory that
`WorkerRuntimeV2` loads; [Workers](../../workers/README.md) covers the plugin side of that contract.

## What this package exports

```js
const { WorkerRuntime, WorkerRuntimeV2, loadPlugin, loadContract, validateContract, validateParams, createInstance, createModuleContext } = require('@tetherto/mdk-worker')
```

Deep imports are closed: the package reference lists [every importable subpath](../../../docs/reference/setup/packages.md#export-subpaths) from the `exports` map in
[`package.json`](./package.json), and anything outside it fails to resolve with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

- `WorkerRuntime`: starts the Hyperswarm RPC server, dispatches MDK Protocol actions to per-device handlers, and
  persists the DHT/RPC keypair. It creates `opts.storeDir` owner-only (mode `0700`) and writes any file-backed seed
  `0600`, so the Worker's identity stays readable only by its owner. With a polling contract it also runs the
  [telemetry collector](#telemetry-collector) and keeps its series under `opts.telemetryStoreDir`
- `loadPlugin`: loads a plugin object (`mdk-contract.json`, handlers, ...) from a directory
- `validateContract`: [validates a parsed contract](#contract-validation) against the vendored schema
- `validateParams`: checks command parameters against a contract's `params`. It re-exports `validateParams` from
  `@tetherto/mdk-protocol/params`, the same check the Kernel runs, so a Worker runtime and Kernel accept exactly the same payloads
- `loadContract`, `createInstance`, `createModuleContext` — the loader internals `loadPlugin` composes
- `@tetherto/mdk-worker/sweep-memo`: a factory that memoizes one device read for the length of a single
  poll sweep. Call it inside your own module, then wrap each read:

  ```js
  const sweep = require('@tetherto/mdk-worker/sweep-memo')()
  module.exports = (params) => sweep(params, 'stats', () => client.getStats())
  ```

  The runtime hands every handler of one sweep the same `params` object and every other read a fresh one, so the
  memo is keyed on that object's identity: channels of the same device share one read within a sweep, and a later
  `metrics` or channel pull asks the device again rather than answering from a cache. Call the factory in the
  plugin's own module, never in a shared one, so the memo lives in that device's private module registry. A memo
  shared between devices would hand one device another's readings. Use it when several handlers need the same
  device response but `path` cannot merge them into one contract entry.
- `WorkerRuntimeV2` is the directory-loaded runtime a new Worker package builds on, which
  [Build a third-party Worker](../../../docs/guides/workers/build-a-worker.md) walks through
- `@tetherto/mdk-worker/kit` holds the device-domain building blocks: the [device kit](#device-kit-tethertomdk-workerkit)

## Contract validation

`validateContract(contract, { dir, semantic, strict })` checks a parsed `mdk-contract.json` against the vendored
[`mdk-contract.schema.json`](./mdk-contract.schema.json) and returns `{ ok, errors, warnings }`. `ok` means no errors, and
warnings never fail a contract. Findings come back on that object rather than being thrown, unlike the loader codes under
[Errors](#errors).

A contract that stamps `"contractVersion": "1"` opts into the v1 generation and is held to its requirements as errors. A
contract without the stamp is validated as legacy: v1 strictness findings come back as warnings, so those gaps do not
prevent loading. Pass `strict: true` to hold a legacy contract to the full requirements anyway, which is what
`mdk validate worker --strict` does.

| Requirement                          | Applies to                  | Legacy contract | Stamped contract       |
| ------------------------------------ | --------------------------- | --------------- | ---------------------- |
| `contractVersion` is declared        | The contract                | Warning         | Satisfied by the stamp |
| `unit` is declared                   | Numeric telemetry metrics   | Warning         | Error                  |
| `unit` uses the canonical vocabulary | Any declared telemetry unit | Warning         | Error                  |
| `min` and `max` are declared         | Numeric command parameters  | Warning         | Error                  |

The tier is declared structurally, by `x-mdk-strict` on the schema node, so it never depends on a message's text. Everything
else the schema requires is an error at both tiers: a wrong JSON type, a missing required property, an unexpected property,
or a value outside an allowed set.

`semantic: false` runs schema conformance alone, skipping duplicate-name, parameter-bound consistency, default-range and
handler-file checks. The catalog generator uses this mode. `dir` is the package directory used to resolve handler paths
when semantic checks are enabled; without it, only the handler-file checks are skipped.

## Write actions

An [approval-gated write](../../../docs/concepts/control-plane.md#approval-gated-writes) stages only on Workers that answer
the Kernel's `write.calls.request` with calls. A `WorkerRuntimeV2` Worker answers it for the commands named in
`config.writeActions`: a map of command name to the approve votes it needs, from 1 to 10, set in the Worker's `mdk.yaml`
`spec.workers[].config` (the runtime's `opts.config`):

```yaml
spec:
  workers:
    - name: avalon
      config:
        writeActions:
          reboot: 2
```

- Each name is a command the Worker publishes. Once approved, each call runs as that command on its device, through
  the Kernel's command dispatcher.
- A push's `query` selects among the Worker's declared devices by `id` or a declared
  [`metadata.<field>`](#device-metadata). A device that still carries the deprecated `info` block also matches on
  `info.<key>`. The device config never reaches the query: `config.*` matches nothing, and `opts.*` throws
  `ERR_QUERY_PATH_FORBIDDEN`.
- Every matched device gets a call: no device-side check runs before the write is staged. A device that can't run the
  command fails when the approved call runs.
- An action not in the map answers with no calls, so the Kernel leaves the Worker out of the push without an error. The
  push fails with `ERR_KERNEL_ACTION_CALLS_EMPTY` only when no Worker answers with a call.
- A runtime given `opts.services` allowlists on its own `actions` service, the
  [write action allowlist](#write-action-allowlist), and refuses `config.writeActions` with `ERR_WRITE_ACTIONS_WITH_SERVICES`

With `writeActions` unset or empty, and no injected `actions` service, the Worker answers `write.calls.request` with
`ERR_UNKNOWN_ACTION`. The push gives that Worker no calls and lists it in `errors` as
`<workerId>: ERR_UNKNOWN_ACTION: write.calls.request`, even when another Worker stages the write.

`mdk run` passes the key from `mdk.yaml`. A stack generated with
[`startServices`](../mdk/README.md#generated-stacks) takes the same map as a Worker service's `writeActions`.

## Store services

> [!CAUTION]
> **Superseded.** Store services are the legacy thing/adapter Worker surface: `opts.services`, the built-ins in this
> section and `ctx.services` in handlers. No first-party Worker builds the `services` object: a host that injects one
> builds it itself, from the [device kit](#device-kit-tethertomdk-workerkit) services or `createWorkerInfra`, for a host still on
> `WorkerRuntime`. Build a new Worker
> as a directory-loaded package on `WorkerRuntimeV2` with no `services`, the shape
> [Build a third-party Worker](../../../docs/guides/workers/build-a-worker.md) walks through.
>
> MDK has no `WorkerRuntimeV2` equivalent yet for:
>
> - Adding or removing devices at runtime (`registerThing`, `updateThing`, `forgetThings`): a `WorkerRuntimeV2` device
>   list is fixed at construction, so a device change is a config edit and a restart
> - Store-backed history and aggregates (`logs`, `historical_logs`, `logs_multi`, `stats`) and pool `ext_data`
> - Device comments and Worker settings
>
> Kernel write actions don't need store services: a `WorkerRuntimeV2` Worker allowlists them with
> [`config.writeActions`](#write-actions).

A [`WorkerRuntime`](lib/worker-runtime.js) host can inject an `opts.services` object naming which of the store-backed
capabilities below to serve. When present, [`service-builtins.js`](lib/service-builtins.js) answers the matching
queries and commands directly from a host-managed persisted store — never from the plugin's device handlers. A
Worker Plugin that doesn't need any of this passes `services: null`; see
[Build a third-party Worker](../../../docs/guides/workers/build-a-worker.md)'s minimal reference implementation.

Each entry activates only when its named service exists on `opts.services`:

| Service      | Telemetry it activates  | Commands it activates | What it needs implemented         |
|--------------|-------------------------|-----------------------|-----------------------------------|
| `logHistory` | `logs`, `historical_logs`, `logs_multi` | — | `tailLog({thingId, ...})`, `getHistoricalLogs({thingId, ...})` |
| `settings`   | `settings` | `saveSettings` | `getSettings()`, `saveSettingsEntries(params)`        |
| `provisioning` | `thing_config`, `list`, `count`, `config` | `registerThing`, `updateThing`, `forgetThings` | `getThingConf`, `listDevices`, `listDeviceIds`, `registerThing`, `updateThing`, `forgetThings` |
| `stats`      | `stats` | — | `aggrStats(deviceIds, opts)` |
| `comments`   | — | `saveComment`, `editComment`, `deleteComment` | `saveThingComment`, `editThingComment`, `deleteThingComment` |
| `actions`    | `write.calls.request` (wired directly in `WorkerRuntime.handleRequest`, not through the builtin tables) | — | `getWriteCalls(payload)`, answering only [allowlisted actions](#write-action-allowlist) |
| `pool`       | `ext_data` (scheduler-driven pool Workers) | — | `getWrkExtData({query})`           |
| `snaps`      | used only inside the `list` builtin, for `params.status` snapshot enrichment | — | `getLast(deviceId)` |

The Kernel authorizes a telemetry pull as `devices: read` on the device the envelope addresses and does not inspect
the query, so each builtin decides what a device-addressed read returns. A builtin answers only when its service is
present. Otherwise a plugin telemetry channel of the same name answers, in the plugin's own terms and outside this
table; with no such channel, the Worker answers [`ERR_UNKNOWN_QUERY_TYPE`, or `ERR_DEVICE_ID_REQUIRED`](#errors) when no
device is addressed. Workers the MDK boots with `runtime: 'v2'` get no store services;
[`config.writeActions`](#write-actions) answers write calls without one.

| Builtin                        | A read addressed to one device returns                           |
|--------------------------------|------------------------------------------------------------------|
| `logs` and `logs_multi` (`thing-5m`), `historical_logs`, `stats`, `thing_config`, `list` | The addressed device only; `tag`, `deviceIds`, `thingId` and `query` in params cannot widen it |
| `logs` and `logs_multi` (`stat-*`, or a key in `tailLogKeys`) | The tag's shared log: for `stat-*`, the aggregate series over every device carrying the tag; for a `tailLogKeys` key, whatever its writer put there. For a tag the device lacks, `logs` is refused with [`ERR_LOG_TAG_FORBIDDEN`](#kit-errors) and `logs_multi` returns no entries |
| `thing_config` with `requestType: 'poolConfig'`  | The Worker's pool config, with secret-named fields (such as `password` or `apiKey`) redacted |
| `count`, `config`, `settings`, `ext_data`  | Worker-level facts, whichever device is addressed  |
| Not a builtin: `list` without `provisioning` (the runtime's own list) | Every device on the Worker, as `{ deviceId, status }` |

Only grant `devices: read` on a Worker's device to a caller who may see that Worker's records. Only grant
`devices: write` on a device to a caller who may read every tag's shared log on that Worker: the tag check reads the
device's current tags, and `updateThing` can add any tag.

Addressed to a device, `logs_multi` returns no error for a log it can't read, including one for a tag the device lacks;
that log adds no entries. A Worker-scoped `logs_multi` with an invalid `deviceIds` list returns `{ error }`.

These never reach plugin handlers — they are Worker infrastructure, not device translation. When `provisioning` is
active, its `list` builtin shadows the runtime's own bare `{ deviceId, status }` device list with the fuller thing
list (`{ id, code, type, tags, info, comments, address, port, ... }`) some gateways read.

> [!IMPORTANT]
> Built-in commands must be published into the contract or the Kernel dispatcher rejects them
> (`ERR_COMMAND_NOT_IN_CAPABILITIES`) before they ever reach the runtime. [`mergeBuiltinCommands`](lib/service-builtins.js)
> handles this: it deep-clones the plugin's contract and appends one entry per *active* builtin command
> (`registerThing`, `updateThing`, `forgetThings`, `saveSettings`, `saveComment`, `editComment`, `deleteComment`) —
> the source contract is never mutated, and without `services` (or with every builtin inactive) the original contract
> reference is returned unchanged.

`allowEmptyDevices` (a `WorkerRuntime` constructor option, not a service) is the usual pairing with `provisioning`:
a fresh host boots with zero devices, takes `registerThing` writes to populate the store, and picks up the
provisioned set on its next restart. See [Build a third-party Worker](../../../docs/guides/workers/build-a-worker.md)'s
troubleshooting section for the constructor-level error (`ERR_DEVICES_REQUIRED`).

A host that serves `registerThing` can take its `provisioning` service from the device kit: `DeviceProvisioningService`, or
the whole service set from [`createWorkerInfra`](#device-kit-tethertomdk-workerkit). No first-party Worker injects store
services or serves `registerThing`. The Avalon, Antspace, Bitdeer, ABB, SATEC, Schneider, Seneca and F2Pool Workers, like
the vendor-built Whatsminer, Antminer and Ocean Workers listed in
[`backend/workers/external-workers.json`](../../workers/external-workers.json), are directory-loaded packages hosted on
`WorkerRuntimeV2` with no `services`.

### Write action allowlist

The kit's [`ActionsService`](lib/kit/services/actions.service.js) is the `actions` service a host that injects
`opts.services` builds itself. [`config.writeActions`](#write-actions) builds one too, which the runtime keeps out of
`ctx.services`, so no handler can widen the operator's allowlist. It answers
`write.calls.request` only for actions on its allowlist, each with the number of votes the action needs:

```js
const { ActionsService } = require('@tetherto/mdk-worker/kit')

const actions = new ActionsService({ listDevices, validateWriteAction })
actions.allowlistActions([['reboot', 1], ['setPowerMode', 2]]) // [action, reqVotes] pairs
actions.delistActions(['setPowerMode'])                          // take actions off the allowlist
```

| Option                        | Default        | Description                                                              |
| ----------------------------- | -------------- | ------------------------------------------------------------------------ |
| `listDevices`                 | `() => []`     | Returns the Worker's devices; the push's `query` filters them            |
| `validateWriteAction`         | Accepts all    | `async (device, action, params)` check run on each matched device; one that throws drops every call from this Worker, which the push lists in its `errors` |
| `maxParallelWriteValidations` | `5`            | How many devices are validated at once                                   |

An action not on the allowlist answers with no calls, so the Kernel leaves that Worker out of the push without an error.
For an allowlisted action, each matched device that passes `validateWriteAction` becomes one call, and the reply carries
the action's `reqVotes`. A rack action (`rackActionId` set) skips the device match and `validateWriteAction` and answers
one call for that rack. Other Workers' calls go ahead whatever this Worker answers; the push fails with
`ERR_KERNEL_ACTION_CALLS_EMPTY` only when no Worker answers with a call.

## Device kit (`@tetherto/mdk-worker/kit`)

`@tetherto/mdk-worker/kit` holds the device-domain building blocks a Worker package may use. A directory-loaded Worker needs
none of them; the in-repo Workers use them for device drivers and templates.

```js
const { Miner, HttpClient, PoolService, libStats } = require('@tetherto/mdk-worker/kit')
```

| Export                              | What it is                                                  |
| ----------------------------------- | ----------------------------------------------------------- |
| `Thing`, `Miner`, `Container`, `PowerMeter`, `Sensor` | Device base classes with their action validators |
| `constants` | Device constants (statuses, power modes, log and stat keys, ...) |
| `templates.alerts`, `templates.stats` | Base alert and stats templates a Worker's own templates extend |
| `LogsService`, `LogHistoryService`, `SettingsService`, `CommentsService`, `AlertsService`, `StatsService`, `SnapsService`, `ActionsService` | Store-backed services, the implementations a host can inject as [store services](#store-services) |
| `DeviceProvisioningService` | The `provisioning` service, which writes device changes one at a time |
| `createWorkerInfra(opts)`, `THING_CONF_DEFAULTS` | Builds the store services and `DeviceProvisioningService` on one store, for the superseded [store services](#store-services) surface |
| `PoolService`, `poolUtils.constants`, `poolUtils.time` | HTTP-polling pool Worker base and its helpers |
| `HttpClient`, `HttpError` | HTTP client on Node's native `fetch` |
| `libStats` | [`@tetherto/mdk-stats`](../stats/README.md), the telemetry aggregation ops |
| `utils` | Snapshot, log, filter and secret-redaction helpers |

`DeviceProvisioningService` runs every device change in its write queue: `mutateThing(req, change)` reads a device, applies
`change`, and writes it back in one turn. Pass `(req, change) => provisioning.mutateThing(req, change)` to `CommentsService`
as its `mutateThing` option: without it, a comment edit can overwrite a device change that lands between its read and its
write. `createWorkerInfra` passes it already.

`createWorkerInfra` has no caller in the repo, so this is its wiring, in the order the services need it. It resolves
`{ services, bindRuntime, startTimers, stop, ... }`; `services` goes to a `WorkerRuntime`, and the services reach the
devices only once `bindRuntime` has run:

```js
const { WorkerRuntime } = require('@tetherto/mdk-worker')
const { createWorkerInfra } = require('@tetherto/mdk-worker/kit')

const infra = await createWorkerInfra({ storeDir, deviceType: 'miner-wm-m56s', seedDevices })
const runtime = new WorkerRuntime(plugin, {
  workerId,
  devices,
  allowedKeys: [kernel.getClientPublicKey()], // without it, start() throws ERR_WORKER_ALLOWED_KEYS_REQUIRED
  services: infra.services
})
infra.bindRuntime(runtime)
await runtime.start()
infra.startTimers()
// on shutdown
await infra.stop({ runtime })
```

`seedDevices` are `registerThing` payloads, each applied once: a ledger in the store records them, so a boot that failed
part-way resumes and a device an operator deleted is not re-created. A seed with no `id` is tracked by its content,
whatever the order of its properties. A ledger first written over devices already in the store, or by an older release
that seeded a device with no `id`, carries an `anon` flag, and under it every seed with no `id` is skipped, then and
later: give each seed an `id`.

`new HttpClient({ baseUrl, timeout })` exposes `get`, `post`, `put`, `patch`, `delete` and `head`, each
`(path, { qs, headers, body, encoding, timeout, signal })` resolving to `{ body, headers }`. `encoding: 'json'` sends and
parses JSON. A non-2xx response rejects with `HttpError`, which carries `status`, `statusText`, `headers` and the parsed
body as `response`.

`LogsService` and `SnapsService` take a `conf` object that sets the store's sampling and retention. The keys that decide
disk growth:

| Key                 | Default  | Effect                                                           |
| ------------------- | -------- | ---------------------------------------------------------------- |
| `storeSnapItvMs`    | `300000` | How often one snapshot per device is appended to its `thing-5m-<deviceId>` log |
| `collectSnapsItvMs` | `60000`  | How often the Worker polls its devices |
| `logRotateMaxLength` | Unset; rotation disabled | Rotate when the segment's Hypercore length reaches this threshold; this is not an exact count of telemetry samples |
| `logKeepCount`      | `3` | Retention parameter used to select older segments for unlinking; it does not enable rotation |

Setting `logKeepCount` alone leaves rotation disabled. Measure retained disk usage under the site's actual sampling rate and
workload rather than treating these settings as a byte limit.

### Caller input

The kit services treat everything arriving over RPC as untrusted:

- **Secrets are redacted.** `utils.redactSecrets` returns `password`, `pass`, `passwd`, `apiKey`, `token`, `secret`,
  `privateKey`, `seed`, `mnemonic` (and keys ending in `Password`, `Secret`, `Token`, ...) as `'[REDACTED]'`, and
  `utils.stripRedacted` drops a `'[REDACTED]'` value sent back in an update, so it never overwrites a stored credential.
- **Credentials do not follow a repointed device.** An `updateThing` that changes `opts.address`, `opts.host` or
  `opts.port` drops the stored secret-named opts, unless the same update supplies new ones.
- **Device ids are checked before they are stored.** `registerThing` refuses an `id` that is not a string of 1–128
  characters free of control characters (`ERR_THING_ID_INVALID`) and a `code` that is not a string
  (`ERR_THING_CODE_INVALID`). `buildValidatedRuntimeDevices()` reports an older stored record whose id the runtime
  would refuse under `rejected` instead of failing the whole device list.
- **Queries are allowlisted.** `utils.applyFilters` accepts `$eq $ne $in $nin $exists $gt $gte $lt $lte $and $or $nor $not
  $elemMatch $all $size` and `$regex`. A `$regex` is a literal search, not a pattern: every regex metacharacter is matched
  as itself, except an optional leading `^` (starts with) and trailing `$` (ends with); it is capped at 256 characters and
  `$options` may only be `i`. `$where`, `$expr` and every other operator, paths under `opts.*` and secret-named paths are
  refused with `ERR_QUERY_*`.
- **Log reads are bounded.** `offset` must be an integer in `0..logMaxHeight`, `limit` is capped at `conf.logMaxLimit`
  (default 10000) and defaults to that cap when omitted, and `tailLog` opens only the `thing-5m` log of the addressed
  device and `stat-*` logs (plus keys in `conf.tailLogKeys`). A device-scoped stat read may only use that device's tags.
- **Comments need an author.** `saveThingComment`/`editThingComment`/`deleteThingComment(req, ctx)` take the user from the
  authenticated `ctx.user` when the transport supplies one (a different `req.user` is refused), else from `req.user`. Only
  the author may edit or delete. `requireAuthenticatedUser: true` refuses calls without `ctx.user`. The runtime's
  comment commands pass the caller the Kernel authenticated (`requesterId` on the command) as `ctx.user` and drop the
  `user` param; a command with no forwarded requester (an older Kernel, an in-process dispatch) falls back to `user`.
- **Worker-wide commands are Worker-scoped.** The Kernel authorizes a device-addressed command for that device alone, so
  `registerThing` and `saveSettings` addressed to a device are refused with `ERR_COMMAND_WORKER_SCOPE_REQUIRED`, and
  `forgetThings` addressed to a device forgets that device only, whatever `query` or `all: true` it carries.
- **Responses are capped.** `HttpClient` refuses a response body larger than `maxBytes` (16 MiB by default, per client or
  per request; `0` lifts the cap) with `ERR_HTTP_RESPONSE_TOO_LARGE`. A `'raw'` body is the caller's stream and is not
  capped.

### Kit errors

| Code                        | Fires when                    | Fix                                 |
| --------------------------- | ----------------------------- | ----------------------------------- |
| `ERR_ALERTS_LOGS_REQUIRED`  | AlertsService is constructed without a `logs` instance | Pass the logs service in the AlertsService constructor options |
| `ERR_BEE_LOG_META_NOTFOUND` | A log key is rotated but has no meta record to advance | Initialize the log meta before rotating, or rotate only known log keys |
| `ERR_COMMENT_ACCESS_DENIED` | A comment edit or delete is requested by a user who is not the comment's author, or the comment has no author | Perform the edit or delete as the user who created the comment |
| `ERR_COMMENT_USER_INVALID`  | The authenticated `ctx.user` is set and is not a non-empty string | Pass the user's name as `ctx.user` |
| `ERR_COMMENT_USER_MISMATCH` | `req.user` differs from the authenticated `ctx.user` | Drop `req.user`; the authenticated identity is used |
| `ERR_COMMENT_USER_REQUIRED` | A comment call carries no user | Pass `ctx.user` (or `req.user`) |
| `ERR_COMMENT_USER_UNAUTHENTICATED` | `requireAuthenticatedUser` is set and no `ctx.user` is passed | Forward the authenticated identity as `ctx.user` |
| `ERR_CRON_UNSUPPORTED` | A cron expression's minute and hour fields do not map to a supported interval | Use a `*/n` minute, `*/n` hour, or `0 0` daily form |
| `ERR_END_INVALID` | A DB range read's `end` is missing, `0`, not a number, or negative | Pass a positive millisecond timestamp as `end` |
| `ERR_ENTRIES_INVALID` | Settings are saved with an entries argument that is not an object | Pass an object of key/value settings entries |
| `ERR_HIST_LOG_NOTFOUND` | A history log is read but does not parse to an array of entries | Check that the log key holds valid history entries |
| `ERR_HTTP` | An `HttpClient` request gets a non-2xx response; it rejects with `HttpError`, whose message is `ERR_HTTP: <status> - <statusText>` | Read `status` and the parsed body on `response`, and fix the request or the device |
| `ERR_HTTP_RESPONSE_TOO_LARGE` | An `HttpClient` response body declares or streams more than `maxBytes` | Ask the device or pool for less, or raise `maxBytes` for that client or request |
| `ERR_HTTP_URL_INVALID` | An `HttpClient` request resolves to a URL that is not `http://` or `https://` | Set `baseUrl` to an `http(s)` URL, or pass a full `http(s)` URL as the path |
| `ERR_INFO_HISTORY_LOG_NOTFOUND` | An `info` historical-logs request finds no `thing-history-log` time log | Confirm info-history logging is enabled and the log exists |
| `ERR_INFO_HISTORY_LOG_TYPE_INVALID` | A historical-logs request omits `logType` | Set `logType` to `alerts` or `info` |
| `ERR_INVALID_ARG_TYPE` | Miner pool pre-processing is given a `pools` value that is not an array | Pass pools as an array |
| `ERR_INVALID_GROUP_RANGE_FORMAT` | A group-range string does not match the `<number><H\|D\|W\|M>` pattern | Use a range like `1H`, `1D`, `1W` or `1M` |
| `ERR_KEY_INVALID` | A Worker external-data request has a query with no `key` | Include a `key` in the query |
| `ERR_LOGS_META_LOGS_REQUIRED` | LogsService is constructed without a `metaLogs` store | Pass a `metaLogs` store in the constructor options |
| `ERR_LOGS_STORE_REQUIRED` | LogsService is constructed without a `store` | Pass a `store` in the constructor options |
| `ERR_LOG_HISTORY_LOGS_REQUIRED` | LogHistoryService is constructed without a `logs` instance | Pass the logs service in the constructor options |
| `ERR_LOG_KEY_INVALID` | A `tailLog` key is malformed or not a `thing-5m` / `stat-*` / `conf.tailLogKeys` log | Use an allowed log key |
| `ERR_LOG_KEY_NOTFOUND` | `tailLog` is called without `req.key` | Provide the log `key` in the request |
| `ERR_LOG_LIMIT_INVALID` | A log read's `limit` is not a non-negative integer | Pass an integer `limit` |
| `ERR_LOG_NOTFOUND` | A requested time log is absent. This covers the `alerts` historical log and any `tailLog` `key`-`tag` log. | Confirm the log key exists and data has been written to it |
| `ERR_LOG_OFFSET_INVALID` | A log read's `offset` is not an integer in `0..logMaxHeight` | Pass an integer offset within the retained rotations |
| `ERR_LOG_START_INVALID` / `ERR_LOG_END_INVALID` | A log read's `start`/`end` is not a finite timestamp | Pass millisecond timestamps |
| `ERR_LOG_TAG_FORBIDDEN` | A `tailLog` tag is not a provisioned device (`thing-5m`) or not one of the addressed device's tags | Read only the addressed device's logs |
| `ERR_LOG_TAG_INVALID` | `tailLog` is called without `req.tag`, or with a tag that is not 1 to 160 letters, digits, `_`, `.`, `:`, or `-` | Provide a valid log `tag` in the request |
| `ERR_NO_IMPL` | An abstract Thing or Container method is called on a class that has not overridden it | Implement the method on the concrete device class |
| `ERR_OFFSET_INVALID` / `ERR_LIMIT_INVALID` | A PoolService read's `offset`/`limit` is not a non-negative integer | Pass integers |
| `ERR_PROC_RACK_UNDEFINED` | PoolService is constructed with a context that has no `rack` | Pass `ctx.rack` when constructing the pool service |
| `ERR_QUERY_FIELDS_INVALID` | A caller projection is not an object, or one of its values is not `0`, `1`, `true`, or `false` | Pass `{ field: 1 }` or `{ field: 0 }` |
| `ERR_QUERY_INVALID` | A Worker external-data request has no `query`, or a caller filter is not an object | Include a `query` object in the request |
| `ERR_QUERY_OFFSET_INVALID` / `ERR_QUERY_LIMIT_INVALID` | `offset`/`limit` is not a non-negative integer | Pass integers |
| `ERR_QUERY_OPERATOR_FORBIDDEN` | A caller filter uses an operator outside the allowlist (`$where`, `$expr`, ...) | Use the allowlisted operators |
| `ERR_QUERY_PATH_FORBIDDEN` | A caller filter or sort names an `opts.*` path other than `opts.address` and `opts.port`, a secret-named field, or a prototype key; or a projection names a prototype key | Filter on `info.*`, `tags`, `type`, `id`, `code`, `opts.address`, or `opts.port` |
| `ERR_QUERY_PATH_INVALID` | A filter or sort path is not a string, is empty, or is over 256 characters | Correct or shorten the path |
| `ERR_QUERY_REGEX_INVALID` | A `$regex` is not a string, is over 256 characters, or has `$options` other than `i` | Send the literal text to search for, with optional `^` / `$` |
| `ERR_QUERY_SORT_INVALID` | A caller sort is not an object, or one of its directions is not `1` or `-1` | Pass `{ field: 1 }` or `{ field: -1 }` |
| `ERR_QUERY_TOO_COMPLEX` | A caller filter is deeper than 8 levels or has more than 500 nodes | Simplify the filter |
| `ERR_SETTINGS_DB_REQUIRED` | SettingsService is constructed without a `settingsDb` | Pass a `settingsDb` in the constructor options |
| `ERR_SET_LED_ENABLED_INVALID` | A miner `setLED` action is given a non-boolean `enabled` | Pass `enabled` as a boolean |
| `ERR_SNAPS_COLLECT_SNAP_REQUIRED` | SnapsService is constructed without a `collectSnap` function | Pass a `collectSnap` function in the constructor options |
| `ERR_SNAPS_LOGS_REQUIRED` | SnapsService is constructed without a `logs` instance | Pass the logs service in the constructor options |
| `ERR_START_INVALID` | A DB range read's `start` is missing, `0`, not a number, or negative | Pass a positive millisecond timestamp as `start` |
| `ERR_STATS_LOGS_REQUIRED` | StatsService is constructed without a `logs` instance | Pass the logs service in the constructor options |
| `ERR_SWITCH_CONTAINER_ENABLED_INVALID` | A container `switchContainer` action is given a non-boolean `enabled` | Pass `enabled` as a boolean |
| `ERR_SWITCH_COOLING_SYSTEM_ENABLED_INVALID` | A `switchCoolingSystem` action is given a non-boolean `enabled` | Pass `enabled` as a boolean |
| `ERR_SWITCH_SOCKET_ARGS_INVALID` | A `switchSocket` action's first argument is not an array of tuples | Pass socket instructions as an array |
| `ERR_SWITCH_SOCKET_ENABLED_INVALID` | A `switchSocket` tuple's `enabled` is not a boolean | Pass the tuple's `enabled` as a boolean |
| `ERR_SWITCH_SOCKET_PDU_INDEX_INVALID` | A `switchSocket` tuple's PDU index is not a string | Pass the PDU index as a string |
| `ERR_SWITCH_SOCKET_SOCKET_INDEX_INVALID` | A `switchSocket` tuple's socket index is not a string | Pass the socket index as a string |
| `ERR_THING_COMMENTS_NOTFOUND` | A comment edit or delete runs on a thing that has no comments | Add a comment before editing or deleting one |
| `ERR_THING_COMMENT_NOTFOUND` | A comment edit or delete targets an `id` or `ts` that no comment on the thing matches, or gives neither `id` nor `ts` | Reference an existing comment `id` or `ts` |
| `ERR_TIME_RANGE_INVALID` / `ERR_TIME_RANGE_TOO_LARGE` | A pool time range is non-numeric or spans more than 9000 buckets | Narrow the range |
| `ERR_UNKNOWN_OPERATION` | Numeric aggregation is asked for an operation other than `avg` or `sum` | Use `avg` or `sum` |

## Caller allowlist

The Worker RPC server is **fail-closed**. Only public keys on its allowlist may connect; unknown keys are rejected at
connect time and every request is re-checked (`ERR_WORKER_CALLER_NOT_ALLOWED`), so `revokeKey()` applies to open
connections. Every request is envelope-validated (`validateFull`) before dispatch.

A fragment, not a script: `plugin` and `devices` come from the Worker package, `kernel` is an initialized Kernel, and
`directCallerKeyHex` is `keyPair.publicKey.toString('hex')`, the public key of the DHT keypair the direct caller dials with
(`createRawMdkClient({ hrpc: { key: rpcKey, keyPair } })` from `@tetherto/mdk-client`, where `rpcKey` is the Worker's RPC public key).
Call `await client.connect()` before issuing requests. A caller whose `keyPair` does not produce the allowed key is refused.

```js
const runtime = new WorkerRuntime(plugin, {
  workerId: 'rack-1',
  devices,
  allowedKeys: [kernel.getClientPublicKey()] // the key the Kernel dials Workers with
})
runtime.allowKey(directCallerKeyHex)         // a direct caller, before or after start()
runtime.revokeKey(directCallerKeyHex)
runtime.getAllowedKeys()
await runtime.start()
```

> [!CAUTION]
> A caller admitted this way reaches the Worker without going through the Kernel, so `spec.rbac` never judges the request
> and the [write-command log](../kernel/README.md#write-command-log) never records it. Admit one only for an operator tool
> that has to reach a device directly, and revoke it when that work is done.

| Option        | Default | Description                                                              |
| ------------- | ------- | ------------------------------------------------------------------------ |
| `allowedKeys` | `[]`    | Hex/Buffer public keys allowed to call. `start()` throws [`ERR_WORKER_ALLOWED_KEYS_REQUIRED`](#errors) when empty |
| `allowAll`    | `false` | Admit every DHT peer that learns the Worker key. Development only; logs a warning at start |
| `bootstrap`   | HyperDHT public bootstrap | Bootstrap nodes for the Worker's HyperDHT node; pass the same list to every component on a private DHT network |
| `dhtHost`     | All interfaces | Interface the Worker's DHT node binds, such as `127.0.0.1` ([private DHT](../../../docs/guides/deployment/private-dht.md)) |
| `maxEnvelopeBytes` | `4194304` (4 MiB) | Largest request the runtime parses, in bytes: an integer from 1024 to 67108864 (64 MiB), else the constructor throws `ERR_ENVELOPE_MAX_BYTES_INVALID`. See [Request hardening](#request-hardening) |

Admit the Kernel's **client** key (`kernel.getClientPublicKey()`), not its listener key (`getPublicKey()`), and no other,
so every command reaches a device through the Kernel's checks and its
[write-command log](../kernel/README.md#write-command-log). `@tetherto/mdk-core` and `mdk run` wire exactly that for local
stacks: `trustKernel(runtime, kernel)` in-process, `trustKeysFromDir(runtime, dir)` (only `kernel.pub`) across processes (see
the [mdk-core README](../mdk/README.md#trust-and-admission)). The [site security blueprint](../../../docs/guides/security/index.md#step-3-isolate-workers-and-devices) explains who gets access and what that access allows.
The `SERVICE=worker` boot in `@tetherto/mdk-core` forwards `allowedKeys` / `allowAll` to the runtime.

## Device health channel

`Kernel` `READY` and a `HEALTHY` Worker mean the Worker process answers; they say nothing about its devices. Every Worker
answers `telemetry.pull` `{ query: { type: 'health' } }` for each device with what its last `metrics` read saw: a `metrics`
`telemetry.pull` (the Kernel schedules one) or, for a Worker that polls, the [telemetry collector](#telemetry-collector)'s sweep:

| Field            | Meaning                                                                         |
| ---------------- | ------------------------------------------------------------------------------- |
| `reachable`      | `true` when any telemetry channel answered on the last poll, `false` when none did (the device is offline, every channel failed, or the read ran out of [time](#device-read-time-limit) before one answered), `null` before the first poll |
| `lastSuccessAt`  | Time (ms) of the last poll a channel answered, or `null`                        |
| `lastError`      | The last channel error code ([`ERR_TELEMETRY_FAILED`](#errors), [`ERR_DEVICE_UNAVAILABLE: <id>`](#errors), [`ERR_DEVICE_TIMEOUT: <id>`](#errors), or the handler's `ERR_*`), kept after the device recovers |
| `lastErrorAt`    | Time (ms) of that error, or `null`                                              |

"Worker up, device silent" is `reachable: false` on a `READY`, `HEALTHY` Worker. A plugin that knows better (a device with its
own status endpoint) may declare a `health` telemetry channel; it replaces the built-in one and should answer the same fields.

```js
const { value } = await mdkClient.pullTelemetry('wm-001', 'health')
// { reachable: false, lastSuccessAt: 1792505336310, lastError: 'ERR_TELEMETRY_FAILED', lastErrorAt: 1792505336317 }
```

## Device read time limit

Every live telemetry read of a device is limited to `telemetryTimeoutMs` in total: the handlers of one `metrics` read
together, Worker-scoped or not, or one channel read. A collector sweep has no caller waiting, so it gives each device the
longer of `telemetryTimeoutMs` and `telemetryPollIntervalMs`: a slow device still has its readings stored, and only one that
would hold the store past the next sweep is cut off. A handler call still pending when the time runs out is answered as
`ERR_DEVICE_TIMEOUT: <deviceId>` in that channel's `{ error }`, the handlers not yet called in that read are skipped with
the same marker, and the call's late result is dropped. Every telemetry handler is called with `{ signal }` after `params`,
an `AbortSignal` that aborts at that moment and on `stop()`: a handler can pass it to its own I/O, and one that keeps a
cursor advances it only while the signal is not aborted, so rows of a dropped result are read again. The [device health channel](#device-health-channel) records it as
the device's `lastError`, whether the read was a `metrics` read, a sweep, or a single channel, and reports the device
unreachable when no channel answered before the time ran out. A device that answered some channels first stays reachable:
it is slow, not gone.

The default, 8000 ms, keeps a live read inside the 10 s a Kernel or `@tetherto/mdk-client` caller's connection survives a
pending request, so a device that does not answer reaches the caller as an error in the payload rather than as a
`CHANNEL_DESTROYED` transport failure. `stop()` abandons the device calls still pending (`ERR_WORKER_STOPPING`) instead of
waiting for them.

The limit is per device. A collector sweep and a Worker-scoped `metrics` read (no `deviceId`) go device by device in the
configured order, so N devices that do not answer cost N times their limit in one such read, and a Worker-scoped live read
can outlive the caller's 10 s again. The next sweep starts only once the current one has finished, so with a device that does
not answer, every device's points arrive at the poll interval plus that device's cost. `telemetryConcurrency` (default 1, at most 64) reads that many devices at
once, so up to that many devices that do not answer cost one time limit together. Raise it only where the devices are
independent, each with its own address and connection; leave it at 1 for devices behind one gateway or bus that serves one
request at a time, such as Modbus units on a shared RS-485 line. The Avalon Worker sets 16.

Set `telemetryTimeoutMs` in the contract for a Worker whose healthy reads take longer, such as a pool API client that spaces
its calls out, and override it per instance in `mdk.yaml` `spec.workers[].config`. Above about 9000 ms a live read of a
device that does not answer can fail at the caller with `CHANNEL_DESTROYED` again. A value above the poll interval applies to
sweeps too.

Command handlers have no runtime time limit: the Kernel settles a command that gets no answer as `TIMEOUT`
(`ERR_COMMAND_UNCONFIRMED`), so a long-running command such as a firmware upload is never reported `FAILED` while it may
still be running. A handler should still fail on its own, with its `ERR_*` code, when its device does not answer.

## Telemetry collector

A Worker gets a collector when `telemetryPollIntervalMs` is set in its contract or in `mdk.yaml` `spec.workers[].config`:
the runtime sweeps every device once at start and then on that interval, calling each distinct handler once per
device and extracting every metric declared against it by its `path`, and stores the result as one `{ data, ts }` point
per device. A device the runtime holds offline gets a point of `ERR_DEVICE_UNAVAILABLE` markers, and a device that does
not answer within [`telemetryTimeoutMs`](#device-read-time-limit) gets `ERR_DEVICE_TIMEOUT` markers. Fleet reads are then answered from that store with no device call, and the sweep updates the
[device health channel](#device-health-channel) like a live poll does. `telemetryPollIntervalMs: null` in `mdk.yaml` turns
a contract's polling off; with the key in neither place, the runtime never polls or stores.

```json
{
  "telemetryPollIntervalMs": 60000,
  "aggregateCacheTtlMs": 60000,
  "telemetryRetention": { "rawMs": 86400000, "rollupIntervalMs": 300000, "keepMs": 2592000000 },
  "capabilities": {
    "telemetry": [
      { "name": "power",       "type": "number", "unit": "W",    "handler": "src/telemetry/stats.js", "path": "power" },
      { "name": "hashrate_rt", "type": "number", "unit": "TH/s", "handler": "src/telemetry/stats.js", "path": "minerData.hashrate" }
    ]
  }
}
```

The contract holds the vendor's defaults. An operator overrides any of these keys per Worker instance in `mdk.yaml`
under `spec.workers[].config`, which `mdk run` hands to the runtime as `opts.config`; `telemetryPollIntervalMs: null`
there turns a vendor's polling off. Here the Worker is the one `mdk create worker demo-miner` scaffolds into
`./workers/demo-miner`:

```yaml
spec:
  workers:
    - name: demo-miner
      package: ./workers/demo-miner
      config:
        telemetryPollIntervalMs: 10000
        aggregateCacheTtlMs: 10000
```

| Key                       | Default               | Effect                                        |
| ------------------------- | --------------------- | --------------------------------------------- |
| `telemetryPollIntervalMs` | none (collector off) | Sweep interval; a positive integer |
| `telemetryTimeoutMs` | 8000 | Limit on one live telemetry read of a device; a sweep gives each device the longer of this and the poll interval. See [Device read time limit](#device-read-time-limit). Applies whether or not the Worker polls |
| `telemetryConcurrency` | 1 | Devices a sweep or a Worker-scoped `metrics` read reads at once, at most 64; 1 reads them one after another in the configured order. Raise it only for independent devices; see [Device read time limit](#device-read-time-limit) |
| `aggregateCacheTtlMs` | one poll interval | How long an identical `aggregate` query is answered from memory while no sweep stores a point (floored at one poll interval); any sweep that stores a point drops every cached answer |
| `telemetryRetention.rawMs` | 86400000 (24 h) | Points stay at poll resolution for this long |
| `telemetryRetention.rollupIntervalMs` | 300000 (5 min) | Older points are replaced by one point per bucket of this size: the mean for `number` metrics, rounded to twelve significant digits so retention adds no floating-point noise, and the last value otherwise |
| `telemetryRetention.keepMs` | 2592000000 (30 d) | Points older than this are deleted; must not be shorter than the other two windows |
| `telemetryArchive` | `false` | Keep the raw points rollup thins out: each rolled bucket is appended to NDJSON day files before it is deleted (see [Archive](#archive)) |

The series lives in `opts.store` when the host passes an `@tetherto/hp-svc-facs-store` facility or a Hyperbee, else in a
store the runtime opens under `opts.telemetryStoreDir` (default `<storeDir>/telemetry`; `mdk run` uses
`.mdk/workers/<name>/telemetry`). The runtime refuses to construct with nowhere to write (`ERR_TELEMETRY_STORE_REQUIRED`).

Two query types read the store. Both are Worker-scoped (`deviceId: null`); with a `deviceId` they answer for that
device only (a third, `archive`, is device-scoped and listed under [Archive](#archive)):

| Query                            | Returns                                                        |
| -------------------------------- | -------------------------------------------------------------- |
| `{ type: 'snapshot', metrics? }` | `{ devices: { [deviceId]: { ts, metrics: { [name]: { value } } } }, snapshotTs }`, the latest point per device |
| `{ type: 'snapshot', from, to?, granularity? }` | The same plus the echoed `from`, `to`, `granularity`, each metric as `{ points: [{ ts, value }] }`; `granularity` (`'5s'`, `'1m'`, `'1h'`, `'1d'`, or a whole number of ms, at least 1) returns the stored reading nearest to each step, up to 100000 steps per range |
| `{ type: 'aggregate', ops }` | `{ ops: { [name]: result }, partial, deviceCount }`, the op spec run over the latest point of every device whose point holds a reading (`deviceCount`); `partial` (the pre-tally pack the Kernel merges) is on Worker-scoped answers only |

A metric whose handler failed at that sweep is returned as its stored `{ error }` marker, so a reader can tell a gap from
a value; a device that answered nothing, timed out or is held offline gets a point of markers, so a snapshot still says
when it was last tried and why it failed, and never shows its last good reading as current. An `aggregate` leaves out a
device whose latest point holds no reading, and a metric whose latest value is a marker. A point retention rolled up carries `n`, the readings it stands for. The `metrics` query keeps reading the
device live, and the Kernel's scheduled pull leaves a polling Worker out: the capability payload carries the poll
interval in force (an `mdk.yaml` override included, and no key when polling is off), so nothing polls a device twice.

An `aggregate` op spec is keyed by result name: `{ op, src?, group?, filter?: { src, eq } }`, where `src` and `group`
are `metrics.<declared name>`, `metadata.<field>` (or `metadata.<section>.<field>`) or `deviceId`. A `metadata` source
is a field the Worker's [device metadata](#device-metadata) schema declares, typed as declared, so a site groups by
`metadata.container` and sums or averages a `number` field. The device's `config` block is never a source: it holds
the host's connection details, credentials included. The ops are
[`@tetherto/mdk-stats`](../stats/README.md)'s, gated by the metric's declared type: a `number` accepts `sum`, `avg`,
`cnt`, `group`, `group_sum`, `group_avg`, `group_max`, `group_cnt` and `group_multiple_stats`; a `string` or `boolean`
accepts `cnt`, `group_cnt`, `group` and `group_multiple_stats`; an `array` accepts `arr_concat` and `array_obj_calc`; an
`object` accepts `obj_concat` and `nested_obj_concat` (their nested ops are `sum` only). Asking for `avg` on a `string`
is refused when the spec is validated (`ERR_AGGREGATE_OP_TYPE`), never answered with a wrong number. A device whose
reading for an op's source is missing, errored or not of the declared type is left out of that op. Through the Kernel,
`mdkClient.pullSnapshot()` and `mdkClient.pullAggregate()` fan a read out to several Workers and merge the answers.

### Device metadata

`opts.metadataSchema` declares the fields (or sections of fields) its devices' metadata may hold (the CLI passes the Worker's
`config.metadata` from `mdk.yaml`), and each device spec's `metadata` holds the values (`config.devices[].metadata`):

```js
new WorkerRuntimeV2(dir, {
  workerId: 'rack-1',
  metadataSchema: { container: { type: 'string', required: true }, socket: { type: 'number' } },
  devices: [{ deviceId: 'miner-1-1-1', config: { host: '10.0.0.11' }, metadata: { container: 'container-1', socket: 1 } }]
})
```

The runtime checks both at construction with the Kernel's own rules (`ERR_METADATA_SCHEMA_INVALID`,
`ERR_DEVICE_METADATA_INVALID` naming the device) and reports them in `identity.response`. The Kernel stores them by
`deviceId` and answers `device.query` over them, as the [Kernel's device metadata](../kernel/README.md#device-metadata)
section describes. Metadata never reaches the plugin. Without a schema `identity.response` carries device ids only, and
a device with metadata is refused.

> [!IMPORTANT]
> A device spec's `info` block (`{ deviceId, config, info }`, the CLI's `config.devices[].info`) is deprecated as
> `MDK-DEP-0006`: it is unchecked, the Kernel never sees it, and only aggregates read it, as an untyped `info.<key>`. The
> runtime logs a deprecation warning when any device carries one. Declare the same labels as metadata and read them as
> `metadata.<field>`.

### Archive

Rollup bounds the store by thinning old points; `telemetryArchive: true` (in the contract, or per instance in `mdk.yaml`
under `spec.workers[].config`) keeps them recoverable. Before a bucket's raw points are deleted they are appended to
`<telemetryArchiveDir>/<deviceId>/<YYYY-MM-DD>.ndjson` (the UTC day of each point, one `{ ts, data }` per line). A
retention pass appends a device's whole rollup backlog to each day file in one write and flushes it to disk once, so
a day of backlog costs one write per file rather than one per bucket. They are plain files an operator ships or prunes
with ordinary tooling. The directory is `opts.telemetryArchiveDir`
(`mdk run` uses `.mdk/workers/<name>/telemetry-archive`), else `<telemetryStoreDir>-archive` or
`<storeDir>/telemetry-archive`; with none of them the runtime refuses to construct (`ERR_TELEMETRY_ARCHIVE_DIR_REQUIRED`).
The archive itself is never pruned by the runtime.

| Call                                                     | Returns                                |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| `telemetry.pull` `{ type: 'archive' }` with a `deviceId` | `{ deviceId, days: [{ day, bytes }] }`, the day files the device has |
| `command.request` `restoreTelemetry` `{ from, to }` with a `deviceId` | `{ restored, buckets, from, to }`: the range widens to whole `rollupIntervalMs` buckets, the archived points of those buckets are put back at full resolution and their rolled points are removed, and `from` and `to` are the widened bounds |

`restoreTelemetry` is published with the contract while the archive is on, so the Kernel dispatches it like any command
(`devices` `write` under `spec.rbac`, logged in the command log) and `mdkClient.sendCommand(deviceId, 'restoreTelemetry', { from, to })`
reaches it. A restored range stays raw until `keepMs` expires it, and a restore is idempotent: the same range restored
twice holds each point once. A range older than `keepMs` is refused (`ERR_TELEMETRY_RESTORE_RANGE`), since expiry would
never revisit it. A restored point is marked as restored in the store, so a later retention pass leaves it raw,
including the first pass after a restart, which rescans a device's whole series.

> [!NOTE]
> A Worker that also enables the superseded [store services](#store-services) (`stats`, `snaps`) runs two pollers: the
> legacy snaps collector and this one. They do not share data.

The Hyperbee store is append-only; the retention pass deletes old points and, when the runtime owns the store (a
facility or `telemetryStoreDir`), reclaims the blocks they unlinked, so disk use is bounded by `keepMs`. A host that
passes a Hyperbee sub keeps block reclamation for itself. Debug namespace: `mdk:worker:telemetry`.

## Request hardening

The Worker RPC key is reachable without going through the Kernel, so the runtime does not trust the caller to have
checked anything:

- **Request size:** a request larger than `maxEnvelopeBytes` (default 4 MiB, `MAX_ENVELOPE_BYTES` from
  [`@tetherto/mdk-protocol`](../protocol/README.md#request-size-limit)) is refused with `ERR_ENVELOPE_TOO_LARGE` before it
  is parsed, after the caller key check. This bounds the parse and the work after it, not receipt: the transport has the
  whole request in memory by then, and caps one at just under 16 MiB.
- **Command params** are validated against the contract's declared `params` (`type`, `required`, `enum`, `min`/`max`)
  before the handler runs, after positional (`{ value }` / `{ args }`) normalization. Undeclared keys pass through;
  a `null` or missing optional param is skipped. The built-in commands are checked against their published entries
  too. Arrays pass an `object` param (the schema has no `array` type).
- **Device id lists** in `logs_multi` and `stats` must be arrays of strings, at most `MAX_DEVICE_IDS` (1000) long, and
  are honored on Worker-scoped requests only: a request addressed to a device reads that device, whatever the list names.
- **Addressing:** the envelope's `deviceId` always wins over a `thingId`/`id` key in params; worker-scoped requests
  (`deviceId: null`) keep the caller's key.
- **Errors over RPC:** handler and service errors whose message starts with `ERR_` are returned as-is. Anything else
  is logged locally (`DEBUG=mdk:worker:runtime`) and replaced by `ERR_TELEMETRY_FAILED`, `ERR_COMMAND_FAILED` or
  `ERR_REQUEST_FAILED`, so driver messages carrying addresses or credentials never leave the process. Throw
  `ERR_*` errors from handlers for anything the caller should see.
- **Built-in `health` telemetry** returns only the [device health](#device-health-channel) fields; `env`, device `opts`
  and `config` are never returned.
- **Seed files** (`storeDir`): an existing seed that is not exactly 32 bytes fails start with
  `ERR_SEED_FILE_MALFORMED` instead of being replaced (which would rotate the Worker's identity). Symlinks
  (`ERR_SEED_FILE_SYMLINK`), non-regular files (`ERR_SEED_FILE_INVALID`) and files owned by another user
  (`ERR_SEED_FILE_OWNER`) are refused; group/other permission bits are stripped to `0600`. New seeds are created
  exclusively (`O_EXCL`) with mode `0600`.

## Errors

The plugin and contract loaders validate their inputs and throw on the first problem, as does a Worker's telemetry
config when the runtime is constructed; the request handlers instead return these codes on the response envelope's `error`
field rather than throwing. The `ERR_CONTRACT_*` codes that
[`validateContract`](#contract-validation) produces are returned in its `errors` and `warnings` lists, and a strict-tier
finding lands in `warnings` on a contract that carries no `contractVersion`, unless `strict: true` forces it to an error.
The runtime also checks command parameters and device metadata with [`@tetherto/mdk-protocol`](../protocol/README.md), and
refuses a failing call or device with the [protocol's `ERR_PARAM_*`, `ERR_PARAMS_INVALID`, and metadata codes](../protocol/README.md#errors).

| Code                                       | Fires when                  | Fix                    |
| ------------------------------------------ | --------------------------- | ---------------------- |
| `ERR_AGGREGATE_CACHE_TTL_INVALID`          | The contract, or `mdk.yaml` `spec.workers[].config`, sets `aggregateCacheTtlMs` to something other than a non-negative integer | Set a non-negative integer, or omit it for the default |
| `ERR_AGGREGATE_FILTER_INVALID`             | An op's `filter` is not an object, its `src` names no declared source, or `eq` is not a primitive | Filter on a declared source with a string, number, boolean or `null` `eq` |
| `ERR_AGGREGATE_GROUP_INVALID`              | An op's `group` names no declared source             | Group by `metrics.<declared name>`, a declared `metadata.<field>` or `deviceId` |
| `ERR_AGGREGATE_OP_TYPE`                    | An op is not valid for its source's declared type, or a nested op inside `objOps`/`nestedOps` is not `sum` | Use an op the source's type supports; keep nested ops to `sum` |
| `ERR_AGGREGATE_OP_UNKNOWN`                 | An op name is not one the [telemetry collector](#telemetry-collector) implements | Name an op the collector lists            |
| `ERR_AGGREGATE_SPEC_INVALID`               | `ops` is not a non-empty object, a result name is unsafe, or a `srcs` list or nested op list is malformed | Send a non-empty `ops` object with plain result names and the documented `srcs` and nested shapes |
| `ERR_AGGREGATE_SRC_UNKNOWN`                | A `src` names no declared metric, declared metadata field or `deviceId`, and is not a deprecated `info.<key>` | Name `metrics.<declared name>`, a declared `metadata.<field>` or `deviceId` |
| `ERR_COMMAND_FAILED`                       | A command handler or built-in service throws an error whose message does not start with `ERR_` (details are logged locally) | Check the Worker's `mdk:worker:runtime` debug log; throw `ERR_*` errors from handlers |
| `ERR_COMMAND_WORKER_SCOPE_REQUIRED`        | `registerThing` or `saveSettings` arrives addressed to a device; both act on the whole Worker | Send the command Worker-scoped (`scope: 'worker'`, no device id) |
| `ERR_CONTRACT_DEFAULT_RANGE`               | A command parameter's `default` falls outside its own `min` and `max` | Move the default inside the range, or widen the range |
| `ERR_CONTRACT_DIR_REQUIRED`                | `loadContract` is called without a non-empty package-directory string | Pass the plugin package directory as `pkgDir` |
| `ERR_CONTRACT_DUPLICATE_NAME`              | Two entries in the same contract section share a `name` | Give every telemetry metric and command a unique name |
| `ERR_CONTRACT_ENUM`                        | A value sits outside the schema's allowed set, such as a `unit` outside the canonical vocabulary | Use one of the values the message lists   |
| `ERR_CONTRACT_HANDLER_NOT_FOUND`           | A `handler` path resolves to no file in the package directory | Correct the handler path, or add the missing file |
| `ERR_CONTRACT_INVALID_JSON`                | The package's `mdk-contract.json` cannot be parsed as JSON | Correct the JSON syntax in `mdk-contract.json` |
| `ERR_CONTRACT_MAXIMUM`                     | A numeric value is above the maximum the schema sets for it, such as a `telemetryConcurrency` over 64 | Lower the value to at most the maximum the message names |
| `ERR_CONTRACT_MINIMUM`                     | A numeric value is below the minimum the schema sets for it | Raise the value to at least the minimum the message names |
| `ERR_CONTRACT_NOT_FOUND`                   | `mdk-contract.json` cannot be read in the package directory | Ensure `mdk-contract.json` exists in the package directory |
| `ERR_CONTRACT_PARAM_BOUNDS_INVALID`        | A command parameter declares a `min` above its `max` | Correct the bounds so `min` is not above `max` |
| `ERR_CONTRACT_PATH_INVALID`                | A telemetry entry's `path` is not a dotted key path of identifiers or array indices, or a segment is `__proto__`, `constructor` or `prototype` | Use a key path such as `minerData.hashrate` or `pools.0.url` |
| `ERR_CONTRACT_REQUIRED`                    | A property the schema requires is missing; at the strict tier that includes `contractVersion` | Add the property the message names        |
| `ERR_CONTRACT_RETENTION_INVALID`           | `telemetryRetention` sets `rawMs` or `rollupIntervalMs` above `keepMs` | Keep `keepMs` at least as long as both windows |
| `ERR_CONTRACT_TYPE`                        | A value's JSON type differs from the one the schema declares | Correct the value's type                  |
| `ERR_CONTRACT_UNEXPECTED`                  | The contract carries a property the schema does not define | Remove the property, or correct its spelling |
| `ERR_ENVELOPE_TOO_LARGE`                   | A request is larger than the runtime's `maxEnvelopeBytes` (default 4 MiB); it is refused before it is parsed | Send a smaller request, or raise `maxEnvelopeBytes` |
| `ERR_DEVICE_CONFIG_INVALID`                | A device spec supplies `config` that is not a plain object (an array or `null` is refused) | Pass `config` as an object or omit it     |
| `ERR_DEVICE_ID_DUPLICATE`                  | Two device specs share the same `deviceId`           | Give each device a unique `deviceId`      |
| `ERR_DEVICE_ID_INVALID`                    | A device spec's `deviceId` contains a NUL character | Remove the NUL from the `deviceId`        |
| `ERR_DEVICE_ID_MISSING`                    | A device spec has no non-empty string `deviceId`     | Give every device spec a `deviceId` string |
| `ERR_DEVICE_ID_REQUIRED`                   | A telemetry query other than `metrics`, `list`, `snapshot`, `aggregate` or a store built-in (an `archive` query included), or a command other than a built-in, arrives with no `deviceId` | Include the target `deviceId` in the request |
| `ERR_DEVICE_INFO_INVALID`                  | A device spec supplies `info` that is not a plain object (an array or `null` is refused) | Pass `info` as an object of labels or omit it |
| `ERR_DEVICE_INSTANCE_MISSING`              | A handler is invoked for a device that has no open instance | Register the device and open its instance before invoking handlers |
| `ERR_DEVICE_NOT_FOUND`                     | A request targets a `deviceId` the Worker does not hold | Target a `deviceId` the Worker manages    |
| `ERR_DEVICE_TIMEOUT`                       | A telemetry read of a device (a `metrics` read, a collector sweep, or one channel) runs past `telemetryTimeoutMs`. Carried as `ERR_DEVICE_TIMEOUT: <deviceId>` in each `{ error }` marker the read did not fill, and as the device's `lastError` | Check the device's power, address and network path; raise `telemetryTimeoutMs` only for a device whose healthy reads take longer |
| `ERR_DEVICE_UNAVAILABLE`                   | A telemetry or command request targets a device that is not online; each collector sweep also stores it as the marker for every metric of such a device | Wait for the device to reconnect and come online before retrying |
| `ERR_DEVICES_REQUIRED`                     | The runtime is started with an empty or missing device list where empty is not allowed | Supply at least one device spec           |
| `ERR_GRANULARITY_INVALID`                  | A `snapshot` query sets a `granularity` that does not resolve to a whole number of milliseconds, one or more | Send a whole-millisecond `granularity`, or omit it |
| `ERR_GRANULARITY_TOO_FINE`                 | A `snapshot` query's range divided by its `granularity` asks for more than 100000 sample steps | Widen the `granularity`, or narrow `from`..`to` |
| `ERR_INSTANCE_DEVICE_ID_REQUIRED`          | `createInstance` is called with a device that has no non-empty `id` | Give the device object an `id` string     |
| `ERR_INSTANCE_DEVICE_REQUIRED`             | `createInstance` is called without a device object   | Pass a `device` object to `createInstance` |
| `ERR_INSTANCE_DIR_REQUIRED`                | `createInstance` is called without a non-empty `dir` string | Pass the plugin directory as `dir`        |
| `ERR_INSTANCE_ENTRIES_REQUIRED`            | `createInstance` is called without an `entries` object | Pass the resolved `entries` map           |
| `ERR_INSTANCE_HANDLER_LOAD_FAILED`         | A handler module throws while being loaded           | Fix the error inside the handler module   |
| `ERR_INSTANCE_HANDLER_NOT_FOUND`           | A handler file path in the contract cannot be resolved | Correct the handler path in the contract  |
| `ERR_INSTANCE_HANDLER_NOT_FUNCTION`        | A resolved handler module does not export a function | Export a function from the handler module |
| `ERR_MODULE_CONTEXT_DIR_REQUIRED`          | The module context is created without a non-empty `dir` string | Pass a directory when creating the module context |
| `ERR_NO_DEVICE_CONTEXT`                    | `@tetherto/mdk-worker/device` is required outside a plugin instance | Load the plugin via `createInstance({ dir, entries, device })` so the device context exists |
| `ERR_PARAM_RANGE`                          | A `logs_multi` or `stats` read's `deviceIds` lists more than 1000 devices | Split the read |
| `ERR_PARAM_TYPE`                           | A `logs_multi` or `stats` read's `deviceIds` is not an array of strings | Send `deviceIds` as an array of strings |
| `ERR_PLUGIN_CONNECT_NOT_FUNCTION`          | The plugin's `connect` is not a function             | Provide a `connect` function on the plugin |
| `ERR_PLUGIN_CONTRACT_CAPABILITIES_MISSING` | The contract has no `capabilities` object            | Add a `capabilities` object to the contract |
| `ERR_PLUGIN_CONTRACT_METADATA_MISSING`     | The contract has no `metadata` object                | Add a `metadata` object to the contract   |
| `ERR_PLUGIN_CONTRACT_MISSING`              | The plugin carries no contract object                | Provide the plugin's contract             |
| `ERR_PLUGIN_DIR_MISSING`                   | The plugin has no non-empty `dir` string             | Set the plugin's `dir`                    |
| `ERR_PLUGIN_DISCONNECT_NOT_FUNCTION`       | The plugin defines `disconnect` as something other than a function | Make `disconnect` a function or omit it   |
| `ERR_PLUGIN_DUPLICATE_NAME`                | Two entries in a contract section share a name       | Give each entry in the section a unique name |
| `ERR_PLUGIN_ENTRY_NAME_MISSING`            | A contract section entry has no non-empty `name`     | Give every entry a `name`                 |
| `ERR_PLUGIN_HANDLER_MISSING`               | A contract entry has no non-empty `handler` path     | Set the entry's `handler` path            |
| `ERR_PLUGIN_HANDLER_NOT_FOUND`             | An entry's handler file cannot be required           | Correct the entry's handler path          |
| `ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN`        | An entry's `handler` leaves the plugin directory (`..`, an absolute path, `node_modules`, or a symlink that resolves outside it) | Keep handler files inside the plugin package |
| `ERR_PLUGIN_HANDLER_NOT_FUNCTION`          | An entry's handler module does not export a function | Export a function from the handler        |
| `ERR_PLUGIN_LOAD_HANDLER_NOT_FUNCTION`     | `loadHandler` is provided but is not a function      | Pass a function for `loadHandler` or omit it |
| `ERR_PLUGIN_REQUIRED`                      | `loadPlugin` is called without a plugin object       | Pass a plugin object to `loadPlugin`      |
| `ERR_PLUGIN_SECTION_NOT_ARRAY`             | A contract capabilities section is present but is not an array | Make each capabilities section an array   |
| `ERR_RANGE_INVALID`                        | A `snapshot` query sets `granularity` without `from`, a `from` or `to` that is not a finite number, or a `to` before `from`; or the `restoreTelemetry` command gets a missing or fractional `from` or `to`, or a `to` before `from` | Send numeric bounds with `from` no later than `to` |
| `ERR_RANGE_TOO_LARGE`                      | A ranged `snapshot` query covers more than 100000 stored points of one device, or would return more than 250000 points across devices | Narrow `from`/`to`, add a `granularity`, or ask for fewer devices |
| `ERR_REQUEST_FAILED`                       | The RPC responder fails before or outside action dispatch (for example an undecodable request) | Send a well-formed MDK envelope           |
| `ERR_SEED_FILE_INVALID`                    | A seed path in `storeDir` is not a regular file      | Remove the entry so a new seed can be created |
| `ERR_SEED_FILE_MALFORMED`                  | A seed file in `storeDir` is not exactly 32 bytes    | Restore the seed from backup, or delete it to accept a new Worker identity |
| `ERR_SEED_FILE_OWNER`                      | A seed file in `storeDir` is owned by another user   | Run the Worker as the file's owner or fix the ownership |
| `ERR_SEED_FILE_SYMLINK`                    | A seed path in `storeDir` is a symbolic link         | Replace the link with the real file       |
| `ERR_TELEMETRY_ARCHIVE_DIR_REQUIRED`       | On a polling Worker, `telemetryArchive` is `true` and the runtime has a `store` but no `telemetryArchiveDir`, `telemetryStoreDir` or `storeDir` | Pass one of those directories, or turn the archive off |
| `ERR_TELEMETRY_ARCHIVE_DISABLED`           | An `archive` query reaches a Worker whose archive is off | Set `telemetryPollIntervalMs` and `telemetryArchive: true` for that Worker, or skip the query |
| `ERR_TELEMETRY_ARCHIVE_INVALID`            | On a polling Worker, the contract or `mdk.yaml` `spec.workers[].config` sets `telemetryArchive` to something other than a boolean | Set `true` or `false`, or omit it         |
| `ERR_TELEMETRY_CONCURRENCY_INVALID`        | The contract, or `mdk.yaml` `spec.workers[].config`, sets `telemetryConcurrency` to something other than an integer between 1 and 64 | Set an integer from 1 to 64, or omit it to read devices one at a time |
| `ERR_TELEMETRY_FAILED`                     | A telemetry handler or built-in query throws an error whose message does not start with `ERR_` (details are logged locally) | Check the Worker's `mdk:worker:runtime` debug log; throw `ERR_*` errors from handlers |
| `ERR_TELEMETRY_PATH_MISSING`               | A metric's declared `path` is missing from its handler's result, on a `metrics` pull or a collector sweep. The metric's value is the `{ error }` marker (stored when the Worker polls), and the read itself succeeds. | Correct the metric's `path`, or return that field from the handler |
| `ERR_TELEMETRY_POLL_INTERVAL_INVALID`      | The contract, or `mdk.yaml` `spec.workers[].config`, sets `telemetryPollIntervalMs` to something other than an integer between 1 and 2147483647 | Set a positive integer of milliseconds within that range, or omit it so the plugin does not poll |
| `ERR_TELEMETRY_RESTORE_RANGE`              | `restoreTelemetry` is sent a `from` more than `keepMs` before now, which expiry would drop again | Restore a range inside the `keepMs` window |
| `ERR_TELEMETRY_RETENTION_INVALID`          | On a polling Worker, `telemetryRetention`, in the contract or `mdk.yaml` `spec.workers[].config`, is not an object, has an unknown key, has a value that is not a positive integer, or has a `keepMs` shorter than `rawMs` or `rollupIntervalMs` | Set `rawMs`, `rollupIntervalMs` and `keepMs` as positive integers with `keepMs` the longest |
| `ERR_TELEMETRY_STORE_DISABLED`             | A `snapshot` or `aggregate` query reaches a Worker that does not poll | Set `telemetryPollIntervalMs` for that Worker, or read devices live |
| `ERR_TELEMETRY_STORE_REQUIRED`             | A polling Worker's runtime gets no `store`, `telemetryStoreDir` or `storeDir` | Pass one of them; `mdk run` passes `telemetryStoreDir` itself |
| `ERR_TELEMETRY_TIMEOUT_INVALID`            | The contract, or `mdk.yaml` `spec.workers[].config`, sets `telemetryTimeoutMs` to something other than an integer between 1 and 2147483647 | Set a positive integer of milliseconds, or omit it for the default 8000 |
| `ERR_UNKNOWN_ACTION`                       | An envelope carries an action the runtime does not handle | Send a supported action                   |
| `ERR_UNKNOWN_COMMAND`                      | A command request names a command the plugin does not define | Send a command declared in the contract   |
| `ERR_UNKNOWN_QUERY_TYPE`                   | A telemetry query names a type the plugin does not provide | Query a telemetry type declared in the contract |
| `ERR_WORKER_ALLOWED_KEY_INVALID`           | An entry in `allowedKeys` is not a 32-byte hex public key | Pass each key as 64 hex characters, or as a Buffer |
| `ERR_WORKER_ALLOWED_KEYS_REQUIRED`         | `start()` is called with no `allowedKeys`            | Pass the Kernel client key from `kernel.getClientPublicKey()` |
| `ERR_WORKER_CALLER_NOT_ALLOWED`            | A request arrives from a caller whose public key is not, or is no longer, on the allowlist, for example after `revokeKey()`. At connect, a caller not on the allowlist is dropped with no code | Add the caller's key to `allowedKeys`, or dial with an allowed keypair |
| `ERR_WORKER_DIR_REQUIRED`                  | WorkerRuntimeV2 is started without a non-empty `dir` string | Pass the Worker package directory as `dir` |
| `ERR_WORKER_ID_REQUIRED`                   | The runtime is constructed without a `workerId` string | Pass a `workerId` string                  |
| `ERR_WORKER_STOPPING`                      | `stop()` is called while a telemetry read waits on a device; the read gives up and the collector stores no point for it | None; the Worker is shutting down |
| `ERR_WRITE_ACTIONS_INVALID`                | `config.writeActions` (`mdk.yaml` `spec.workers[].config`, or a `startServices` Worker's `writeActions`) is set to something other than a map, names a command the Worker does not publish, or gives a vote count that is not an integer from 1 to 10, the most the Kernel accepts | Map each published command to a whole number of votes from 1 to 10, such as `reboot: 2` |
| `ERR_WRITE_ACTIONS_WITH_SERVICES`          | A runtime gets both `opts.services` and `config.writeActions` | Allowlist the actions on the injected `actions` service, or drop `opts.services` |

## Next steps

See:

- [`backend/core/docs/README.md`](../docs/README.md#worker-runtime-tethertomdk-worker): where this package sits
  in Core's dependency graph
- [Workers](../../workers/README.md): the plugin packages this runtime hosts

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
