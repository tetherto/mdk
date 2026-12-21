# @tetherto/mdk-worker-avalon

MDK Worker for Canaan Avalon Bitcoin miners. Supports the A1346 family.

## Supported models

| `model` value | Model |
|--------|-------|
| `a1346` | Avalon A1346 |

## Install

> [!NOTE]
> `@tetherto/mdk-worker-avalon` is not on npm. In an MDK project, `mdk onboard` installs it. To run it on its own, clone the MDK
> repository and install from its root:

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk && npm install
```

npm workspaces links `@tetherto/mdk-worker-avalon` into `node_modules`, so the `require` in the usage example
below resolves with no further step. The [Worker install pattern](../../docs/install-pattern.md) describes
what every Worker package ships and how to run one.

## Usage

The package is a directory-loaded Worker Plugin: [`mdk-contract.json`](mdk-contract.json) at its root plus the
handler files under `src/`, hosted by `WorkerRuntimeV2`. Declare it under `spec.workers` in `mdk.yaml` and `mdk run`
boots it, with one mock miner per device when `mock: true` is set:

```yaml
spec:
  workers:
    - name: avalon
      package: '@tetherto/mdk-worker-avalon'
      config:
        mock: true                       # start mock/server.js per device (dev only)
        devices:
          - id: AV-001
            opts: { address: 127.0.0.1, port: 14030, password: admin, type: miner-av-a1346 }
```

In your own Node.js process, point `WorkerRuntimeV2` at the package directory, here with one real device.
The sample reads the miner's password from `AVALON_PASSWORD`, exported or loaded with `node --env-file=.env`; with it unset, the Worker fails to start with an error that includes
[`ERR_DEVICE_CONFIG_INVALID`](#errors).

```js
const path = require('path')
const { getKernel, dhtFromProject } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-avalon/package.json')), {
  workerId: 'avalon-rack-3',
  storeDir: './store/avalon-rack-3',
  allowedKeys: [kernel.getClientPublicKey()],
  devices: [{ deviceId: 'AV-001', config: { address: '192.168.1.30', port: 4028, password: process.env.AVALON_PASSWORD } }],
  ...dhtFromProject(projectDir)
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

`dhtFromProject` joins the DHT the rest of the stack is on, reading what `mdk run` resolved from `spec.network.dht`. It returns
`{}` on the public HyperDHT, so it is safe to spread either way. A host that leaves it out always joins the public network, and
on a stack running a private bootstrap the Kernel then never reaches this Worker — its miners stay missing while every other
component looks healthy. See the [private DHT guide](../../../../docs/guides/deployment/private-dht.md).

The device list is fixed at construction: adding or removing a miner is a config edit and a restart. [USAGE.md](USAGE.md)
has the full option reference and the mock.

### Device options

`devices[].opts` in `mdk.yaml`, or each device's `config` in the host:

| Field                   | Required | Description                                                                              |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------- |
| `address`               | Yes      | Miner IPv4 address or hostname. `host` is accepted as an alias                           |
| `password`              | Yes      | Required by the Worker's own validation; the CGMiner wire protocol does not authenticate |
| `port`                  | No       | CGMiner API port. Defaults to `4028`                                                     |
| `type`                  | No       | Device type tag. Defaults to `miner-av-a1346`; resolves the rated W/TH/s for `snap`      |
| `nominalEfficiencyWThs` | No       | Overrides the rated efficiency table                                                     |
| `timeout`               | No       | Limit on one CGMiner request in milliseconds, TCP connect included. Defaults to `10000` |
| `connectTimeout`        | No       | Limit on the TCP connect alone in milliseconds, never above `timeout`. Defaults to `2000` |
| `conf.pools`            | No       | Pools `setupPools` applies when called without `pools`                                   |

`type`, `conf` and `pools` can also sit in the worker-level `config` block, where every device reads them unless it sets its own.

## Protocol

Avalon uses the native CGMiner TCP API on port 4028 (unauthenticated) and supports fan control, clock tuning, and pool reconfiguration through the same API.

> [!WARNING]
> The CGMiner API is plain TCP. Pool credentials and the miner admin password cross the network unencrypted, so keep
> miners and the Worker on an isolated management network.

The Worker rejects any command parameter (pool URL, pool worker name, password, IP, DNS, fan speed) that contains `,`, `|` or
a control character, before it sends anything to the miner.

## Telemetry

The `stats` and `estats` API calls are made once per poll sweep and shared by every channel. A miner that cannot be
reached fails the channel with an error code instead of returning a stale value.

| Field          | Unit | Description                                                              |
| -------------- | ---- | ------------------------------------------------------------------------ |
| `hashrate_avg` | TH/s | Average hashrate                                                         |
| `power`        | W    | Current power draw                                                       |
| `temperature`  | °C   | Average chip temperature                                                 |
| `fan_speed`    | rpm  | Average fan speed                                                        |
| `status`       |      | `mining` or `sleeping`                                                   |
| `uptime`       | s    | Seconds since last boot                                                  |
| `efficiency`   | J/TH | Power efficiency, i.e. W per TH/s (`efficiency_w_ths` in `snap`)         |
| `power_mode`   |      | `sleep`, `normal` or `high`                                              |
| `snap`         |      | Full structured snapshot (stats and config), the legacy metrics shape    |

The Worker Runtime polls every field above every 60 s (`telemetryPollIntervalMs` in `mdk-contract.json`) and stores the series,
so a fleet read through `mdkClient.pullSnapshot()` or `mdkClient.pullAggregate()` costs no device call. An operator overrides the
interval per instance in `mdk.yaml` under `spec.workers[].config` (`null` turns polling off).

A miner that does not answer gets a stored point of `{ error }` markers at every poll, so a snapshot shows the error rather than
its last reading, an aggregate leaves it out, and its `health` channel reports `reachable: false`. A request that gets no connection fails with
`ERR_MINER_UNREACHABLE` within `connectTimeout`, one that connects and gets no answer within `timeout`, and the requests
queued behind either fail with it at once.

A read of every channel sends six requests in turn through the miner's one-at-a-time queue (`summary`, `estats`, then `snap`'s
`version`, `summary`, `estats` and `pools`). A miner that does not answer a connect costs three `connectTimeout`s instead, 6 s by
default: `summary`, `estats` and `version` each fail on their own, and the rest fail with them. The Worker runtime's
[time limit](../../../core/mdk-worker/README.md#device-read-time-limit) bounds both:

- A poll gives the miner the poll interval, 60 s by default, so a slow miner (six replies of 3 s each in a test) still has its
  readings stored, and a miner that never answers is stored as `ERR_MINER_UNREACHABLE` on every channel
- A live read, through `mdkClient.pullTelemetry()`, stops at 8 s. A miner slower than about 1.3 s per reply answers the
  channels it reached and `ERR_DEVICE_TIMEOUT` for the rest. A miner that never answers a connect shows
  `ERR_MINER_UNREACHABLE` on every channel after about 6 s

The contract sets `telemetryConcurrency` to 16, so a poll, or a live read of every device, reads up to 16 miners at once
instead of one after another: each miner has its own address and the Worker opens one connection per request, so reading
one never waits on another, and up to 16 miners that do not answer cost one time limit together.

## Commands

| Command        | Parameters         | Description                                                            |
| -------------- | ------------------ | ---------------------------------------------------------------------- |
| `reboot`       |                    | Restart the miner (fire-and-forget: a rebooting miner never answers)   |
| `setPowerMode` | `mode: string`     | `sleep`, `normal`, or `high`, declared as the param's `enum` (fire-and-forget; `normal` and `high` reboot the miner) |
| `setLED`       | `enabled: boolean` | Toggle the locate LED                                                  |
| `setupPools`   | `pools: object`    | Configure pools; without `pools`, applies the configured `conf.pools`  |

A command that waits for the miner's answer fails with `ERR_MINER_UNREACHABLE` when the miner does not answer, within
`connectTimeout` when it does not connect and `timeout` otherwise: `setLED`, and `setupPools` called with `pools`. `reboot` and `setPowerMode` do not wait for an answer, since a miner
that reboots drops the connection, so they settle `SUCCESS` whether the miner is reachable or not; read the device back to
confirm them. `setupPools` without `pools` reports the failure in its result (`success: false`, `error_msg`).

## Health

**States:** `OK`, `DEGRADED`, `OFFLINE`

## Errors

| Code                        | Fires when                                                                                 | Fix                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `ERR_DEVICE_CONFIG_INVALID` | A device is declared without `address` or `password`                                       | Complete the device options                             |
| `ERR_MINER_UNREACHABLE`     | The CGMiner API connection is refused, fails, is not made within `connectTimeout`, or gets no answer within `timeout`; requests queued behind one that got no connection or no answer fail with it | Check the miner's power, address, port and network path |
| `ERR_MINER_READ_FAILED`     | The miner answers but the response cannot be read, or it closes the connection without a reply, as CGMiner does for a command it does not know | Check the firmware version                              |
| `ERR_INVALID_MODE`          | `setPowerMode` reaches the device with a mode other than `sleep`, `normal`, or `high` (a direct call that skips the contract `enum` check) | Pass a supported mode |
| `ERR_SET_POWER_MODE_INVALID` | `validateWriteAction()` checks a `setPowerMode` action whose mode is not `sleep`, `normal` or `high` | Pass a supported mode                                   |
| `ERR_INVALID_ARG_TYPE`      | `setLED` reaches the device with an `enabled` value that is not a boolean                  | Pass `enabled` as `true` or `false`                     |
| `ERR_COMMAND_ARG_INVALID`   | A pool, password, network or fan-speed parameter contains `,`, `\|` or a control character | Remove the character; the CGMiner API cannot carry it   |

## Testing

```bash
cd backend/workers/miners/avalon
npm test
```
