# Workers/power-meter

Power metering Workers. These Workers connect to electrical measurement devices, exposing power consumption data through the MDK Protocol. They enable per-container and per-rack power monitoring alongside miner telemetry.

## Packages

| Directory                     | Package   | Device                                                |
| ----------------------------- | --------- | ----------------------------------------------------- |
| [`abb/`](./abb/README.md)     | `@tetherto/mdk-worker-abb` | ABB B23, B24, M1M20, M4M20, REU615 (Modbus TCP) |
| [`satec/`](./satec/README.md) | `@tetherto/mdk-worker-satec` | Satec PM180 (Modbus TCP) |
| [`schneider/`](./schneider/README.md) | `@tetherto/mdk-worker-schneider` | Schneider meters (Modbus TCP) |

## Common telemetry

All hardware power meter Workers report 3-phase electrical measurements:

| Field              | Unit   | Description             |
| ------------------ | ------ | ----------------------- |
| `voltage_v1/v2/v3` | V      | Per-phase voltage       |
| `current_i1/i2/i3` | A      | Per-phase current       |
| `active_power`     | W      | Total real power        |
| `reactive_power`   | var    | Total reactive power    |

SATEC and Schneider additionally report `power_factor` and `frequency`.

## Protocol

All meters use **Modbus TCP**.

## Quickstart

```js
const path = require('path')
const { getKernel } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-abb/package.json')), {
  workerId: 'abb-rack-1',
  storeDir: './store/abb-rack-1',
  allowedKeys: [kernel.getClientPublicKey()],
  devices: [{ deviceId: 'ABB-A', config: { address: '192.168.1.150', port: 502, unitId: 1, model: 'b23' } }]
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

## Deployment topology

Typically one power meter Worker manages 1–2 meters, one per container:

```text
container-A
├── 10x miners (whatsminer Worker)
├── ABB B23 (power-meter/abb Worker)   ← monitors container-A power intake
└── Seneca sensor (temperature Worker)
```
