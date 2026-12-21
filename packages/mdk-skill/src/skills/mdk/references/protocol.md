# MDK protocol

Load this before writing anything that builds, sends, or answers an envelope.
Source of truth: [`backend/core/protocol/`](../../../../../../backend/core/protocol/README.md) ([`actions.js`](../../../../../../backend/core/protocol/actions.js),
[`envelope.js`](../../../../../../backend/core/protocol/envelope.js), [`schemas.js`](../../../../../../backend/core/protocol/schemas.js)). Protocol version: `0.2.0`.

## The envelope

Every message between Kernel and Workers is exactly this object, plus the
reserved auth fields a caller sets:

```js
{
  id: 'uuid',              // per-message id (crypto.randomUUID())
  version: '0.2.0',        // PROTOCOL_VERSION
  type: 'request',         // 'request' | 'response' | 'event'
  action: 'telemetry.pull',// one of ACTIONS below
  sender: 'kernel:shard-1',// sender identity string
  target: null,            // receiver identity, or null
  deviceId: 'miner-42',    // addressed device, or null for Worker-scoped
  timestamp: 1750000000000,// Date.now()
  payload: {},             // ALL action-specific data goes here
  auth: '<access token>',  // a caller's token; see the scope note below
  actor: '<access token>', // the operator an app acts for, when there is one
  account: '<access token>', // or the service account an app serves (log only)
  approvedBy: 'ops@example.com' // the approver that account reported (log only)
}
```

`auth`, `actor`, `account` and `approvedBy` are the reserved transport-level
fields, set by the client and never forwarded inside a payload; each token is a
string of at most 8192 characters, `actor` and `account` must be non-empty,
and `approvedBy` is a non-empty string of at most 256 characters
(`ERR_ENVELOPE_AUTH_INVALID`, `ERR_ENVELOPE_ACTOR_INVALID`,
`ERR_ENVELOPE_ACCOUNT_INVALID`, `ERR_ENVELOPE_APPROVED_BY_INVALID`). They belong to the caller→Kernel direction:
every caller action but `auth.*` carries `auth`, while the Kernel's own
Kernel→Worker messages (`telemetry.pull`, `health.ping` and the rest) carry
neither.
**Add no other transport-level field — extend `payload`.** Envelopes are
validated structurally (`ERR_ENVELOPE_*`) and, per action, by payload
validators in [`schemas.js`](../../../../../../backend/core/protocol/schemas.js) (`ERR_PAYLOAD_*`); unknown actions are rejected
with `ERR_ENVELOPE_ACTION_UNKNOWN`. On the wire an envelope is
JSON-serialized to a Buffer and sent over the `'mdk'` HRPC method.

Build responses with `buildResponse(requestEnvelope, action, payload, sender)`
— it flips `target` to the request's `sender` and carries `deviceId` over.

## Action set ([`actions.js`](../../../../../../backend/core/protocol/actions.js))

| Direction | Request → Response | Purpose |
| --- | --- | --- |
| Kernel → Worker | `identity.request` → `identity.response` | Worker id + device list |
| Kernel → Worker | `capability.request` → `capability.response` | Published `mdk-contract.json` (handler paths stripped) |
| Kernel → Worker (scheduled) | `telemetry.pull` → `telemetry.response` | Read metrics/channels |
| Kernel → Worker (scheduled) | `state.pull` → `state.response` | Device online/offline snapshot |
| Client → Kernel → Worker | `command.request` → `command.result` | Execute a device command |
| Client → Kernel | `command.status` → `command.status.response` | Query command lifecycle |
| Client → Kernel | `command.request-batch` | One command to many devices, each admitted and logged as its own `command.request` |
| Client → Kernel | `command.status-batch` | Many commands' states in one read, with counts and `settled` |
| Client → Kernel | `command.cancel` → `command.cancel.response` | Cancel a pending command |
| Client → Kernel | `command.log` | Read the write-command log (`commands: read`) |
| Kernel → Worker (scheduled) | `health.ping` → `health.pong` | Liveness |
| Gateway → Kernel only | `worker.list`, `device.capabilities`, `worker.terminate` | Kernel queries (never forwarded to Workers) |
| Client → Kernel only | `device.query` | Read the device metadata Workers declared, with a mingo `query` and `fields` projection; returns only devices the caller may `devices: read` (`mdkClient.queryDevices`) |
| Gateway → Kernel | `action.push`, `action.push-batch`, `action.get`, `action.get-batch`, `action.query`, `action.vote`, `action.cancel-batch` | Write-action approval lifecycle |
| Client → Kernel | `auth.login`, `auth.refresh`, `auth.token`, `auth.logout`, `auth.jwks` | Sign-in; the only actions that carry no `auth` token |
| Client → Kernel | `rbac.get`, `rbac.apply` | Read and replace `spec.rbac` (`policy: read` / `policy: write`) |
| Client → Kernel | `identity.user.*`, `identity.sa.*`, `identity.keys.rotate` | Users, service accounts and issuer keys (`identities: read` / `identities: write`) |
| Kernel → Worker | `write.calls.request` → `write.calls.response` | Write-call resolution, answered for the commands the Worker's `mdk.yaml` `config.writeActions` allowlists ([write actions](../../../../../../backend/core/mdk-worker/README.md#write-actions)) or by a host-injected `actions` service |

Also defined there: `COMMAND_SCOPES` (`device` | `worker` | `rack`),
`MESSAGE_TYPES`, and `VALID_COMMAND_RESULT_STATUSES`
(the command state machine's states plus `REJECTED`).

## Reads: `telemetry.pull`

Payload shape: `{ query: { type, ...params } }`, `deviceId` in the envelope.
`type` selects what a Worker returns (dispatch in
[`backend/core/mdk-worker/lib/worker-runtime.js`](../../../../../../backend/core/mdk-worker/lib/worker-runtime.js) `_handleTelemetry`):

- `type: 'metrics'` (default) — runs **every** declared telemetry handler for
  the addressed device: `{ deviceId, metrics: { <name>: value, … }, timestamp }`.
  With no `deviceId`, returns `{ devices: [{ deviceId, metrics|error }…] }`.
- `type: 'list'` — `{ devices: [{ deviceId, status }] }` with no `deviceId`; a
  Worker on the store services answers `{ things }` instead, and addressed to a
  device lists that device only. Through the Kernel, any type sent with
  `query.workers` and no `deviceId` runs on each listed Worker and comes back
  per Worker, `{ workers: { [workerId]: payload }, errors? }`
  (`mdkClient.pullWorkerQuery`); `snapshot` and `aggregate` are merged instead.
- `type: 'snapshot'` — the stored series of a Worker whose contract declares
  `telemetryPollIntervalMs`, no device call: with no `deviceId`,
  `{ devices: { [deviceId]: { metrics } }, snapshotTs }` (latest point per
  device; `metrics`, `from`, `to`, `granularity` narrow it; `granularity` is a
  duration string (`'5s'`, `'1m'`, `'1h'`, `'1d'`) or a whole number of ms, at
  least 1, and a range over 100000 steps is refused with
  `ERR_GRANULARITY_TOO_FINE`). Through the Kernel
  with `query.workers: [workerId…]` the answers of several Workers are merged
  (`mdkClient.pullSnapshot`). `ERR_TELEMETRY_STORE_DISABLED` when the Worker
  does not poll.
- `type: 'aggregate'` — `{ ops: { [name]: result }, deviceCount }`, an op spec
  (`{ op, src?, group?, filter? }` over `metrics.<name>`, a declared
  `metadata.<field>` or `deviceId`) run on the Worker over the latest stored point of every device;
  the Kernel merges partials across `query.workers` (`mdkClient.pullAggregate`).
- `type: 'archive'`: `{ deviceId, days: [{ day, bytes }] }`, the NDJSON day
  files a Worker whose config sets `telemetryArchive` holds for that device.
  Device-scoped: `ERR_DEVICE_ID_REQUIRED` without a `deviceId`,
  `ERR_TELEMETRY_ARCHIVE_DISABLED` when the archive is off. The matching
  write is the published `restoreTelemetry` command (`{ from, to }`), which
  widens the range to whole rollup buckets and puts them back into the series at
  full resolution, returning the widened `from` and `to`; a range older than
  `keepMs` is refused with `ERR_TELEMETRY_RESTORE_RANGE`.
- `type: '<channel>'` — any single declared telemetry name, with the rest of
  `query` passed to the handler as params:
  `{ query: { type: 'history', limit: 3 } }` → `{ name, value }`.
- Store-service built-in types (`logs`, `settings`, `stats`, `config`, …) are
  served from the store services a host injects as `opts.services`, before plugin
  channels are consulted.

Per-field handler errors come back inside the payload
(`metrics.<name> = { error }`); an offline device yields
`ERR_DEVICE_UNAVAILABLE`, an unknown channel `ERR_UNKNOWN_QUERY_TYPE`.

## Writes: `command.request`

Payload: `{ commandId, command, params }`, `deviceId` in the envelope.
The **Kernel's dispatcher validates before dispatch**
([`backend/core/kernel/lib/modules/command-dispatcher/index.js`](../../../../../../backend/core/kernel/lib/modules/command-dispatcher/index.js)):
the command must appear in the Worker's declared capabilities
(`ERR_COMMAND_NOT_IN_CAPABILITIES`), params must match declared types
(`ERR_PARAM_TYPE`), and numeric params must be within declared `min`/`max`
(`ERR_PARAM_RANGE`). Bounds you do not declare are NOT enforced anywhere.

The Worker answers `command.result` with
`{ commandId, status: 'SUCCESS', result }` or
`{ commandId, status: 'FAILED', error }`. Handler exceptions become `FAILED`
with the error message — so throw `ERR_*`-prefixed errors from handlers.

## Error string convention

Errors travel as `SCREAMING_SNAKE_CASE` strings prefixed `ERR_`, optionally
suffixed with context after a colon (`ERR_DEVICE_NOT_FOUND: miner-42`). Device
error codes a Worker can emit belong in the contract's `capabilities.errors`
map.
