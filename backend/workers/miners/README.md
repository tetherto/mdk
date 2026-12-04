# Workers/miners

Bitcoin ASIC miner Workers. Each is a directory-loaded Worker package (`mdk-contract.json` plus handler files) hosted
on [`WorkerRuntimeV2`][mdk-worker-runtime-v2], with its vendor device driver built on the `Miner` class from
[`@tetherto/mdk-worker/kit`][mdk-worker-kit].

## Packages

| Directory | Package | Models |
|-----------|---------|--------|
| [`avalon/`](./avalon/README.md) | `@tetherto/mdk-worker-avalon` | A1346 and variants |

Antminer and Whatsminer are partner-maintained, not shipped here — see [Run an Antminer Worker][run-antminer-worker]
and [Run a Whatsminer Worker][run-whatsminer-worker] for how they're hosted.

## Package shape

Every package here follows the same layout:

```text
miners/<vendor>/
  mdk-contract.json    # the Worker Plugin contract WorkerRuntimeV2 loads
  src/
    device.js          # per-device setup for the handlers
    telemetry/*.js
    commands/*.js
  lib/                 # the vendor device driver, a `Miner` subclass
  mock/                # a standalone mock of the vendor's native API
  index.js             # exports the driver class for hosts that drive a device without the runtime
```

## Common telemetry fields

Every miner Worker shipped here declares these telemetry fields; its `mdk-contract.json` is the full list:

| Field          | Unit | Description                                 |
|----------------|------|---------------------------------------------|
| `hashrate_avg` | TH/s | Average hashrate                            |
| `power`        | W    | Current power draw                          |
| `temperature`  | °C   | Average chip temperature                    |
| `fan_speed`    | rpm  | Average fan speed                           |
| `status`       |      | Device status                               |
| `uptime`       | s    | Seconds since last boot                     |
| `efficiency`   | J/TH | Power efficiency                            |
| `power_mode`   |      | Current power mode                          |
| `snap`         |      | Full structured snapshot (stats and config) |

## Common commands

Every miner Worker shipped here declares these commands; its `mdk-contract.json` is the full list:

| Command        | Parameters         | Description                          |
|----------------|--------------------|--------------------------------------|
| `reboot`       |                    | Restart the miner (2 to 3 min downtime) |
| `setPowerMode` | `mode: string`     | Change the power mode                |
| `setLED`       | `enabled: boolean` | Toggle the physical LED indicator    |
| `setupPools`   | `pools: object`    | Configure mining pools               |

No miner Worker shipped here serves device provisioning (`registerThing`, `updateThing`, `forgetThings`), Worker
settings (`saveSettings`) or device comments (`saveComment`, `editComment`, `deleteComment`). Those are
[store services][worker-runtime-store] built-ins, served only by a legacy Worker that injects them.

### Power mode names

`@tetherto/mdk-worker/kit` exports `constants.POWER_MODE` (`low`, `normal`, `high`, `sleep`) as the shared vocabulary the Thing
layer reports in `power_mode` telemetry. What a given firmware accepts on `setPowerMode` is vendor vocabulary: one
firmware's `high` is another's `high_performance`. Each contract lists its accepted names in the `setPowerMode` `mode`
param's `enum`, and the Kernel and WorkerRuntime reject any other value with `ERR_PARAM_ENUM: mode` before the command is
queued. Read the names from `mdkClient.getCapabilities(deviceId)` rather than hardcoding them.

| Worker            | Accepted `mode` values    | Notes                                                     |
| ----------------- | ------------------------- | --------------------------------------------------------- |
| [Avalon](avalon/) | `sleep`, `normal`, `high` | `normal` and `high` reboot the miner; `sleep` is soft off |

## Health states

Every miner contract shipped here declares `OK`, `DEGRADED`, `OFFLINE`.

## Quickstart

The sample reads the miner's password from `AVALON_PASSWORD`, exported or loaded with `node --env-file=.env`; with it unset, the Worker fails to start with an error that includes
[`ERR_DEVICE_CONFIG_INVALID`](avalon/README.md#errors).

```js
const path = require('path')
const { getKernel } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-avalon/package.json')), {
  workerId: 'avalon-rack-1',
  storeDir: './store/avalon-rack-1',
  allowedKeys: [kernel.getClientPublicKey()],
  devices: [{ deviceId: 'AV-001', config: { address: '192.168.1.10', port: 4028, password: process.env.AVALON_PASSWORD } }]
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

The device list is fixed at construction: adding or removing a miner is a config edit and a restart. Each package's
own `USAGE.md` (e.g. [avalon][avalon-usage]) documents its device options and mock; with `mdk run`, the same device
list sits under the Worker's `config.devices` in `mdk.yaml`.

## Links

[mdk-worker-runtime-v2]: ../../core/mdk-worker/lib/worker-runtime-v2.js
<!-- docs@tether.io: mdk-worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/mdk-worker/lib/worker-runtime-v2.js -->

[mdk-worker-kit]: ../../core/mdk-worker/README.md#device-kit-tethertomdk-workerkit
<!-- docs@tether.io: mdk-worker-kit → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/mdk-worker/README.md#device-kit-tethertomdk-workerkit -->

[worker-runtime-store]: ../../core/mdk-worker/README.md#store-services
<!-- docs@tether.io: worker-runtime-store → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/mdk-worker/README.md#store-services -->

[run-whatsminer-worker]: ../../../docs/guides/miners/run-whatsminer-worker.md
<!-- docs@tether.io: run-whatsminer-worker → https://github.com/tetherto/mdk/blob/v0.15.0/docs/guides/miners/run-whatsminer-worker.md -->

[run-antminer-worker]: ../../../docs/guides/miners/run-antminer-worker.md
<!-- docs@tether.io: run-antminer-worker → https://github.com/tetherto/mdk/blob/v0.15.0/docs/guides/miners/run-antminer-worker.md -->

[avalon-usage]: ./avalon/USAGE.md
<!-- docs@tether.io: avalon-usage → https://github.com/tetherto/mdk/blob/v0.15.0/backend/workers/miners/avalon/USAGE.md -->
