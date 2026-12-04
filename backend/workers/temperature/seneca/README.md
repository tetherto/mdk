# @tetherto/mdk-worker-seneca

MDK Worker for Seneca temperature sensors. Reads ambient temperature via Modbus TCP. Supports the Z-4RTD-2 model.

## Supported models

Single device family, so the Worker takes no `model` option.

## Install

> [!IMPORTANT]
> `npm install @tetherto/mdk-worker-seneca` returns `E404`. The device Workers are not published to npm; they are
> workspace packages in the public MDK repository. Clone it and install from the repository root instead.

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk && npm install
```

npm workspaces links `@tetherto/mdk-worker-seneca` into `node_modules`, so the `require` in the usage example
below resolves with no further step. See [the Worker install pattern](../../docs/install-pattern.md) for
what every Worker package ships and how to run one.

## Usage

The package is a directory-loaded Worker Plugin: [`mdk-contract.json`](mdk-contract.json) at its root plus the
handler files under `src/`, hosted by `WorkerRuntimeV2`. Declare it under `spec.workers` in `mdk.yaml` and `mdk run`
boots it, with one mock sensor per device when `mock: true` is set:

```yaml
spec:
  workers:
    - name: seneca
      package: '@tetherto/mdk-worker-seneca'
      config:
        mock: true                       # start mock/server.js per device (dev only)
        devices:
          - id: SEN-001
            opts: { address: 127.0.0.1, port: 15050, unitId: 0, register: 3 }
```

In your own Node.js process, point `WorkerRuntimeV2` at the package directory, here with one real device:

```js
const path = require('path')
const { getKernel } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-seneca/package.json')), {
  workerId: 'seneca-rack-1',
  storeDir: './store/seneca-rack-1',
  allowedKeys: [kernel.getClientPublicKey()],
  devices: [{ deviceId: 'SEN-001', config: { address: '192.168.1.200', port: 502, unitId: 0, register: 3 } }]
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

The device list is fixed at construction: adding or removing a sensor is a config edit and a restart.

The package's main export, `require('@tetherto/mdk-worker-seneca')`, is `{ SenecaSensor }`: the device class, for a host that
drives a sensor without `WorkerRuntimeV2`. The [Worker install pattern](../../docs/install-pattern.md) sets that rule for every Worker package.

### Device options

`devices[].opts` in `mdk.yaml`, or each device's `config` in the host:

| Field      | Required | Description                                                        |
| ---------- | -------- | ------------------------------------------------------------------ |
| `address`  | Yes      | Sensor IPv4 address or hostname. `host` is accepted as an alias    |
| `port`     | Yes      | Modbus TCP port, `502` on a real sensor                            |
| `unitId`   | Yes      | Modbus unit ID of the sensor on the bus                            |
| `register` | Yes      | Holding register of the temperature channel to read                |
| `timeout`  | No       | Modbus read timeout in milliseconds. Defaults to `5000`            |

`timeout` can also sit in the worker-level `config` block, where every device reads it.

## Protocol

Modbus TCP on port 502 (configurable). The `unitId` and `register` identify the measurement channel on the device.

## Telemetry

One Modbus read serves every channel of a poll sweep. A sensor that cannot be read fails the channel with an error
code instead of returning a stale value, which is what the runtime's `health` channel reports on.

| Field         | Unit | Description                                                                |
| ------------- | ---- | -------------------------------------------------------------------------- |
| `temperature` | °C   | Temperature reading from the sensor's register                             |
| `snap`        |      | Full structured snapshot (stats and config), the legacy metrics shape      |

The Worker Runtime polls every field above every 30 s (`telemetryPollIntervalMs` in `mdk-contract.json`) and stores the series,
so a fleet read through `mdkClient.pullSnapshot()` or `mdkClient.pullAggregate()` costs no device call. An operator overrides the
interval per instance in `mdk.yaml` under `spec.workers[].config` (`null` turns polling off).

## Health

**States:** `OK`, `DEGRADED`, `OFFLINE`

A raw reading of 850.0 is the sensor's fault sentinel (an open RTD circuit). The `snap` channel reports it as status
`error`, and the `temperature` channel fails with `ERR_SENSOR_FAULT`.

## Errors

| Code                        | Fires when                        | Fix                             |
| --------------------------- | --------------------------------- | ------------------------------- |
| `ERR_DEVICE_CONFIG_INVALID` | A device is declared without `address`, `port`, `unitId` or `register` | Complete the device options |
| `ERR_SENSOR_UNREACHABLE`    | The Modbus TCP connection fails or times out | Check the sensor's power, address, port, and network path |
| `ERR_SENSOR_READ_FAILED`    | The sensor answers but the register holds no reading | Check `unitId` and `register` |
| `ERR_SENSOR_FAULT`          | The sensor returns the 850.0 fault sentinel | Check the RTD probe and its wiring  |

## Mock server

Run the mock standalone. The model `type` is the first argument (case-insensitive):

```bash
npm run mock seneca
```

Programmatic:

```js
const senMock = require('@tetherto/mdk-worker-seneca/mock/server')
senMock.createServer({ host: '127.0.0.1', port: 502, type: 'seneca' })
```

## Errors

| Code                        | Fires when                              | Fix                        |
| --------------------------- | --------------------------------------- | -------------------------- |
| `ERR_DEVICE_CONFIG_INVALID` | A device is connected without `address`, `port`, `unitId`, or `register` in its config | Provide all four in the device config - |
| `ERR_NO_CLIENT`             | `SenecaSensor` is built without `getClient`. The Worker Plugin always passes one, so only a host that builds the class itself meets this code. | Pass `getClient` |
| `ERR_NO_VALUE`              | A read of the temperature register returns no value. The snapshot reports it in `stats.errors` with `status: error`; nothing is thrown to the caller. | Check the device's `address`, `port`, `unitId`, and `register` |

## Testing

```bash
cd backend/workers/temperature/seneca
npm test
```
