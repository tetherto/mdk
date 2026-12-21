# Mock framework (`backend/workers/mock`)

A generic, layered foundation for device mocks. Provides a shared base plus composed transports, supporting a device mock
of just a few lines.

## Two axes

- **Inheritance (behavior):** `BaseMock` → `<category>.mock` → `<device>` leaf. The base owns all
  the boilerplate: the device CLI (built on `node:util` `parseArgs`, so a worker installed on its own needs no CLI
  library), mock-control-agent wiring, bulk-file expansion, initial-state
  loading, `--type` validation, the `{ state, start, stop, reset, exit }` lifecycle the control
  plane reads, and the `createServer` entry point. Category and leaf mocks add only behavior + a
  little config.
- **Composition (the wire):** `createTransport()` returns a transport adapter (`tcp` / `http` /
  `modbus` / `mqtt`). Transport does **not** line up with category — miners span encrypted-TCP +
  plain-TCP + HTTP, containers span HTTP + Modbus + MQTT — so it is composed in, not inherited.

## Layout

```text
backend/workers/mock/
├── base.mock.js            # BaseMock: shared foundation class
├── index.js                # Exports every base/transport/category class
├── mock-control-agent.js   # MockControlAgent: fastify control API over running mocks
├── transports/
│   ├── base.transport.js   # Contract: listen(host, port) / close() / get listening()
│   ├── tcp.transport.js    # raw net.Server (avalon plain; whatsminer external)
│   ├── http.transport.js   # fastify + auth (antspace, f2pool)
│   ├── modbus.transport.js # modbus-stream (abb, satec, schneider, seneca)
│   └── mqtt.transport.js   # mqtt client (bitdeer)
├── miner.mock.js           # Miner category mock
├── container.mock.js       # Container category mock
├── powermeter.mock.js      # Power-meter category mock
├── sensor.mock.js          # Sensor category mock
└── minerpool.mock.js       # Minerpool category mock
```

Device leaves stay in `backend/workers/<category>/<device>/mock/` and `require` their category mock
by relative path — the same convention the managers already use.

Whatsminer is a [vendor-built external Worker](../../../docs/reference/workers/supported-workers.md); there is no
in-repo Whatsminer mock leaf, though the generic `tcp` transport it speaks lives here.

## Coverage

All the device families run on the framework. A category that shares one wire (power meters, pools)
pins its transport; one whose vendors disagree (miners, containers) composes per leaf.

| Category (`*.mock.js`) | Transport | Devices                                                      |
| ---------------------- | --------- | ------------------------------------------------------------ |
| `miner`                | per-leaf  | Whatsminer (external; TCP, AES-encrypted + token), Avalon (TCP, plain cgminer), Antminer (external; HTTP, Digest auth) |
| `container`            | per-leaf  | Antspace (HTTP), Bitdeer (MQTT client)                       |
| `powermeter`           | Modbus    | ABB, Satec, Schneider                                        |
| `sensor` (extends `powermeter`) | Modbus | Seneca                                                 |
| `minerpool`            | HTTP      | F2Pool                                                       |

## Run

From the repo root, via the shared runner (comma-separated `type|device [port] [k=v]…`):

```text
npm run mock a1346 14030, b23 5071, f2pool 8061
```

bitdeer is an MQTT **client**, so it needs a broker reachable at its `--port` before it serves. A broker that
requires a login needs `--username` and `--password` (the shared MQTT transport reads them for any MQTT mock).

## Add a new device

A Modbus power meter ("Siemens") is just a leaf — the category already pins the transport:

```js
// backend/workers/power-meter/siemens/mock/server.js
const PowerMeterMock = require('../../../mock/powermeter.mock')
class SiemensMock extends PowerMeterMock {
  static dir = __dirname
  static TYPES = ['s7m']
  static defaultPort = 5020
}
module.exports = SiemensMock.expose(module) // -> { createServer }, and runs the CLI when invoked directly
```

plus `initial_states/default.js` (its register map).

A mock that takes its own flags declares them in `static extraCliOptions`, keyed by camelCase name. Each spec takes
only `type` (`string`, `number`, or `boolean`), `alias` (one character), `default`, and `description`. The CLI parser
is Node's `util.parseArgs`, not yargs, so yargs keys such as `choices`, `array`, `count`, `coerce`, and `demandOption`
are refused with `ERR_MOCK_CLI_OPTION` when the mock starts. A repeated flag keeps its last value. An undeclared flag
still reaches the mock's `ctx`, with a number or `true`/`false` value converted, as `powerW=17000` does through the
shared runner. A value with a leading zero or an integer too long to hold exactly stays a string, but declare an ID-like
option as `string` rather than rely on that. `--help` lists every declared flag, shared and
`extraCliOptions` alike, each with its type, description and default, then exits. An `extraCliOptions` entry named
`help` is refused with `ERR_MOCK_CLI_OPTION`. For a `miner`/`container` whose transport
isn't fixed by the category, also implement `createTransport()` to return the adapter it speaks
(see [`containers/antspace`](../containers/antspace/README.md) for HTTP, [`miners/avalon`](../miners/avalon/README.md) for TCP, [`containers/bitdeer`](../containers/bitdeer/README.md) for MQTT). A
brand-new wire protocol only needs one new `transports/<x>.transport.js` adapter.

## Errors

| Code                | Fires when                        | Fix                                      |
| ------------------- | --------------------------------- | ---------------------------------------- |
| `ERR_ABSTRACT`      | An abstract mock method is not overridden: `createTransport()`, `routes()`, or a transport's `listen()` | Implement the method named in the error message on your mock or transport |
| `ERR_MOCK_CLI_NUMBER` | A number flag such as `--port` is given no value, an empty value, or one that is not a finite number | Pass a number, for example `--port 10883` |
| `ERR_MOCK_CLI_OPTION` | An `extraCliOptions` spec uses a key other than `type`, `alias`, `default`, and `description`, a `type` other than `string`, `number`, and `boolean`, an alias longer than one character, or the reserved name `help` | Keep the spec to the supported keys, and map yargs-only features onto them in the mock |
| `ERR_MOCK_CLI_POSITIONAL` | The CLI gets a bare argument instead of a flag, such as `10883` instead of `--port 10883` | Pass every value with its flag |
| `ERR_INVALID_STATE` | A mock's `type` has no matching `initial_states/<type>.js` and no `default.js` | Add an initial-state file for the type, or a `default.js` |
| `ERR_UNSUPPORTED`   | A mock is constructed with a `type` not in its class's declared `TYPES`        | Use a `type` the mock declares in `TYPES` |
