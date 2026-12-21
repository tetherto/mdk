# MDK Protocol

## Overview

`@tetherto/mdk-protocol` holds the MDK Protocol: the envelope every Kernel, Worker and client message travels in, the action
set, the payload validators, command parameter checks, command states, and the device metadata rules. It has no dependencies,
so a Worker ([`@tetherto/mdk-worker`](../mdk-worker/README.md)) or a client ([`@tetherto/mdk-client`](../client/README.md))
speaks the protocol without installing the [Kernel](../kernel/README.md). The Kernel uses the same modules. It re-exports
`actions`, `envelope`, `params`, and `schemas` under `@tetherto/mdk-kernel/protocol/*`, and `dht` as
`@tetherto/mdk-kernel/dht`. `@tetherto/mdk-kernel/device-metadata` re-exports the metadata rules alongside the Kernel's own
`device.query` functions.

## Usage

```js
const { ACTIONS, MESSAGE_TYPES } = require('@tetherto/mdk-protocol/actions')
const { build, validateFull, serialize, deserialize } = require('@tetherto/mdk-protocol/envelope')

const envelope = build({ action: ACTIONS.HEALTH_PING, type: MESSAGE_TYPES.REQUEST, sender: 'my-client', payload: {} })
const check = validateFull(deserialize(serialize(envelope)))
```

## Modules

| Subpath                           | Source                      | Contents                        |
|-----------------------------------|-----------------------------|---------------------------------|
| `@tetherto/mdk-protocol/actions`  | [`actions.js`](./actions.js) | `PROTOCOL_VERSION`, `MESSAGE_TYPES`, `ACTIONS`, `COMMAND_SCOPES`, and the valid scope and result-status lists. The Kernel's [action catalog](../kernel/README.md#mdk-protocol) gives each action's direction |
| `@tetherto/mdk-protocol/envelope` | [`envelope.js`](./envelope.js) | `build`, `buildResponse`, `validate`, `validateFull`, `match`, `serialize`, `deserialize`, and the [request size limit](#request-size-limit): `MAX_ENVELOPE_BYTES`, `MAX_ENVELOPE_BYTES_CEILING`, `isEnvelopeTooLarge`, `resolveMaxEnvelopeBytes`; and the approver rule: `isApprover(value)`, `true` for a non-empty string of at most `APPROVER_MAX_LENGTH` (256) characters with no control characters |
| `@tetherto/mdk-protocol/schemas`  | [`schemas.js`](./schemas.js) | `validatePayload`, the per-action payload validators and their `LIMITS` ([`ERR_PAYLOAD_*`](#errors)) |
| `@tetherto/mdk-protocol/params`   | [`params.js`](./params.js) | `validateParams`, `normalizeParams` for command parameters declared in an `mdk-contract.json` |
| `@tetherto/mdk-protocol/command-states` | [`command-states.js`](./command-states.js) | `COMMAND_STATES`, `BATCH_STATUSES`, `TERMINAL_STATES`, `COMMAND_TRANSITIONS`, `VERIFICATION_STATES`, `isTerminal`, `isValidTransition` |
| `@tetherto/mdk-protocol/device-metadata` | [`device-metadata.js`](./device-metadata.js) | `validateMetadataSchema`, `validateDeviceMetadata`, `validateWorkerMetadata`, `metadataFieldType`, `LIMITS` |
| `@tetherto/mdk-protocol/dht` | [`dht.js`](./dht.js) | `dhtPortOpts` |

This table says what each module holds. The package reference lists [every importable subpath](../../../docs/reference/setup/packages.md#export-subpaths).

The package root (`require('@tetherto/mdk-protocol')`) exports `actions`, `envelope`, `schemas`, `params`,
`commandStates`, and `deviceMetadata`. `dht` is reachable only as `@tetherto/mdk-protocol/dht`.

## Request size limit

`MAX_ENVELOPE_BYTES` (4 MiB) is the largest serialized request an HRPC listener parses. The Kernel's listener and the
Worker runtime check a request's byte length with `isEnvelopeTooLarge(buf, max)` before `deserialize`, and refuse a bigger
one with `ERR_ENVELOPE_TOO_LARGE`, so one caller cannot make a listener parse, validate and handle more than that. Each sets
its own limit (the Kernel's `hrpc.maxEnvelopeBytes`, the Worker's `maxEnvelopeBytes` option), which
`resolveMaxEnvelopeBytes(value)` checks: an integer from 1024 to `MAX_ENVELOPE_BYTES_CEILING` (64 MiB), `MAX_ENVELOPE_BYTES`
when unset.

The check runs on a request the transport has already received whole: `@hyperswarm/rpc` hands a listener the request only
once it is buffered, and has no size option of its own. What one request can make a listener receive and hold is bounded by
the transport: `@hyperswarm/secret-stream` frames each message with a 24-bit length, so a request is at most 16 MiB less one
byte (16,777,215 bytes with its encryption tag), and a sender refuses to write a bigger one. A limit above that changes
nothing.

The largest request the `LIMITS` allow, a `command.request-batch` of 1000 devices with 256 params and every token at its
maximum, is about 160 KiB, and a `rbac.apply` of 500 roles and 25,000 subjects about 1.5 MiB.

```js
const { isEnvelopeTooLarge, resolveMaxEnvelopeBytes, deserialize } = require('@tetherto/mdk-protocol/envelope')

const max = resolveMaxEnvelopeBytes(conf.maxEnvelopeBytes) // throws ERR_ENVELOPE_MAX_BYTES_INVALID
if (isEnvelopeTooLarge(reqBuf, max)) return serialize({ error: 'ERR_ENVELOPE_TOO_LARGE' })
const envelope = deserialize(reqBuf)
```

## Errors

The validators return these codes; the [Kernel](../kernel/README.md#errors) and the [Worker runtime](../mdk-worker/README.md#errors)
refuse the message or call that carries them. The metadata codes are the exception at the Kernel: it logs them, registers the
Worker without storing its metadata, and returns the code as `metadataError` in the registration result, while the Worker
runtime refuses to start. A message built with [`@tetherto/mdk-client`](../client/README.md) or a
[`WorkerRuntimeV2`](../mdk-worker/lib/worker-runtime-v2.js) has a valid envelope, so `ERR_ENVELOPE_*` reaches only a hand-built one, except `ERR_ENVELOPE_TOO_LARGE`, which
refuses any request over the listener's size limit.

| Code                          | Fires when                 | Fix                                  |
| ----------------------------- | -------------------------- | ------------------------------------ |
| `ERR_DEVICE_METADATA_INVALID` | A device's `metadata` has an undeclared section or field, a value of the wrong type or over the length limit, or misses a required field (the message names the field) | Fix that device's `metadata`, or declare the field in the Worker's metadata schema |
| `ERR_ENVELOPE_ACCOUNT_INVALID` | An inbound envelope's `account` is present but is not a non-empty string of at most 8192 characters | Send the service account's access token delegated to the calling app (`auth.delegate`) as `account`, or omit it |
| `ERR_ENVELOPE_ACTION_INVALID` | An inbound envelope has no `action` string | Set `action` to a protocol action |
| `ERR_ENVELOPE_ACTION_REQUIRED` | `build()` from `@tetherto/mdk-protocol/envelope` is called without `action` | Pass `action` |
| `ERR_ENVELOPE_ACTION_UNKNOWN` | An inbound envelope's `action` is not a [protocol action](./actions.js) | Use an action the protocol defines |
| `ERR_ENVELOPE_ACTOR_INVALID` | An inbound envelope's `actor` is present but is not a non-empty string of at most 8192 characters | Send the operator's token delegated to the calling app (`auth.delegate`) as `actor`, or omit it |
| `ERR_ENVELOPE_APPROVED_BY_INVALID` | An inbound envelope's `approvedBy` is present but is not a non-empty string of at most 256 characters, or holds a control character such as a line break | Send the approver's id as `approvedBy`, or omit it |
| `ERR_ENVELOPE_AUTH_INVALID` | An inbound envelope's `auth` is present but is not a string of at most 8192 characters | Send the caller's token as `auth`, or omit it |
| `ERR_ENVELOPE_ID_MISSING` | An inbound envelope has no `id` string | Give every envelope a unique `id` |
| `ERR_ENVELOPE_MAX_BYTES_INVALID` | `resolveMaxEnvelopeBytes` gets a limit that is not an integer from 1024 to 67108864 (64 MiB): the Kernel's `hrpc.maxEnvelopeBytes` at `init()`, or the Worker runtime's `maxEnvelopeBytes` option at construction | Set an integer byte count in that range, or omit it for the 4 MiB default |
| `ERR_ENVELOPE_NOT_OBJECT` | An inbound envelope is not an object | Send the envelope as a JSON object |
| `ERR_ENVELOPE_PAYLOAD_INVALID` | An inbound envelope's `payload` is present but is not a plain object | Send `payload` as an object, or omit it |
| `ERR_ENVELOPE_SENDER_INVALID` | An inbound envelope has no `sender` string | Set `sender` to the caller's id |
| `ERR_ENVELOPE_SENDER_REQUIRED` | `build()` from `@tetherto/mdk-protocol/envelope` is called without `sender` | Pass `sender` |
| `ERR_ENVELOPE_TIMESTAMP_INVALID` | An inbound envelope has no numeric `timestamp` | Set `timestamp` to the time in ms |
| `ERR_ENVELOPE_TOO_LARGE` | A request to the Kernel or a Worker is larger than the listener's limit (default 4 MiB); it is received, then refused before it is parsed | Split the request (fewer devices per batch, fewer actions per push), or raise the listener's limit |
| `ERR_ENVELOPE_TYPE_INVALID` | An inbound envelope's `type` is not `request`, `response` or `event` | Set one of those types |
| `ERR_ENVELOPE_TYPE_REQUIRED` | `build()` from `@tetherto/mdk-protocol/envelope` is called without `type` | Pass `type` |
| `ERR_ENVELOPE_VERSION_MISSING` | An inbound envelope has no `version` string | Set `version` to the protocol version |
| `ERR_METADATA_SCHEMA_INVALID` | A metadata schema is not a mapping of `{ type, required? }` fields or sections of them, or has too many fields or sections. Or a field or section name does not start with a letter or `_`, holds characters outside letters, digits, `_`, and `-`, is longer than 64 characters, or is `__proto__`, `constructor`, or `prototype`. Or a field has a key other than `type` and `required`, a `type` other than `string`, `number`, or `boolean`, or a `required` that is not a boolean | Fix the schema (`config.metadata` in `mdk.yaml`) |
| `ERR_PARAMS_INVALID` | Command `params` is not an object after positional normalization. The Kernel's [`ERR_PARAMS_INVALID`](../kernel/README.md#errors) checks a write call's `params` instead | Send `params` as an object |
| `ERR_PARAM_ENUM` | A command parameter is not one of its declared `enum` values | Pass one of the declared values |
| `ERR_PARAM_RANGE` | A numeric command parameter falls below its declared `min` or above its `max` | Pass a value within the parameter's declared range |
| `ERR_PARAM_REQUIRED` | A command parameter declared `required: true` is missing or `null` | Pass the parameter |
| `ERR_PARAM_TYPE` | A command parameter's value does not match its declared type | Pass the parameter as its declared type |
| `ERR_PAYLOAD_ACTION_REQUIRED` | An `action.push` or `write.calls.request` payload has no `action` string | Send the action name |
| `ERR_PAYLOAD_APPROVE_REQUIRED` | An `action.vote` payload's `approve` is not a boolean | Send `approve: true` or `approve: false` |
| `ERR_PAYLOAD_BATCH_ACTIONS_REQUIRED` | An `action.push-batch` payload's `batchActionsPayload` is not an array | Send `batchActionsPayload` as an array |
| `ERR_PAYLOAD_BATCH_ACTIONS_TOO_MANY` | An `action.push-batch` payload's `batchActionsPayload` holds more than 100 entries | Split the batch |
| `ERR_PAYLOAD_BATCH_ACTION_INVALID` | An `action.push-batch` entry is not an object (the message names its index) | Send each entry as an object |
| `ERR_PAYLOAD_CALLS_REQUIRED` | A Worker's `write.calls.response` has no `calls` array; the error lands on that Worker's target | Return `calls` as an array |
| `ERR_PAYLOAD_CALLS_TOO_MANY` | A Worker's `write.calls.response` holds more than 10000 calls; the error lands on that Worker's target | Return at most 10000 calls |
| `ERR_PAYLOAD_CALL_INVALID` | A Worker's `write.calls.response` holds a call that is not an object with a string `id` (the message names its index); the error lands on that Worker's target | Return each call as `{ id, tags? }` from the Worker |
| `ERR_PAYLOAD_CALL_TAGS_INVALID` | A Worker's `write.calls.response` holds a call whose `tags` is not an array (the message names its index); the error lands on that Worker's target | Return `tags` as an array, or omit it |
| `ERR_PAYLOAD_CANCELLED_REQUIRED` | A `command.cancel.response` payload's `cancelled` is not a boolean | Send `cancelled: true` or `cancelled: false` |
| `ERR_PAYLOAD_COMMAND_IDS_REQUIRED` | A `command.status-batch` payload's `commandIds` is missing, not an array, or empty | Send at least one command id |
| `ERR_PAYLOAD_COMMAND_IDS_TOO_MANY` / `ERR_PAYLOAD_DEVICE_IDS_TOO_MANY` | `commandIds` or `deviceIds` holds more than 1000 entries | Split the batch |
| `ERR_PAYLOAD_COMMAND_ID_DUPLICATE` / `ERR_PAYLOAD_DEVICE_ID_DUPLICATE` / `ERR_PAYLOAD_WORKER_ID_DUPLICATE` | The same id appears twice in `commandIds`, `deviceIds` or a `telemetry.pull` `query.workers` (the message names its index) | List each id once |
| `ERR_PAYLOAD_COMMAND_ID_INVALID` / `ERR_PAYLOAD_DEVICE_ID_INVALID` | A `command.status-batch` `commandIds` or `command.request-batch` `deviceIds` entry is not a non-empty string (the message names its index) | Send each id as a non-empty string |
| `ERR_PAYLOAD_COMMAND_ID_REQUIRED` | A `command.result`, `command.status`, `command.status.response`, `command.cancel` or `command.cancel.response` payload has no `commandId` string | Send the `commandId` |
| `ERR_PAYLOAD_COMMAND_REQUIRED` | A `command.request` or `command.request-batch` payload has no `command` string | Send the command name |
| `ERR_PAYLOAD_CONTRACT_CAPABILITIES_REQUIRED` | A Worker's `capability.response` contract has no `capabilities` object; logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_CONTRACT_INVALID` | Fix the Worker's contract |
| `ERR_PAYLOAD_CONTRACT_METADATA_REQUIRED` | A Worker's `capability.response` contract has no `metadata` object; logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_CONTRACT_INVALID` | Fix the Worker's contract |
| `ERR_PAYLOAD_CONTRACT_REQUIRED` | A Worker's `capability.response` carries no `contract` object; logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_CONTRACT_INVALID` | Fix the Worker's capability reply |
| `ERR_PAYLOAD_DEVICES_REQUIRED` | A Worker's `identity.response` has no `devices` array; logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_IDENTITY_UNAVAILABLE` | Return `devices` as an array |
| `ERR_PAYLOAD_DEVICES_TOO_MANY` | A Worker's `identity.response` lists more than 10000 devices; logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_IDENTITY_UNAVAILABLE` | Split the devices across Workers |
| `ERR_PAYLOAD_DEVICE_IDS_REQUIRED` | A `command.request-batch` payload's `deviceIds` is missing, not an array, or empty | Send at least one device id |
| `ERR_PAYLOAD_DEVICE_INVALID` | A Worker's `identity.response` lists a device that is not an object with a string `deviceId` (the message names its index); logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_IDENTITY_UNAVAILABLE` | Give every device a `deviceId` string |
| `ERR_PAYLOAD_DEVICE_METADATA_INVALID` | A Worker's `identity.response` lists a device whose `metadata` is present but not a mapping (the message names its index); logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_IDENTITY_UNAVAILABLE` | Send `metadata` as a mapping, or omit it |
| `ERR_PAYLOAD_END_INVALID` | A `command.log` payload's `end` is not a non-negative integer | Send `end` as a timestamp in ms, or omit it |
| `ERR_PAYLOAD_FIELDS_INVALID` | A `device.query` payload's `fields` is present but not a mapping | Send `fields` as a projection object, or omit it |
| `ERR_PAYLOAD_FIELD_REQUIRED` | An `auth.*` or `identity.*` payload omits a required string field, or sends it empty or over 8192 characters (named in the message) | Send the field |
| `ERR_PAYLOAD_GROUP_BATCH_INVALID` | An `action.query` payload's `groupBatch` is neither a boolean nor the string `'true'` or `'false'` (those two are read as the boolean) | Send `true`, `false`, or leave it out |
| `ERR_PAYLOAD_CURSOR_INVALID` | An `action.query` payload's `cursor` is not a boolean | Send `true` to get `{ actions, next }`, or leave it out |
| `ERR_PAYLOAD_IDS_REQUIRED` | An `action.get-batch` or `action.cancel-batch` payload's `ids` is not an array | Send `ids` as an array |
| `ERR_PAYLOAD_IDS_TOO_MANY` | An `action.get-batch` or `action.cancel-batch` payload's `ids` holds more than 1000 entries | Send at most 1000 ids |
| `ERR_PAYLOAD_ID_REQUIRED` | An `action.get` or `action.vote` payload has no `id` | Send the action id |
| `ERR_PAYLOAD_INVALID` | An `auth.*` or `identity.*` payload is not an object, or `auth.token`'s `bind` is not a boolean. The Kernel's [`ERR_PAYLOAD_INVALID`](../kernel/README.md#errors) checks a `batchActionsPayload` instead | Send the payload in the documented shape |
| `ERR_PAYLOAD_LIMIT_INVALID` | A `command.log` payload's `limit` is not an integer from 1 to 1000, or a `device.query` payload's `limit` is not an integer | Send an integer `limit` in range, or omit it |
| `ERR_PAYLOAD_METADATA_SCHEMA_INVALID` | A Worker's `identity.response` carries a `metadataSchema` that is neither a mapping nor `null`; logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_IDENTITY_UNAVAILABLE` | Send the schema as a mapping, or omit it |
| `ERR_PAYLOAD_NOT_OBJECT` | The payload of an action whose validator expects an object is missing or not one (`command.log` and `device.query` accept none, and `device.query` refuses an array) | Send the payload as an object |
| `ERR_PAYLOAD_PARAMS_REQUIRED` | An `action.push` or `write.calls.request` payload's `params` is not an array | Send `params` as an array |
| `ERR_PAYLOAD_PARAMS_TOO_MANY` | An `action.push` payload's `params`, or an `action.push-batch` entry's `params` (the message names its index), holds more than 256 entries | Send at most 256 params |
| `ERR_PAYLOAD_QUERIES_REQUIRED` | An `action.query` payload's `queries` is not an array | Send `queries` as an array |
| `ERR_PAYLOAD_QUERIES_TOO_MANY` | An `action.query` payload's `queries` holds more than 50 entries | Send at most 50 queries |
| `ERR_PAYLOAD_QUERY_FILTER_INVALID` | An `action.query` entry's `filter` is not an object, or its `gt`, `gte`, `lt` or `lte` is not a non-negative integer | Send `filter` as an object of integer action ids (timestamps) |
| `ERR_PAYLOAD_QUERY_INVALID` | A `device.query` payload's `query` is present but not a mapping, or an `action.query` entry in `queries` is not an object (the message names its index) | Send `query` as a filter object, or omit it; send each `action.query` entry as an object |
| `ERR_PAYLOAD_QUERY_LIMIT_INVALID` | An `action.query` entry's `opts.limit` is not an integer from 1 to 1000 | Send a `limit` from 1 to 1000; leave it out for 1000 |
| `ERR_PAYLOAD_QUERY_OPTS_INVALID` | An `action.query` entry's `opts` is not an object, or its `reverse` is not a boolean | Send `opts` as `{ limit?, reverse? }` |
| `ERR_PAYLOAD_QUERY_REQUIRED` | An `action.push` or `write.calls.request` payload's `query` is not a plain object | Send `query` as an object |
| `ERR_PAYLOAD_RBAC_INVALID` | A `rbac.apply` payload's `rbac` is neither a mapping nor `null` | Send `spec.rbac` as a mapping, or `null` for no policy |
| `ERR_PAYLOAD_RBAC_REQUIRED` | A `rbac.apply` payload is not an object, or carries no `rbac` field | Send `{ rbac }` |
| `ERR_PAYLOAD_REQ_VOTES_INVALID` | A Worker's `write.calls.response` has a `reqVotes` that is not an integer from 1 to 10; the error lands on that Worker's target | Return `reqVotes` in that range |
| `ERR_PAYLOAD_SCOPE_INVALID` | A `command.request` payload's `scope` is not `device`, `worker` or `rack` | Send one of those scopes, or omit it |
| `ERR_PAYLOAD_START_INVALID` | A `command.log` payload's `start` is not a non-negative integer | Send `start` as a timestamp in ms, or omit it |
| `ERR_PAYLOAD_STATE_REQUIRED` | A `state.response` payload's `state` is missing or not an object | Send `state` as an object |
| `ERR_PAYLOAD_STATUS_INVALID` | A `command.result` or `command.status.response` payload's `status` is not `QUEUED`, `DISPATCHED`, `EXECUTING`, `SUCCESS`, `FAILED`, `TIMEOUT` or `REJECTED` | Send one of those statuses |
| `ERR_PAYLOAD_STATUS_REQUIRED` | A `command.result`, `command.status.response` or `health.pong` payload has no `status` string | Send the `status` |
| `ERR_PAYLOAD_TARGETS_INVALID` | A `command.request` payload's `targets` is present but not an array | Send `targets` as an array, or omit it |
| `ERR_PAYLOAD_TARGETS_TOO_MANY` | A `command.request` payload's `targets` holds more than 1000 entries | Send at most 1000 targets |
| `ERR_PAYLOAD_TARGET_INVALID` | A `command.request` payload's `targets` holds an entry that is not a non-empty string (the message names its index) | Send each target as a device id string |
| `ERR_PAYLOAD_TYPE_REQUIRED` | An `action.get` payload has no `type` string | Send the action type |
| `ERR_PAYLOAD_VOTER_REQUIRED` | An `action.push`, `action.push-batch`, `action.vote` or `action.cancel-batch` payload has no `voter` | Send the voter |
| `ERR_PAYLOAD_WORKERS_INVALID` | A `telemetry.pull` payload's `query.workers` is present but not an array | Send `query.workers` as an array of worker ids, or omit it |
| `ERR_PAYLOAD_WORKER_IDS_TOO_MANY` | A `telemetry.pull` payload's `query.workers` holds more than 1000 entries | Send at most 1000 worker ids |
| `ERR_PAYLOAD_WORKER_ID_INVALID` | A `command.request` payload's `workerId` is present but not a string; or a `telemetry.pull` `query.workers` entry is not a non-empty string of at most 256 characters (the message names its index) | Send `workerId` as a string, or omit it |
| `ERR_PAYLOAD_WORKER_ID_REQUIRED` | A `command.request` with `worker` or `rack` scope has no `workerId`; or a Worker's `identity.response` has no `workerId` string, logged under `mdk:kernel:discovery`, and registration fails with `ERR_WORKER_IDENTITY_UNAVAILABLE` | Send the `workerId` |

## Next steps

- [Kernel](../kernel/README.md): routes envelopes, runs command state and answers `device.query` over device metadata
- [Worker runtime](../mdk-worker/README.md): validates envelopes, parameters and device metadata on the Worker side

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
