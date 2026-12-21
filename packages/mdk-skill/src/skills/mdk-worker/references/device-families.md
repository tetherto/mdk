# Device families — what exists, what to copy

**Load this only when the user explicitly asks to follow the existing MDK
Worker families and their structure** — typically when contributing a Worker
into the MDK monorepo itself, or deliberately mirroring how a shipped family
handles its device protocol. The families below are tightly coupled to the
mining use cases they were built for; a third party integrating their own
device should NOT start from them — the default starting point is
`../assets/worker-template/` (step 1 of the skill workflow).

All paths under [`backend/workers/`](../../../../../../backend/workers/README.md). Every in-repo family is a
directory-loaded `WorkerRuntimeV2` package: `mdk-contract.json` at the package root, `(params)` handlers under
`src/`, and a `src/device.js` that builds the vendor client from the ambient device module. That is the same model
`mdk create worker`'s scaffold uses; this skill's main authoring flow ([`SKILL.md`](../SKILL.md) steps 5-6) and
[`worker-base-api.md`](./worker-base-api.md#directory-loaded-plugins-workerruntimev2) describe it.

- **Directory-loaded** `WorkerRuntimeV2` packages, for example Avalon: `mdk-contract.json` plus `src/` handlers,
  and for a hardware device a `src/device.js` that builds the vendor client from the ambient device module.
- **Module-exporting** `WorkerRuntime` packages: `plugin/index.js` → `{ contract, dir, connect, disconnect? }`.
  `WorkerRuntime` still loads this shape for packages already built on it; a new Worker does not use it.

A **new** Worker follows the directory-loaded model: it is the shape `mdk create worker` scaffolds, and it needs
none of the superseded store services. See this skill's main authoring flow ([`SKILL.md`](../SKILL.md) steps 5-6)
and [`worker-base-api.md`](./worker-base-api.md#directory-loaded-plugins-workerruntimev2) for that model; the rest of
this page describes the shipped families' conventions.

| Family          | Path | Shape | Protocol | Telemetry / commands | Copy it when… |
| --------------- | ---- | ----- | -------- | -------------------- | ------------- |
| **Avalon**      | [`miners/avalon`](../../../../../../backend/workers/miners/avalon/README.md) | `WorkerRuntimeV2` | CGMiner ASCII over TCP | 9 / 4 | Plain-text TCP command APIs |
| **ABB**         | [`power-meter/abb`](../../../../../../backend/workers/power-meter/abb/README.md) | `WorkerRuntimeV2` | Modbus TCP | 9 / 0 | Modbus register maps; **multi-model**: `MODEL_CLASSES` lookup keyed off `config.model` (B23/B24/M1M20/M4M20/REU615) |
| **SATEC / Schneider Electric** | [`power-meter/satec`](../../../../../../backend/workers/power-meter/satec/README.md), [`power-meter/schneider`](../../../../../../backend/workers/power-meter/schneider/README.md) | `WorkerRuntimeV2` | Modbus TCP | read-only | Same shape as ABB, single/dual model |
| **Seneca**      | [`temperature/seneca`](../../../../../../backend/workers/temperature/seneca/README.md) | `WorkerRuntimeV2` | Modbus TCP | 2 / 0 | Minimal read-only sensor; per-device `register` in config; fault-sentinel semantics (850.0) in the contract |
| **Antspace**    | [`containers/antspace`](../../../../../../backend/workers/containers/antspace/README.md) | `WorkerRuntimeV2` | HTTP JSON | 5 / 5 | Cooling containers; model variants (hydro/immersion); approval-gated commands via `constraints` |
| **Bitdeer**     | [`containers/bitdeer`](../../../../../../backend/workers/containers/bitdeer/README.md) | `WorkerRuntimeV2` | MQTT | — | Subscription-style transports |
| **F2Pool / OCEAN** | [`minerpools/f2pool`](../../../../../../backend/workers/minerpools/f2pool/README.md), external [`ocean-mdk-worker`](https://github.com/OCEAN-xyz/mdk-wrk-minerpool-ocean) | `WorkerRuntimeV2` | Pool HTTP APIs | — | Non-hardware "device" integrations |

Whatsminer (CGMiner JSON over TCP, AES-encrypted, token auth) is no longer an in-repo family to copy from — it's the
external [`whatsminer-mdk-worker`](https://github.com/whatsminer/whatsminer-mdk-worker) contract plugin, hosted on
`WorkerRuntimeV2` via a thin per-deployment adapter (see `examples/mvp-site/backend/whatsminer-adapter.js`). Antminer
(HTTP CGI, Digest auth) is likewise the external [`antminer-mdk-worker`](https://github.com/bitmain-official/antminer-mdk-worker)
contract plugin, hosted the same way (see `examples/mvp-site/backend/antminer-adapter.js`).

Do **not** copy from `miners/wm-v3` (empty stub) or model anything on the
`ThingManager`/`MinerManager` class architecture in [`backend/workers/README.md`](../../../../../../backend/workers/README.md)
— that's the legacy pre-plugin model.

## Anatomy shared by the in-repo families

```text
<family>/
├── index.js            # Exports the device class(es) for hosts that drive a device without the runtime
├── mdk-contract.json   # Telemetry, commands, health, errors; names the handlers
├── src/
│   ├── device.js       # Builds this device's client from '@tetherto/mdk-worker/device'
│   ├── read*.js        # One device read per poll sweep (sweep-memo), failures thrown as error codes
│   └── {telemetry,commands}/*.js
├── lib/                # Device client class (plain vendor I/O; multi-model families add lib/models/)
├── mock/server.js      # Firmware simulator `mdk run` starts with `mock: true`
├── smoke.config.js     # Device spec for `mdk validate worker --smoke`
└── tests/{unit,integration}/
```

Conventions that hold across every family:

- `src/device.js` validates required opts at load (throwing `ERR_DEVICE_CONFIG_INVALID`) and builds one client per
  device. There is no disconnect, so a socket it opens is `unref()`'d.
- Multi-model families select a class from a `MODEL_CLASSES` map keyed by `opts.model`, then the tail of a legacy
  `opts.type` tag, then the worker-level `config.model` (see ABB, Antspace).
- Handler files mirror contract names 1:1 under `src/`.
- A device that cannot be read fails the channel with an error code instead of returning a stale value, which is
  what the runtime's `health` channel keys on.
- Numeric safety is expressed as param `min`/`max` (Whatsminer `setPowerPct`) or a `constraints` string (Antspace
  `resetCoolingSystem`: "Requires two approvals."). Prefer declaring both for physical setpoints.
- Tests are brittle: `tests/unit/` for the device class against the mock, `tests/integration/contract.test.js` for
  the handlers through `loadContract` and `createInstance`.

## The shared mock framework

[`backend/workers/mock/`](../../../../../../backend/workers/mock/README.md)

Per-family mocks are thin leaves over `@tetherto/mdk-worker-mock`:
`BaseMock` (CLI, initial-state loading, lifecycle) → category mock
([`miner.mock.js`](../../../../../../backend/workers/mock/miner.mock.js) resolves commands to `cmds/<command>.js` files,
[`powermeter.mock.js`](../../../../../../backend/workers/mock/powermeter.mock.js) pins Modbus,
[`sensor.mock.js`](../../../../../../backend/workers/mock/sensor.mock.js) reuses it,
[`container.mock.js`](../../../../../../backend/workers/mock/container.mock.js),
[`minerpool.mock.js`](../../../../../../backend/workers/mock/minerpool.mock.js)) → device leaf
(`<family>/mock/server.js`, e.g. `class WhatsminerMock extends MinerMock`
with `static dir/TYPES/defaultPort` and a `createTransport()` override).
Transports live in [`mock/transports/`](../../../../../../backend/workers/mock/transports/) (tcp, http, modbus, mqtt).

A standalone Worker (like the template) can instead ship a self-contained
`mock/server.js` exporting `createServer(opts) → { server, state, exit }` —
that's the pattern the smoke harness and template tests use.
