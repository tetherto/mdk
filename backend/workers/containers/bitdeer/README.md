# @tetherto/mdk-worker-bitdeer

MDK Worker for Bitdeer D40 mining containers. The containers dial into an MQTT broker the Worker serves. Supports the
A1346, M30, M56, and S19XP container variants.

## Supported models

| `model` value | Model                                   |
| ------------- | --------------------------------------- |
| `a1346`       | D40 container for Avalon A1346 miners   |
| `m30`         | D40 container for Whatsminer M30 miners |
| `m56`         | D40 container for Whatsminer M56 miners |
| `s19xp`       | D40 container for Antminer S19XP miners |

## Install

> [!IMPORTANT]
> `npm install @tetherto/mdk-worker-bitdeer` returns `E404`. The device Workers are not published to npm; they are
> workspace packages in the public MDK repository. Clone it and install from the repository root instead.

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk && npm install
```

npm workspaces links `@tetherto/mdk-worker-bitdeer` into `node_modules`, so the `require` in the usage example
resolves with no further step. The [Worker install pattern](../../docs/install-pattern.md) describes
what every Worker package ships and how to run one.

## Usage

The package is a directory-loaded Worker Plugin: [`mdk-contract.json`](mdk-contract.json) at its root plus the
handler files under `src/`, hosted by `WorkerRuntimeV2`. Declare it under `spec.workers` in `mdk.yaml` and `mdk run`
boots it, with one mock container per device when `mock: true` is set:

```yaml
spec:
  workers:
    - name: bitdeer
      package: '@tetherto/mdk-worker-bitdeer'
      config:
        mock: true                       # start mock/server.js per device (dev only)
        devices:
          - id: D40-M56-001
            opts: { host: 127.0.0.1, port: 10883, containerId: D40-M56-001, model: m56 }
```

In your own Node.js process, point `WorkerRuntimeV2` at the package directory, here with one real device:

```js
const path = require('path')
const { getKernel } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-bitdeer/package.json')), {
  workerId: 'bitdeer-rack-1',
  storeDir: './store/bitdeer-rack-1',
  allowedKeys: [kernel.getClientPublicKey()],
  config: { model: 'm56', mqttHost: '10.20.0.5', mqttPort: 10883 },
  devices: [{
    deviceId: 'D40-M56-001',
    config: {
      containerId: 'D40-M56-001',
      mqttCredentials: { username: 'd40-m56-001', password: process.env.D40_M56_001_MQTT_PASSWORD }
    }
  }]
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

The device list is fixed at construction: adding or removing a container is a config edit and a restart.

The package's main export, `require('@tetherto/mdk-worker-bitdeer')`, is `{ Bitdeer }`: the device class, for a host that
drives a container without `WorkerRuntimeV2`. The [Worker install pattern](../../docs/install-pattern.md) sets that rule for every Worker package.

### Device options

`devices[].opts` in `mdk.yaml`, or each device's `config` in the host:

| Field             | Required | Description                                                                                       |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `containerId`     | Yes      | The D40's container ID, the prefix of every MQTT topic it publishes and subscribes to            |
| `model`           | No       | One of the [supported models](#supported-models); falls back to `type`, then the Worker `model`  |
| `type`            | No       | Legacy tag (`container-bd-d40-m56`) or mock type (`d40_m56`); its model suffix is used            |
| `port`            | No       | Port of the broker this container dials. Falls back to the Worker `mqttPort`, then `10883`        |
| `mqttHost`        | No       | Address the broker binds. Falls back to the Worker `mqttHost`, then `host`, then `0.0.0.0`        |
| `host`            | No       | Bind address used when no `mqttHost` is set; `mdk run` sets it for the mock                       |
| `mqttCredentials` | No       | `{ username, password }` this container logs in with                                              |
| `stateWaitMs`     | No       | How long a freshly loaded device waits for its container's first publish. Default `5000`          |
| `conf`            | No       | Container settings merged over the Worker `conf` (`delay`, the pause after each command in ms)   |

### Worker config

`spec.workers[].config` in `mdk.yaml`, or `config` in the host, shared by every device:

| Field             | Description                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| `model`           | Default model for devices that set none                                                                           |
| `mqttPort`        | Default broker port                                                                                               |
| `mqttHost`        | Default broker bind address                                                                                       |
| `mqttCredentials` | `{ [containerId]: { username, password } }`, the per-container logins in one map                                  |
| `mqttTls`         | [`tls.createServer`](https://nodejs.org/api/tls.html#tlscreateserveroptions-secureconnectionlistener) options (`key`, `cert` as PEM strings); the broker then serves MQTTS |
| `stateWaitMs`     | Default for the device option of the same name                                                                    |
| `conf`            | Container settings every device starts from                                                                       |

## Protocol

The D40 is an MQTT client: it dials a broker the Worker serves, publishes its status topics, and subscribes to its
command topics. The Worker starts one broker per listen address (bind host and port) and every device on that address
shares it, so one port serves a whole rack. The first device to load starts the broker; the others register their
`containerId` and credentials on it.

Reads come from each container's last publish. A device is online while its container has published within the last
30 s and its MQTT client is still connected; a disconnect marks it offline at once. Every read and command on an offline
device fails with `ERR_OFFLINE`.

The broker confines every client to a single registered container:

| Client action                                          | Result                                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------------- |
| Publish `<containerId>RunningInfo`, `PDUData`, `MainData`, `TacticsData` or `ParameterData` | Allowed for the client's own container |
| Subscribe to `<containerId>PumpOperate`, `PDUOperate`, `CoolerOperate`, `TacticsSet`, `ParameterSet` or `RunningOperate` | Allowed for the client's own container (exact topic only) |
| Publish to a command topic                             | Refused, and the client is disconnected                                     |
| Subscribe to a wildcard, `$SYS`, or another container's topic | Refused with SUBACK `128`                                            |
| Use a `containerId` that is not a registered device    | Refused                                                                     |
| Use a `containerId` another open anonymous connection holds | Refused: a telemetry publish disconnects the client, a subscribe gets SUBACK `128` |
| Publish a payload that is not valid JSON               | Dropped and logged under the `debug` namespace                              |

With `mqttCredentials`, a client's login decides its container. Without it, the broker accepts anonymous clients and binds
each connection to the first container it publishes or subscribes as, unless another open connection already holds that
container. The container is free again once that connection closes.

> [!WARNING]
> Without `mqttCredentials`, any host that reaches the broker port can connect as any registered container that has no
> open connection, such as one that is offline or restarting, then send that container's telemetry and receive its
> commands. Set `mqttCredentials`, bind `mqttHost` to the container network
> interface, and use `mqttTls` where the containers support MQTTS. An anonymous broker on a non-loopback address logs a
> warning at startup.

## Telemetry

| Field             | Unit | Description                     |
| ----------------- | ---- | ------------------------------- |
| `container_power` | W    | Total container power draw      |
| `temperature`     | °C   | Container ambient temperature   |
| `tank_status`     | None | Cooling tank operational status |
| `exhaust_status`  | None | Exhaust fan system status       |

The Worker Runtime polls every field above every 60 s (`telemetryPollIntervalMs` in `mdk-contract.json`) and stores the series,
so a fleet read through `mdkClient.pullSnapshot()` or `mdkClient.pullAggregate()` costs no device call. An operator overrides the
interval per instance in `mdk.yaml` under `spec.workers[].config` (`null` turns polling off).

## Commands

| Command                  | Parameters                              | Description                                                          |
| ------------------------ | --------------------------------------- | -------------------------------------------------------------------- |
| `switchContainer`        | `enabled: boolean`                      | Start or stop the container                                          |
| `switchSocket`           | `args: [pduIndex, socketIndex, enabled][]` | Switch PDU sockets; indices are strings such as `'1-1'`, `'1'`       |
| `switchCoolingSystem`    | `enabled: boolean`                      | Turn both dry coolers and both tanks on or off                       |
| `setTankEnabled`         | `tankIndex: 1 or 2`, `status: boolean`  | Enable or disable one cooling tank                                   |
| `setAirExhaustEnabled`   | `status: boolean`                       | Enable or disable the exhaust fans                                   |
| `resetAlarm`             | None                                    | Clear the active alarm                                               |
| `setTemperatureSettings` | `settings: object`                      | Update thresholds: `coldOil`, `hotOil`, `coldWater`, `hotWater`, `coldOilSet`, `exhaustFan`, `pressureAlarm` |

Each command validates its own params and publishes to the container's command topic. `WorkerRuntimeV2` has no
per-command approval count, so restrict `setTemperatureSettings` through RBAC.

## Health

**States:** `OK`, `DEGRADED`, `OFFLINE`

The runtime's `health` channel reports each device from its own telemetry polls: a container that is offline or whose
broker failed to start reports the `ERR_*` from its last poll.

## Mock server

The mock is an MQTT client, not a standalone server: it publishes canned D40 telemetry into the Worker's broker and
reconnects until the broker is up, so it can start before or after the Worker. The model `type` (`d40_m56`, `d40_m30`,
`d40_a1346` or `d40_s19xp`, or the plugin's bare `m56`) is the first argument. `--id` sets the container ID the mock
publishes under (the MQTT topic prefix, default `C024_D40`) and `--port` the broker port it connects to (default
`10883`); npm needs the `--` separator before any flags:

```bash
npm run mock d40_m56
npm run mock d40_m56 -- --port 10883 --id C024_D40
node mock/server.js --type d40_m56 --port 10883 --id C024_D40   # custom flags: run the server directly
```

Programmatic, with the same opts the plugin takes (`containerId` stands in for `id`, `model` for `type`):

```js
const bdMock = require('@tetherto/mdk-worker-bitdeer/mock/server')
bdMock.createServer({ host: '127.0.0.1', port: 10883, containerId: 'C024_D40', model: 'm56' })
```

The mock connects anonymously unless it has a login, so a Worker with `mqttCredentials` refuses it. Pass the container's
credentials with `--username` and `--password`, or as `username` and `password` in the programmatic opts. Given
`mqttCredentials` instead, the mock reads either the device's `{ username, password }` or the Worker-level map keyed by its
container ID. A refused login is logged once and the mock keeps retrying:

```bash
node mock/server.js --type d40_m56 --port 10883 --id D40-M56-001 --username d40-m56-001 --password "$D40_M56_001_MQTT_PASSWORD"
```

## Errors

| Code                           | Fires when                                                                        | Fix                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `ERR_DEVICE_CONFIG_INVALID`    | A device has no `containerId`                                                     | Set `containerId` in the device opts                                        |
| `ERR_MODEL_INVALID`            | Neither `model`, `type` nor the Worker `model` names a supported model            | Use one of the [supported models](#supported-models)                        |
| `ERR_MQTT_CREDENTIALS_INVALID` | Credentials are not non-empty `{ username, password }` strings, or a username repeats on one broker | Give every container its own non-empty `username` and `password` |
| `ERR_MQTT_AUTH_FAILED`         | With `mqttCredentials` set, a client connects to the broker with a username and password that match no container's entry. The broker refuses the login (MQTT CONNACK code 4) and closes the connection; the code itself is not sent or logged | Give the container the credentials registered for it |
| `ERR_MQTT_PUBLISH_DENIED`      | A broker client publishes to a command topic, to the telemetry of a container it is not bound to, or to a topic under another container's prefix. The broker drops the client's connection; the code itself is not sent or logged | Publish only the container's own telemetry topics |
| `ERR_MQTT_BIND_FAILED`         | The broker cannot listen on its address: the port is in use, the host is not local, or `mqttTls` is invalid | Free the port, fix `mqttHost`, or fix the TLS options, then restart |
| `ERR_OFFLINE`                  | The container has not published in the last 30 s, has disconnected, or never connected within `stateWaitMs` | Check that the container reaches the broker port and logs in |
| `ERR_CONTAINER_CALL_FAILED`    | A read or command fails for any other reason; the message carries the cause      | Read the cause in the message                                               |
| `ERR_SWITCH_*_INVALID`, `ERR_TANK_*_INVALID`, `ERR_AIR_EXHAUST_STATUS_INVALID`, `ERR_TEMPERATURE_SETTINGS_INVALID` | A command's params have the wrong type or range | Send the params in the [command table](#commands) |

## Testing

```bash
cd backend/workers/containers/bitdeer
npm test
```
