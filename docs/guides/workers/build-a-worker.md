---
title: Build a third-party Worker
description: Integrate your own hardware, firmware, or data feed with MDK by shipping a Worker package from your own repo — no monorepo fork required
docs@tether_slug: guides/workers/build-a-worker
lastReviewedAt: "1.0.0"
---

## TL;DR

A Worker plugin package is:

- [`mdk-contract.json`][contract-schema] at the package root
- A file at the path each contract entry's `handler` field names

## Overview

This guide is for anyone integrating their own hardware, firmware, or data feed with MDK by shipping a
Worker plugin package from their own public or private repository — no fork of this monorepo and no PR into
`tetherto/mdk` required. MDK never forks or vendors your source either: the host loads the package from its own directory
and reads its [`mdk-contract.json`][contract-schema], so your repository stays the only copy of the code.

It walks through building a Worker from scratch, end to end:

- The device client
- The [`mdk-contract.json`][contract-schema]
- The [handlers][worker-runtime-v2]
- The mock
- The tests

> [!NOTE]
> Hosting the finished package (pointing [`WorkerRuntimeV2`][worker-runtime-v2] at it and registering with a live
> Kernel) is a separate concern, covered in [Test a Worker with MDK][test-a-worker], which hosts the package this
> guide builds.

A Worker plugin package is **loaded from its own directory**: [`mdk-contract.json`][contract-schema] declares each handler by path, `src/`
holds the handler modules, and the host points `WorkerRuntimeV2` at the directory. The package ships only its contract
and handler files; `WorkerRuntimeV2` loads them directly rather than requiring an exported module. Handlers are plain
`(params)` functions, with `{ signal }` too for a telemetry handler, that read their device from the ambient `@tetherto/mdk-worker/device` module. See
[`worker-runtime-v2.js`][worker-runtime-v2] for the full shape of that module.

The same shape ships as the template `mdk create worker` scaffolds ([`packages/cli/templates/worker/`][worker-template]),
apart from `signal`: the template's telemetry handlers take no arguments, and its `client.js` sets no request timeout.
It needs **zero** of the optional [`@tetherto/mdk-worker/kit`][mdk-worker-kit] building blocks (device classes, store-backed
services, alert and stats templates), just [`WorkerRuntimeV2`][worker-runtime-v2] and the directory-loaded Worker plugin shape.
This guide adds production-oriented validation, recovery, audit, and tests that the deliberately small template does not include.

> [!NOTE]
> This guide uses **vendor integration** for the complete integration, **Worker plugin package** for the static
> contract and handlers, **host process** for the Node.js process that owns [`WorkerRuntimeV2`][worker-runtime-v2], and **device ID** for a
> runtime device identity.

## What you get

```text
your-worker-repo/
  package.json
  mdk-contract.json        # the engineering + AI-context contract
  src/
    client.js              # plain I/O against your vendor's native API, no MDK concepts
    telemetry/*.js         # one handler per telemetry field
    commands/*.js          # one handler per command
  mock/
    server.js              # a standalone mock of the vendor's device API
  tests/
    unit/handlers.test.js  # drives loadContract() + createInstance() against the mock
                            # (no WorkerRuntimeV2 involved)
```

This tree is the `mdk create worker` template's layout plus a `tests/` directory, with the vendor name as the
placeholder `vendor`. Its tests run with **zero** dependency on `WorkerRuntimeV2`.

> [!NOTE]
> The `src/telemetry/`, `src/commands/`, and `client.js` naming above is a convention, **not** a requirement.
> [`WorkerRuntimeV2`][worker-runtime-v2] only requires two things: [`mdk-contract.json`][contract-schema] at the
> package root, and a real file at whatever path each contract entry's `handler` field names. Following the same
> layout as the template just keeps your package legible to anyone who has read another MDK Worker.

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- A device or firmware API you can talk to from Node — HTTP, TCP, Modbus, MQTT, serial, whatever your hardware speaks
- Comfort with plain async JS — no MDK-specific framework knowledge is required to write the device client
- A basic understanding of [how MDK works][architecture], the [Worker install pattern][install-pattern], and the
  [Worker discovery model][workers-concept]

<Steps>

<Step>

### Scaffold the package

Create your own repo (or a directory inside your existing one). `mdk create worker <name> --org your-org` scaffolds
one into a project's `workers/<name>` (`--no-stack-entry` keeps it out of `mdk.yaml`), and its
[template manifest][worker-template-manifest] is the base either way: it carries the `@tetherto/mdk-worker`
dependency, the `debug` dependency its mock logs with, and the `brittle` test runner at the versions this release builds against.
As an external Worker provider you publish under your own domain, so the npm scope is yours, not `@tetherto`.

> Run every later command from the package folder: your repository root, or `workers/<name>` when `mdk create worker`
> scaffolded it. `npm install` puts the MDK packages there, and nothing goes into an MDK checkout.

The production-oriented package this guide builds adds a lint and test setup on top of that manifest:

```json
{
  "name": "@your-org/mdk-worker-vendor",
  "type": "commonjs",
  "scripts": {
    "lint": "bfx-lint-js .",
    "test": "npm run lint && npm run test:unit",
    "test:unit": "NODE_ENV=test brittle tests/unit/*.test.js"
  },
  "devDependencies": {
    "@bitfinex/lint-js": "^1.0.0"
  }
}
```

Merge these fields into the template's `package.json`: set your own `name`, add `type`, and add the scripts and the
`devDependencies` entry next to the template's `mock` script and `brittle`. Keep every other template field as it is.

Handler files are loaded with `require()`, so set `"type": "commonjs"` or use `.cjs` files. An ESM-only package
(`"type": "module"` with `.js` handlers) is not a supported handler-loading path today. `brittle` and
`@bitfinex/lint-js` are the backend packages' test and lint tools; substitute your own tooling if you prefer.

A package scaffolded by `mdk create worker` already declares `@tetherto/mdk-worker`, so skip this. A package written by hand
declares it itself: the contract-level tests in Step 7 (`loadContract`,
`createInstance`) and any `@tetherto/mdk-worker/sweep-memo` import resolve against the installed package. Install it
from npm, the same way [Test a Worker with MDK][test-a-worker]'s [Install MDK step][test-a-worker-install] does:

```bash
npm install @tetherto/mdk-worker
```

> [!TIP]
> This installs the newest published release. To [pin an exact version][pin-exact], pass it with `--save-exact`, for example
> `npm install --save-exact @tetherto/mdk-worker@1.0.0`. Without `--save-exact`, npm saves a `^` range.

The host process that constructs `WorkerRuntimeV2` and brings its transport dependencies (`@hyperswarm/rpc`,
`hyperswarm`, `hyperdht`) is a separate package, not this one.

> [!NOTE]
> The ambient `@tetherto/mdk-worker/device` import your handler files use (Step 2 onward) does not depend on that
> install: `WorkerRuntimeV2` intercepts that exact string before Node resolves it, so it works whether or not
> `@tetherto/mdk-worker` is present in `node_modules`. The install is what the plain `require('@tetherto/mdk-worker')`
> calls in your own test and verification scripts resolve against.

</Step>

<Step>

### Write the device client

This is the part that's actually yours: plain I/O against your vendor's native API. No MDK concepts, no base classes.

`WorkerRuntimeV2` loads every file your handlers require into a private module registry per device (see
[`worker-runtime-v2.js`][worker-runtime-v2]), so a client module that binds directly to its device at load time
already gets one instance per device, with no factory function and no explicit construction. It reads its device's
connection details from the ambient `@tetherto/mdk-worker/device` module: `{ id, opts, env, config, logger }`, where
`opts` is this device's own connection config and `env` is the plugin-wide block the host passed when constructing
the runtime.

> [!NOTE]
> [`createModuleContext`][create-module-context] is the primitive behind that registry: it gives each plugin instance
> its own `require` cache, so module-level state — a client constructed at load time, say — belongs to that one
> instance alone. `WorkerRuntimeV2`, the Gateway, and the MCP server each build one per plugin. `WorkerRuntime` v1 has
> no notion of per-device isolation and does not use it, which is why a v1 plugin needs an explicit `connect()`.

`src/client.js`, adapted from the template's own `client.js` with a request timeout and the read's `signal` added:

```js
'use strict'

const { opts, env, logger } = require('@tetherto/mdk-worker/device')

logger('config received: opts=%o', opts)

const TIMEOUT_MS = opts.timeoutMs || 5000
const base = `http://${opts.host || '127.0.0.1'}:${opts.port}`
const auth = env.DEVICE_TOKEN
  ? { authorization: `Bearer ${env.DEVICE_TOKEN}` }
  : {}

const call = async (path, callOpts = {}) => {
  try {
    const res = await fetch(base + path, {
      ...callOpts,
      headers: { ...auth, ...callOpts.headers },
      // The read's own signal, when a telemetry handler passes one, and this call's timeout
      signal: callOpts.signal
        ? AbortSignal.any([callOpts.signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS)
    })
    const body = await res.json()
    if (!res.ok || body.ok === false) {
      throw new Error(body.error || `ERR_DEVICE_CALL_FAILED: ${res.status}`)
    }
    return body
  } catch (err) {
    if (err.name === 'TimeoutError') { throw new Error(`ERR_DEVICE_CALL_TIMEOUT: ${path}`) }
    if (err.message.startsWith('ERR_')) { throw err }
    // An unreachable device or a non-JSON reply: surface it as this plugin's
    // own error code, not fetch's bare "fetch failed"
    throw new Error(`ERR_DEVICE_CALL_FAILED: ${(err.cause && err.cause.code) || err.message}`)
  }
}

module.exports = {
  getSummary: ({ signal } = {}) => call('/api/v1/summary', { signal }),
  reboot: () => call('/api/v1/reboot', { method: 'POST' }),
  setPowerMode: (mode) =>
    call('/api/v1/power-mode', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode })
    })
}
```

Whatever your device speaks — HTTP + digest auth, Modbus TCP, MQTT, a binary serial protocol — it lives entirely in this
one file. Everything downstream only ever calls the methods this returns.

Use a finite timeout for every device operation and propagate cancellation when the underlying client supports it.
Retry idempotent telemetry reads only when the device protocol makes that safe, with bounded exponential backoff and
structured logging owned by the host process. Do **not** automatically retry physical commands: a timeout can mean
the command succeeded but its response was lost, so retrying can duplicate the operation.

> [!NOTE]
> This module loads once, when `WorkerRuntimeV2` opens this device's context, and stays loaded for the life of the
> process; nothing probes the device up front. An unreachable device does not fail at load time; the failure
> surfaces from the first handler call that actually reaches the network (see Step 4).

</Step>

<Step>

### Declare the contract

`mdk-contract.json` is the static source of truth for what telemetry your Worker reports, what commands it accepts,
and the semantic context an AI agent or human operator needs to use it safely. The
[formal JSON Schema][contract-schema] describes this handler-bearing source contract.
Runtime device IDs and connection config belong to the host process and are reported dynamically during identity
registration; they are deliberately not embedded in the plugin contract.

`mdk-contract.json`, at your package root:

```json
{
  "contractVersion": "1",
  "metadata": {
    "provider": "vendor",
    "deviceFamily": "miner",
    "brand": "Vendor",
    "modelsSupported": ["VENDOR_Q1"],
    "overview": "Controls Vendor miners running firmware v1's HTTP JSON API. Operations affect physical hardware — prioritize thermal safety."
  },
  "capabilities": {
    "telemetry": [
      {
        "name": "hashrate_rt",
        "unit": "TH/s",
        "type": "number",
        "handler": "src/telemetry/hashrate-rt.js",
        "description": "Real-time hashrate from /api/v1/summary."
      },
      {
        "name": "power",
        "unit": "W",
        "type": "number",
        "handler": "src/telemetry/power.js",
        "description": "Current power draw."
      },
      {
        "name": "temperature",
        "unit": "°C",
        "type": "number",
        "handler": "src/telemetry/temperature.js",
        "description": "Hash board temperature. Above 85°C requires intervention."
      }
    ],
    "commands": [
      {
        "name": "reboot",
        "handler": "src/commands/reboot.js",
        "description": "Restarts the miner controller.",
        "constraints": "Do not call more than once per 5 minutes.",
        "params": []
      },
      {
        "name": "setPowerMode",
        "handler": "src/commands/set-power-mode.js",
        "description": "Changes the power mode.",
        "params": [
          {
            "name": "mode",
            "type": "string",
            "required": true,
            "enum": ["eco", "normal", "high"]
          }
        ]
      }
    ],
    "health": {
      "supportedStates": ["OK", "DEGRADED", "OFFLINE"],
      "alerts": ["alert.overheat"],
      "troubleshooting": [
        "If alert.overheat, verify fan speeds and ambient temperature before rebooting."
      ]
    },
    "errors": {
      "ERR_MODE_REQUIRED": "The requesting client omitted the required power mode.",
      "ERR_MODE_TYPE": "The supplied power mode was not a string.",
      "ERR_BAD_POWER_MODE": "The supplied power mode is not allowed or the firmware rejected it.",
      "ERR_COMMAND_COOLDOWN": "The command was issued before its declared cooldown elapsed.",
      "ERR_COMMAND_IN_PROGRESS": "A command of this type is already running for the device.",
      "ERR_DEVICE_CALL_TIMEOUT": "The device's HTTP API call exceeded its configured timeout.",
      "ERR_DEVICE_CALL_FAILED": "The v1 HTTP API call failed or returned an error."
    }
  }
}
```

A few fields worth calling out because they aren't just documentation:

- `contractVersion: "1"` holds the contract to the v1 requirements as errors: every numeric telemetry entry declares a
  `unit` from the schema's closed vocabulary (`TH/s`, `W`, `kW`, `J/TH`, `°C`, `%`, `rpm`, `V`, `A`, `Hz`, `s`,
  `count`, `H/s`, `BTC`, `var`, `ratio`), and every `number` param declares `min` and `max`. Without the stamp the same gaps are warnings only.
- `description` is read by AI agents as the semantic boundary for that field — put the actual constraint in it (e.g.
  _"Above 85C requires intervention"_), not just a label
- `WorkerRuntimeV2` normalizes positional parameters, then checks each declared `params` entry's `required`, `type`,
  `enum`, and `min`/`max` before the handler runs, failing with `ERR_PARAM_*`. `constraints` is published metadata
  only: nothing enforces it. Validate in the handler as well, with your own stable `ERR_*` codes, because
  `createInstance` (Step 7) and any other direct caller skip the runtime's check, and enforce every declared cooldown
  there.
- `verify` (optional, per command) tells Kernel how to confirm the physical result, e.g. for a contract with a `power_mode`
  telemetry entry (this page's contract has none):
  `"verify": { "telemetry": "power_mode", "param": "mode", "withinMs": 60000 }`. After the command settles `SUCCESS` (or `TIMEOUT`),
  Kernel reads that telemetry entry back through your Worker until it equals the request's `mode` or `withinMs` (default 60000) passes, and
  reports `verification` `VERIFIED` or `UNVERIFIED` in `command.status`. Declare it only when a telemetry entry reports the exact value the
  param sets; without it, callers only ever learn that the handler returned. The readback runs your telemetry handler, so keep any device
  read cache shorter than the Kernel's verify interval (`commandVerifyIntervalMs`, default 5 s) or a stale reading can confirm the command
- `riskLevel` (optional, per command) is `normal` or `high`: set `high` for a command that can redirect income or take devices
  down. [`mdk doctor --security`][cli-security-checks] fails a project that lets one vote approve a `high` command. Without a
  `riskLevel`, a command named like `setupPools`, `reboot`, or a firmware update counts as `high`
- `telemetryPollIntervalMs` (optional, root level) turns on the runtime's telemetry collector: every device is swept on
  that interval and the results are stored, so fleet reads (`mdkClient.pullSnapshot()`, `mdkClient.pullAggregate()`)
  cost no device call. Set the interval your device tolerates; an operator overrides it per instance in `mdk.yaml`
  under `spec.workers[].config` (`null` turns it off). `aggregateCacheTtlMs`, `telemetryRetention`, and
  `telemetryArchive` tune the [collector][worker-collector] the same way. `telemetryTimeoutMs` (default 8000) is the
  [time a live read of one device may take][worker-read-limit] before its channels answer `ERR_DEVICE_TIMEOUT`; a sweep gives
  each device the longer of that and the poll interval. Raise it only when a healthy live read of your device takes longer.
  `telemetryConcurrency` (default 1, at most 64) reads that many devices at once in a sweep or an all-devices read; set it only when
  your devices are independent, never for units behind one gateway or bus that serves one request at a time. An operator
  labels a device with [`config.devices[].metadata`][kernel-device-metadata], declared in `config.metadata`; aggregate reads group by it,
  and the plugin never receives it
- `path` (optional, per telemetry entry) lets one handler serve several metrics: the handler returns the device's
  whole response and each entry names the dotted key path (`minerData.hashrate`, `boards.0.temp`) that holds its
  value. The runtime calls each distinct handler once per sweep, for live reads and for the collector
  alike. When several handlers need the same device response but `path` cannot merge them into one contract
  entry, wrap the read in
  [`@tetherto/mdk-worker/sweep-memo`][worker-exports] so they
  share one call for that sweep. Unlike `@tetherto/mdk-worker/device` it is not an ambient import, so it resolves
  against the installed package, and the factory must be called in the plugin's own module
- `errors` maps your device's error codes to human-readable text; throw `Error` messages that contain these codes so
  operators and agents can look them up
- `health.alerts` is optional because a plugin without an alerting layer must not invent alerts. `metadata`,
  `capabilities.telemetry`, `capabilities.commands`, `capabilities.health.supportedStates`, and
  `capabilities.errors` are publication/catalog requirements. At runtime, the current loader's minimum is looser:
  it requires `metadata` and `capabilities` objects plus valid handler entries. Treat the schema as the
  publication contract and the loader checks as fail-fast runtime validation, not two alternative formats.

</Step>

<Step>

### Write the telemetry and command handlers

Every `handler` path in the contract resolves (relative to your package root) to a function with a fixed signature.
`WorkerRuntimeV2` resolves every declared handler path when it loads the contract, and `require()`s it per device the
first time that device's context opens. A missing file, a non-function export, or a duplicate name throws before
your Worker serves a request (see Troubleshooting). **Every entry in `capabilities.telemetry` and
`capabilities.commands` needs a matching file**: declaring `power` / `temperature` / `reboot` in the contract without
writing those handlers fails.

#### 4.1 Telemetry handler

A telemetry handler is `async (params, { signal } = {}) => value`. The default matters: `mdk validate worker --smoke`
calls a handler with `params` alone. `signal` is an `AbortSignal` that aborts when the read runs past
`telemetryTimeoutMs` or the Worker stops: pass it to the handler's own I/O, and advance a cursor only while it is not
aborted, so rows of a dropped read are read again. The handler reads its own device straight from the ambient
`@tetherto/mdk-worker/device` module, the same way `src/client.js` does in Step 2. Devices are isolated by construction:
`WorkerRuntimeV2` loads your package's files into a private module registry per device, so `require("../client")` inside
one device's handlers always resolves to that device's own client instance, never a sibling's. One file per telemetry
field from Step 3, delegating to `src/client.js`:

`src/telemetry/hashrate-rt.js`:

```js
'use strict'

const client = require('../client')

module.exports = async (params, { signal } = {}) => (await client.getSummary({ signal })).hashrate_ths
```

`src/telemetry/power.js`:

```js
'use strict'

const client = require('../client')

module.exports = async (params, { signal } = {}) => (await client.getSummary({ signal })).power_w
```

`src/telemetry/temperature.js`:

```js
'use strict'

const client = require('../client')

module.exports = async (params, { signal } = {}) => (await client.getSummary({ signal })).board_temp_c
```

#### 4.2 Command handler

A command handler is `async (params) => result`. Return value becomes `payload.result`; a thrown `Error` becomes
`{ status: 'FAILED', error: err.message }` in the response, which is how your `errors` map in the contract actually
reaches the requesting client. One file per command from Step 3:

`src/commands/reboot.js`:

```js
'use strict'

const { id } = require('@tetherto/mdk-worker/device')
const client = require('../client')

const COOLDOWN_MS = 5 * 60 * 1000

// Module-level, not keyed by device: WorkerRuntimeV2 loads this file into a
// private registry per device, so this state is already scoped to the one
// device this instance was built for.
let lastAttemptAt = 0
let running = false

function audit (outcome, errorCode) {
  console.info(
    JSON.stringify({
      event: 'physical_command',
      command: 'reboot',
      deviceId: id,
      outcome,
      ...(errorCode ? { errorCode } : {})
    })
  )
}

function stableErrorCode (err) {
  const match = /ERR_[A-Z0-9_]+/.exec(err && err.message)
  return match ? match[0] : 'ERR_DEVICE_CALL_FAILED'
}

module.exports = async () => {
  const now = Date.now()

  if (running) {
    audit('rejected', 'ERR_COMMAND_IN_PROGRESS')
    throw new Error('ERR_COMMAND_IN_PROGRESS: reboot')
  }

  const remaining = COOLDOWN_MS - (now - lastAttemptAt)
  if (remaining > 0) {
    audit('rejected', 'ERR_COMMAND_COOLDOWN')
    throw new Error(`ERR_COMMAND_COOLDOWN: reboot ${remaining}ms`)
  }

  // Record the attempt before device I/O. A failed or timed-out reboot still
  // consumes the cooldown because the device may have accepted the command.
  lastAttemptAt = now
  running = true
  audit('started')
  try {
    const result = await client.reboot()
    audit('succeeded')
    return result
  } catch (err) {
    audit('failed', stableErrorCode(err))
    throw err
  } finally {
    running = false
  }
}
```

`src/commands/set-power-mode.js`:

```js
'use strict'

const { id } = require('@tetherto/mdk-worker/device')
const client = require('../client')

const ALLOWED_MODES = new Set(['eco', 'normal', 'high'])

function audit (outcome, errorCode) {
  console.info(
    JSON.stringify({
      event: 'physical_command',
      command: 'setPowerMode',
      deviceId: id,
      outcome,
      ...(errorCode ? { errorCode } : {})
    })
  )
}

function stableErrorCode (err) {
  const match = /ERR_[A-Z0-9_]+/.exec(err && err.message)
  return match ? match[0] : 'ERR_DEVICE_CALL_FAILED'
}

function reject (code) {
  audit('rejected', code)
  throw new Error(code)
}

module.exports = async (params) => {
  if (!params || params.mode === undefined) reject('ERR_MODE_REQUIRED')
  if (typeof params.mode !== 'string') reject('ERR_MODE_TYPE')
  if (!ALLOWED_MODES.has(params.mode)) reject('ERR_BAD_POWER_MODE')

  audit('started')
  try {
    const result = await client.setPowerMode(params.mode)
    audit('succeeded')
    return result
  } catch (err) {
    audit('failed', stableErrorCode(err))
    throw err
  }
}
```

For a numeric parameter declared with `"min": 0, "max": 100`, enforce both type and range explicitly and add both
codes to `capabilities.errors`:

```js
if (typeof params.percent !== 'number' || !Number.isFinite(params.percent)) {
  throw new Error('ERR_PERCENT_TYPE')
}
if (params.percent < 0 || params.percent > 100) throw new Error('ERR_PERCENT_RANGE')
```

`lastAttemptAt` and `running` above are deliberately process-local teaching state, scoped to one device by the
runtime's per-device module registry rather than by a `Map` keyed on device ID. If a physical cooldown must survive
restarts or multiple Worker hosts, store `lastAttemptAt` in process-owned persistent storage and update it atomically
before device I/O. The JSON audit lines demonstrate the minimum event shape, including rejected and
failed outcomes; production hosts must send these events to a durable audit sink. Actor identity and request
correlation are owned by the authenticated Gateway/control plane because they are not currently present in the
handler arguments. Never include credentials or raw device responses in audit events.

> [!IMPORTANT]
> Telemetry routing uses `query.type`, not the contract entry's return `type`. A request with
> `{ query: { type: "metrics" } }` invokes **every** telemetry handler and returns
> `{ metrics: { hashrate_rt: value, history: value, ... } }`; each handler error is isolated as
> `{ error: "..." }` under that key. A request with `{ query: { type: "history", limit: 20 } }` invokes only the
> telemetry entry named `history` and returns `{ name: "history", value }` or `{ error }`. The contract's
> `"type": "array"` describes the handler's returned value; it does not create the channel. A history-like handler is
> still included in the default `metrics` loop under the current runtime, so keep it bounded and inexpensive or
> change the runtime contract before relying on different behavior. Keep named-channel handlers defensive as callers
> can invoke them directly with untrusted query fields.

Every Worker also answers a `health` channel on every device, with no contract entry required: what the device's last
metrics poll saw, as `{ reachable, lastSuccessAt, lastError, lastErrorAt }` (never `env`, `opts` or `config`, which can
hold secrets and device credentials). `reachable: false` on a `READY` Worker is "Worker up, device silent". Declaring a
`health` entry in [`capabilities.telemetry`][contract-schema] yourself overrides it with your own handler, which should
answer the same fields.

```js
await mdkClient.pullTelemetry(deviceId, 'health')
// → { deviceId, name: 'health',
//     value: { reachable: true, lastSuccessAt: 1792505336310, lastError: null, lastErrorAt: null },
//     timestamp: 1792505336402 }
```

</Step>

<Step>

### Verify the plugin loads

There is nothing left to assemble: `mdk-contract.json` at your package root, together with the handler files it
declares under `src/`, is the complete, loadable Worker plugin. No index file exports it, and nothing turns it into
an object for a runtime to consume; a host points `WorkerRuntimeV2` straight at your package directory.

That does mean a broken handler wiring has nowhere to surface until something tries to load the directory. Catch it
yourself with [`loadContract`][mdk-worker-index], the same function `WorkerRuntimeV2` calls internally:

```js
'use strict'

const { loadContract } = require('@tetherto/mdk-worker')

const loaded = loadContract(__dirname)
console.log(loaded.publishedContract) // handler paths stripped, the shape Kernel receives
```

`loadContract` resolves every declared `handler` path on disk but never executes it. A missing file, a missing
`handler` field, or a duplicate name throws immediately (see Troubleshooting). It cannot yet catch a handler file
that exists but fails to load or does not export a function: that only happens once a device instance is built from
it, which is what Step 7's tests exercise per handler.

> [!NOTE]
> Every declared device reports `online` immediately; an unreachable one surfaces as an error inside the telemetry
> payload rather than holding the device `offline`. Whatever a handler module opens at load time (a socket, a file
> handle) lives until the process exits; nothing closes it automatically.

</Step>

<Step>

### Build a mock device

Ship a standalone mock of your vendor's native API so anyone (including your own CI) can develop and test against your
Worker without real hardware. It should know nothing about MDK; it's the same surface a real device on the LAN would
present.

`mock/server.js`, adapted from the template's own `mock/server.js`:

```js
'use strict'

const http = require('http')

function createServer ({ host, port, hashrateThs, powerW }) {
  const state = {
    hashrateThs: hashrateThs || 180,
    powerW: powerW || 3400,
    boardTempC: 62,
    powerMode: 'normal'
  }

  const server = http.createServer((req, res) => {
    const reply = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }

    if (req.method === 'GET' && req.url === '/api/v1/summary') {
      return reply(200, {
        hashrate_ths: state.hashrateThs,
        power_w: state.powerW,
        board_temp_c: state.boardTempC,
        power_mode: state.powerMode
      })
    }
    if (req.method === 'POST' && req.url === '/api/v1/reboot') {
      return reply(200, { ok: true, rebooting: true })
    }
    if (req.method === 'POST' && req.url === '/api/v1/power-mode') {
      let buf = ''
      req.on('data', (c) => {
        buf += c
      })
      req.on('end', () => {
        const { mode } = JSON.parse(buf || '{}')
        state.powerMode = mode
        reply(200, { ok: true, power_mode: mode })
      })
      return
    }
    reply(404, { ok: false, error: 'ERR_NOT_FOUND' })
  })

  server.listen(port, host || '127.0.0.1')
  return {
    server,
    state,
    exit () {
      server.close()
    }
  }
}

module.exports = { createServer }
```

`createServer(opts)` returns the handle `mdk run` drives when `config.mock` names this mock for the worker.
Expose the listening object as `server` (a `net`/`http` server as in this sample, or a Fastify instance), or under
`app` if your mock names it that, plus a stop method called `close`, `stop` or `exit`, tried in that order. Add a
`ready` promise when the handle signals its bind that way instead of emitting `listening`, as the Fastify-shaped
mocks do. `mdk run` waits for whichever of the two the handle offers, then calls the stop method and drops any
socket still open, so the port frees as soon as the stack stops.

The mock must cover every device-client path your handlers call: summary fields for each telemetry handler, plus
`/api/v1/reboot` for the reboot command (Step 2's `src/client.js` already defines that method).

</Step>

<Step>

### Test the plugin against the mock

Drive [`loadContract`][mdk-worker-index] and [`createInstance`][mdk-worker-index] directly against the mock. This
exercises your whole plugin (telemetry translation, command dispatch, error mapping) with **no** `WorkerRuntimeV2`
in the loop, so it needs nothing beyond what you've already written in Steps 1–6.

`tests/unit/handlers.test.js`:

```js
'use strict'

const path = require('path')
const test = require('brittle')
const { loadContract, createInstance } = require('@tetherto/mdk-worker')
const vendorMock = require('../../mock/server')

const PKG_DIR = path.join(__dirname, '..', '..')

function buildInstance ({ port, deviceId }) {
  return createInstance({
    dir: PKG_DIR,
    entries: loadContract(PKG_DIR).entries,
    device: { id: deviceId, opts: { host: '127.0.0.1', port }, env: {}, config: {} }
  })
}

test('directory-loaded plugin: every contract entry has a working handler module', (t) => {
  const loaded = loadContract(PKG_DIR)
  t.is(loaded.entries.telemetry.size, 3)
  t.is(loaded.entries.commands.size, 2)
  for (const entry of loaded.publishedContract.capabilities.telemetry) {
    t.is(entry.handler, undefined, `${entry.name} handler path stripped from published contract`)
  }

  // The boot rule proves out per instance: every resolved handler path
  // loads to a function once bound to a device.
  const instance = createInstance({
    dir: PKG_DIR,
    entries: loaded.entries,
    device: { id: 'vendor-boot', opts: { host: '127.0.0.1', port: 1 }, env: {}, config: {} }
  })
  for (const fn of instance.telemetry.values()) t.is(typeof fn, 'function')
  for (const fn of instance.commands.values()) t.is(typeof fn, 'function')
})

test('telemetry and commands work against the mock', async (t) => {
  const auditEvents = []
  const originalInfo = console.info
  console.info = (line) => auditEvents.push(JSON.parse(line))
  t.teardown(() => {
    console.info = originalInfo
  })

  const mock = vendorMock.createServer({ port: 9001, hashrateThs: 200 })
  t.teardown(() => mock.exit())

  const instance = buildInstance({ port: 9001, deviceId: 'vendor-0' })

  t.is(await instance.telemetry.get('hashrate_rt')(), 200, 'hashrate_rt reads the mock')

  const result = await instance.commands.get('setPowerMode')({ mode: 'eco' })
  t.is(result.power_mode, 'eco', 'command reaches the mock')
  await t.exception(() => instance.commands.get('setPowerMode')({}), /ERR_MODE_REQUIRED/)
  await t.exception(() => instance.commands.get('setPowerMode')({ mode: 1 }), /ERR_MODE_TYPE/)
  await t.exception(
    () => instance.commands.get('setPowerMode')({ mode: 'turbo' }),
    /ERR_BAD_POWER_MODE/
  )

  t.ok(
    auditEvents.some(
      (e) => e.command === 'setPowerMode' && e.outcome === 'rejected'
    )
  )
})

test('a telemetry handler rejects when the device is unreachable', async (t) => {
  // Nothing is listening on this port. With no boot-time connect probe (see
  // Step 5), the instance itself builds fine; the failure moves to call time.
  const instance = buildInstance({ port: 9099, deviceId: 'vendor-offline' })

  // The client wraps fetch's connection-refused TypeError as an ERR_* code.
  await t.exception(() => instance.telemetry.get('hashrate_rt')(), /ERR_DEVICE_CALL_FAILED/)
})

test('reboot enforces concurrency and cooldown after every attempt', async (t) => {
  const mock = vendorMock.createServer({ port: 9003 })
  t.teardown(() => mock.exit())
  const instance = buildInstance({ port: 9003, deviceId: 'vendor-concurrent' })

  const first = instance.commands.get('reboot')()
  await t.exception(() => instance.commands.get('reboot')(), /ERR_COMMAND_IN_PROGRESS/)
  await first
  await t.exception(() => instance.commands.get('reboot')(), /ERR_COMMAND_COOLDOWN/)
})
```

> [!TIP]
> `createInstance` builds one plugin instance for one device: the same call [`WorkerRuntimeV2`][worker-runtime-v2] makes per configured
> device at `runtime.start()`. Building two instances against
> distinct mocks and distinct `deviceId`s proves device isolation: a command
> against one instance never reaches the other's client, because each device's `src/client.js` was loaded into its
> own private module registry.

Cover at minimum: a telemetry handler reading a live value from the mock, a command reaching the mock and returning a
result, required/type/range/enum validation surfacing your contract's `ERR_*` codes, concurrent-command rejection,
cooldown after successful and failed attempts, an unreachable device surfacing an error from the handler call rather
than failing to build, and structured audit events containing rejected and failed outcomes. Production integration
tests should also verify that the host forwards those events to its durable audit sink.

Run it:

```bash
npm install
npm test
```

Expected output ends with `# ok` once every test and assertion passes:

```text
# ok
```

`mdk validate worker --path . --smoke` runs the handlers against the mock too, and [needs a device spec][test-a-worker-smoke]:
a `smoke.config.js` at the package root, or one passed with `--smoke-config`. It then stops the mock and expects every
handler to fail with an `ERR_*` code, which is why the client wraps fetch's own errors. Give `smoke.config.js` a `teardown`
that stops the mock. A config without one passes the check but leaves the command running forever.

</Step>

<Step>

### Write a README

Document, for your own package's users: what hardware/firmware it targets, how to run the bundled mock, and a link to
your `mdk-contract.json` as the field reference. You don't need to follow this monorepo's internal `USAGE.md` +
`examples/` documentation-catalog convention
([described here][agent-ready-sdk]) — that exists to feed this repo's own
generated hardware catalog and docs-sync tooling, and doesn't apply to a package living outside it.

</Step>

</Steps>

## Conformance checklist

Before calling your Worker done:

- [ ] The package passes the [checks a catalog listing requires][listing-criteria]
- [ ] `mdk-contract.json` validates against
      [`mdk-contract.schema.json`][contract-schema]; every telemetry/command entry has
      a unique name and a CommonJS handler path that resolves to a function
- [ ] Every `description` states the actual semantic boundary, not just a label — this is AI-reasoning surface, not
      decoration
- [ ] Every device I/O operation has a finite timeout; safe read retries are bounded; physical writes are not
      automatically retried
- [ ] Every command validates required values, types, ranges/enums, and declared cooldowns in the handler and maps
      failures to stable codes in `capabilities.errors`
- [ ] Production command paths authenticate, authorize, rate-limit, optionally approve, and audit physical writes
- [ ] Unreachable-device behavior (an error from the handler call, not a boot-time failure) and the host's
      recovery policy are documented
- [ ] The mock lets a new developer run the Worker with zero real hardware
- [ ] Tests cover: a telemetry pull, a command that targets one device without touching its siblings, and a
      validation/device error surfacing as `status: 'FAILED'`
- [ ] A [Kernel-mediated test][test-a-worker] asserts the Worker reaches `READY`, exposes its device IDs, and serves
      telemetry through `createMdkClient`
- [ ] `npm run lint` and your test suite are wired into your own CI

## Troubleshooting

Two distinct phases can fail, and telling them apart matters: contract loading validates your `mdk-contract.json` and
resolves every handler path once, for the whole package; device instantiation `require()`s those handler files, once
per device, the first time that device's context opens.

**Contract loading**: `new WorkerRuntimeV2(dir, opts)` runs this synchronously before any device opens, and
[`loadContract(dir)`][mdk-worker-index] (Step 5) runs the identical check on its own:

| Error                                                                        | Diagnostic and remediation                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `ERR_WORKER_DIR_REQUIRED`                                                    | `WorkerRuntimeV2`'s first argument must be a non-empty directory string |
| `ERR_CONTRACT_DIR_REQUIRED`                                                  | `loadContract`'s argument must be a non-empty directory string   |
| `ERR_CONTRACT_NOT_FOUND: <file>: <message>`                                  | No `mdk-contract.json` at the package root; check the path       |
| `ERR_CONTRACT_INVALID_JSON: <file>: <message>`                               | `mdk-contract.json` does not parse; fix the JSON syntax           |
| `ERR_PLUGIN_CONTRACT_METADATA_MISSING`                                       | `metadata` is missing or not an object                            |
| `ERR_PLUGIN_CONTRACT_CAPABILITIES_MISSING`                                   | `capabilities` is missing or not an object                        |
| `ERR_PLUGIN_SECTION_NOT_ARRAY: <section>`                                    | `capabilities.telemetry` or `capabilities.commands` must be an array |
| `ERR_PLUGIN_ENTRY_NAME_MISSING: <section>`                                   | Give every telemetry/command entry a non-empty string `name`      |
| `ERR_PLUGIN_HANDLER_MISSING: <section>.<name>`                               | Add that entry's relative `handler` path                          |
| `ERR_PLUGIN_HANDLER_NOT_FOUND: <section>.<name>: <resolved path>: <message>` | No file resolves at that path relative to the package root        |
| `ERR_PLUGIN_DUPLICATE_NAME: <section>.<name>`                                | Rename or remove the duplicate entry in that section               |

**Device instantiation**: `runtime.start()` runs this per configured device (see
[`worker-runtime-v2.js`][worker-runtime-v2]), and [`createInstance`][mdk-worker-index] (Step 7) runs the identical
check for one device at a time in tests:

| Error                                                                     | Diagnostic and remediation                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `ERR_INSTANCE_HANDLER_NOT_FOUND: <device>: <section>.<name>: <handler path>` | The path that resolved fine at contract-load time no longer resolves inside this device's module context; check for a typo |
| `ERR_INSTANCE_HANDLER_LOAD_FAILED: <device>: <section>.<name>: <handler path>: <message>` | The handler file exists but throws while loading; the nested error names the real failure (a missing import, a syntax error) |
| `ERR_INSTANCE_HANDLER_NOT_FUNCTION: <device>: <section>.<name>: <handler path>` | The module must assign a function to `module.exports`             |

For errors from a live Kernel registration or requests once your Worker is actually hosted, see
[Troubleshooting][test-a-worker] in Test a Worker with MDK.

## Next steps

- List your Worker in the catalog once it meets the [listing criteria][listing-criteria], either:
  - [Raise an issue](https://github.com/tetherto/mdk/issues) and share the link to your Worker contract
  - Add a row to [`external-workers.json`][external-workers]
- Test your new [Worker's integration with MDK][test-a-worker]
- Understand the [security boundaries][security-boundaries]
- See your device in a dashboard and hand it to an agent by [running your Worker with the CLI][run-your-worker]

## Links

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->



[architecture]: ../../concepts/architecture.md
<!-- docs@tether.io: architecture → concepts/architecture -->

[install-pattern]: ../../../backend/workers/docs/install-pattern.md
<!-- docs@tether.io: install-pattern → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/install-pattern.md -->

[workers-concept]: ../../../backend/workers/README.md
<!-- docs@tether.io: workers-concept → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/README.md -->



[worker-template]: ../../../packages/cli/templates/worker/README.md
<!-- docs@tether.io: worker-template → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/templates/worker/README.md -->

[worker-template-manifest]: ../../../packages/cli/templates/worker/package.json
<!-- docs@tether.io: worker-template-manifest → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/templates/worker/package.json -->

[contract-schema]: ../../../backend/core/mdk-worker/mdk-contract.schema.json
<!-- docs@tether.io: contract-schema → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/mdk-contract.schema.json -->



[mdk-worker-index]: ../../../backend/core/mdk-worker/index.js
<!-- docs@tether.io: mdk-worker-index → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/index.js -->

[worker-runtime-v2]: ../../../backend/core/mdk-worker/lib/worker-runtime-v2.js
<!-- docs@tether.io: worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/lib/worker-runtime-v2.js -->

[mdk-worker-kit]: ../../../backend/core/mdk-worker/README.md#device-kit-tethertomdk-workerkit
<!-- docs@tether.io: mdk-worker-kit → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#device-kit-tethertomdk-workerkit -->

[create-module-context]: ../../../backend/core/mdk-worker/lib/module-context.js
<!-- docs@tether.io: create-module-context → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/lib/module-context.js -->

[worker-exports]: ../../../backend/core/mdk-worker/README.md#what-this-package-exports
<!-- docs@tether.io: worker-exports → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#what-this-package-exports -->

[worker-collector]: ../../../backend/core/mdk-worker/README.md#telemetry-collector
<!-- docs@tether.io: worker-collector → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#telemetry-collector -->

[kernel-device-metadata]: ../../../backend/core/kernel/README.md#device-metadata
<!-- docs@tether.io: kernel-device-metadata → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#device-metadata -->

[cli-security-checks]: ../../reference/command-line/cli.md#security-checks
<!-- docs@tether.io: cli-security-checks → reference/command-line/cli#security-checks -->

[worker-read-limit]: ../../../backend/core/mdk-worker/README.md#device-read-time-limit
<!-- docs@tether.io: worker-read-limit → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#device-read-time-limit -->

[agent-ready-sdk]: ../../reference/maintainers/agent-ready-sdk.md
<!-- docs@tether.io: agent-ready-sdk → https://github.com/tetherto/mdk/blob/v1.0.0/docs/reference/maintainers/agent-ready-sdk.md#what-this-monorepo-adds-on-top -->

[security-boundaries]: ../../concepts/security-boundaries.md
<!-- docs@tether.io: security-boundaries → concepts/security-boundaries -->

[test-a-worker]: test-a-worker.md
<!-- docs@tether.io: test-a-worker → guides/workers/test-a-worker -->

[test-a-worker-smoke]: test-a-worker.md#check-the-package
<!-- docs@tether.io: test-a-worker-smoke → guides/workers/test-a-worker#check-the-package -->

[pin-exact]: ../../reference/releases.md#where-fixes-ship
<!-- docs@tether.io: pin-exact → reference/releases#where-fixes-ship -->

[test-a-worker-install]: test-a-worker.md#install-mdk
<!-- docs@tether.io: test-a-worker-install → guides/workers/test-a-worker -->

[run-your-worker]: ../cli/run-your-worker.md
<!-- docs@tether.io: run-your-worker → guides/cli/run-your-worker -->

[listing-criteria]: ../../../CONTRIBUTING.md#listing-criteria
<!-- docs@tether.io: listing-criteria → support/community/contributing#listing-criteria -->

[external-workers]: ../../../backend/workers/external-workers.json
<!-- docs@tether.io: external-workers → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/external-workers.json -->
