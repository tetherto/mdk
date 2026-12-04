# @tetherto/mdk-worker-antspace

MDK Worker for Antspace (Bitmain) mining container systems. Supports the HK3 and immersion-cooling models.

## Supported models

| `model` value | Model              | Description                        |
| ------------- | ------------------ | ---------------------------------- |
| `hk3`         | Antspace HK3       | Hyperscale liquid-cooled container |
| `immersion`   | Antspace immersion | Immersion cooling system           |

## Install

> [!IMPORTANT]
> `npm install @tetherto/mdk-worker-antspace` returns `E404`. The device Workers are not published to npm; they are
> workspace packages in the public MDK repository. Clone it and install from the repository root instead.

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk && npm install
```

npm workspaces links `@tetherto/mdk-worker-antspace` into `node_modules`, so the `require` in the usage example
below resolves with no further step. The [Worker install pattern](../../docs/install-pattern.md) describes
what every Worker package ships and how to run one.

## Usage

The package is a directory-loaded Worker Plugin: [`mdk-contract.json`](mdk-contract.json) at its root plus the
handler files under `src/`, hosted by `WorkerRuntimeV2`. Declare it under `spec.workers` in `mdk.yaml` and `mdk run`
boots it, with one mock container per device when `mock: true` is set:

```yaml
spec:
  workers:
    - name: antspace
      package: '@tetherto/mdk-worker-antspace'
      config:
        mock: true                       # start mock/server.js per device (dev only)
        devices:
          - id: HK3-001
            opts: { address: 127.0.0.1, port: 18001, model: hk3 }
```

In your own Node.js process, point `WorkerRuntimeV2` at the package directory, here with one real device:

```js
const path = require('path')
const { getKernel } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-antspace/package.json')), {
  workerId: 'antspace-rack-1',
  storeDir: './store/antspace-rack-1',
  allowedKeys: [kernel.getClientPublicKey()],
  devices: [{ deviceId: 'HK3-001', config: { address: '192.168.1.100', port: 18001, model: 'hk3' } }]
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

The device list is fixed at construction: adding or removing a container is a config edit and a restart.

The package's main export, `require('@tetherto/mdk-worker-antspace')`, is `{ Antspace, AntspaceHydro, AntspaceImmersion }`: the device classes, for a host that
drives a container without `WorkerRuntimeV2`. The [Worker install pattern](../../docs/install-pattern.md) sets that rule for every Worker package.

### Device options

`devices[].opts` in `mdk.yaml`, or each device's `config` in the host:

| Field     | Required | Description                                                                         |
| --------- | -------- | ----------------------------------------------------------------------------------- |
| `address` | Yes      | Container controller IPv4 address or hostname. `host` is accepted as an alias       |
| `port`    | Yes      | Controller HTTP API port                                                            |
| `model`   | Yes      | `hk3` or `immersion`. A legacy `type` tag (`container-as-hk3`) is accepted instead   |
| `timeout` | No       | Per-request timeout in milliseconds. Defaults to `10000`                            |
| `conf`    | No       | Device library settings, merged over the worker-level `conf`                        |

`model`, `timeout` and `conf` can also sit in the worker-level `config` block, where every device reads them unless it sets its own.

## Protocol

Antspace uses a REST HTTP API. The Worker polls the container management system for thermal and cooling status.

> [!WARNING]
> The Antspace API is plain HTTP with no authentication, so anyone who reaches it can read status and send cooling commands.
> Keep containers and the Worker on an isolated management network.

## Telemetry

The `coolerState` API call is made once per poll sweep and shared by every channel. A container that cannot be
reached fails the channel with an error code instead of returning a stale value.

| Field                | Unit | Description                                                           |
| -------------------- | ---- | --------------------------------------------------------------------- |
| `inlet_temp`         | °C   | Return liquid temperature                                             |
| `outlet_temp`        | °C   | Supply liquid temperature                                             |
| `liquid_supply_temp` | °C   | Liquid supply set temperature                                         |
| `cooling_status`     |      | `running` or `stopped`                                                |
| `snap`               |      | Full structured snapshot (stats and config), the legacy metrics shape |

The Worker Runtime polls every field above every 60 s (`telemetryPollIntervalMs` in `mdk-contract.json`) and stores the series,
so a fleet read through `mdkClient.pullSnapshot()` or `mdkClient.pullAggregate()` costs no device call. An operator overrides the
interval per instance in `mdk.yaml` under `spec.workers[].config` (`null` turns polling off).

## Commands

| Command                      | Parameters                       | Description                                                                                                     |
| ---------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `switchCoolingSystem`        | `enabled: boolean`               | Turn the cooling system on or off                                                                               |
| `resetCoolingSystem`         |                                  | Reset the cooling system                                                                                        |
| `setLiquidSupplyTemperature` | `temperature: number` (0-100 °C) | Set the coolant supply temperature set point. 0-100 °C is a sanity limit, not the controller's documented range |
| `switchContainer`            | `enabled: boolean`               | Declared by the contract; the controller has no endpoint for it                                                 |
| `switchSocket`               | `args: object`                   | Declared by the contract; the controller has no endpoint for it                                                 |

## Health

**States:** `OK`, `DEGRADED`, `OFFLINE`

## Mock server

Run the mock standalone. The model `type` (`hk3` or `immersion`, case-insensitive) is the first argument:

```bash
npm run mock hk3
node mock/server.js --type hk3 --port 18001   # custom port/flags: run the server directly
```

Programmatic:

```js
const asMock = require('@tetherto/mdk-worker-antspace/mock/server')
asMock.createServer({ port: 18001, host: '127.0.0.1', type: 'hk3' })
```

## Errors

| Code                        | Fires when                     | Fix                                 |
| --------------------------- | ------------------------------ | ----------------------------------- |
| `ERR_DEVICE_CONFIG_INVALID` | A device is declared without `address` or `port`  | Complete the device options |
| `ERR_MODEL_INVALID`         | The `model` is not a supported Antspace model  | Use one of the [supported Antspace models](#supported-models) |
| `ERR_CONTAINER_UNREACHABLE` | The HTTP connection to the controller fails or times out | Check the controller's power, address, port, and network path  |
| `ERR_CONTAINER_READ_FAILED` | The controller answers with an error status, or `coolerState` is not ok | Check the controller firmware and its API |
| `ERR_NO_IMPL`               | `switchContainer` or `switchSocket` is called | Use `switchCoolingSystem`; the controller has no such endpoint |
| `E_COOLING_FAIL`            | The cooling system reports a failure | Check the pump and fan fault flags in `container_specific` |

## Testing

```bash
cd backend/workers/containers/antspace
npm test
```
