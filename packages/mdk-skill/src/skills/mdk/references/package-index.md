# Package ↔ folder index

Load this before referencing any `@tetherto/mdk-*` package or repo path.
Use only names that appear here — inventing package names is the #1 drift
failure. Paths are relative to the monorepo root.

## Core ([`backend/core/`](../../../../../../backend/core/README.md))

| Package                 | Folder                                                             | What it is                                                |
| ----------------------- | ------------------------------------------------------------------ | --------------------------------------------------------- |
| `@tetherto/mdk-core`    | [`backend/core/mdk`](../../../../../../backend/core/mdk/README.md) | Lifecycle glue (`getKernel`, `startGateway`, `waitForDiscovery`, `startServices`, default topic file helpers); no generic `startWorker`, `WorkerRuntimeV2` hosts each Worker package by directory |
| `@tetherto/mdk-kernel`  | [`backend/core/kernel`](../../../../../../backend/core/kernel/README.md) | The Kernel: 8 orchestration modules over the MDK Protocol |
| `@tetherto/mdk-protocol` | [`backend/core/protocol`](../../../../../../backend/core/protocol/README.md) | MDK Protocol: envelope, action set, payload and parameter validators, command states, device metadata rules; no dependencies |
| `@tetherto/mdk-worker`  | [`backend/core/mdk-worker`](../../../../../../backend/core/mdk-worker/index.js) | Worker Runtime: `WorkerRuntime`, `loadPlugin`, contract schema; `@tetherto/mdk-worker/kit` holds the device classes, store-backed services, `libStats` and `HttpClient` |
| `@tetherto/mdk-gateway` | [`backend/core/gateway`](../../../../../../backend/core/gateway/README.md) | HTTP Gateway in front of the Kernel                |
| `@tetherto/mdk-client`  | [`backend/core/client`](../../../../../../backend/core/client/README.md) | Consumer client library                              |
| `@tetherto/mdk-mcp`     | [`backend/core/mcp`](../../../../../../backend/core/mcp/README.md) | MCP server: exposes MDK data/actions to AI agents as tools |
| `@tetherto/mdk-app-runtime` | [`backend/core/app-runtime`](../../../../../../backend/core/app-runtime/README.md) | App runtime: runs one app's controllers in its own process and serves them to the Gateway over HRPC |

## Workers ([`backend/workers/`](../../../../../../backend/workers/README.md))

| Package                         | Folder                                                                                           | Device protocol          |
| ------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------ |
| `@tetherto/mdk-worker-avalon`   | [`backend/workers/miners/avalon`](../../../../../../backend/workers/miners/avalon/README.md) | CGMiner ASCII over TCP       |
| `@tetherto/mdk-worker-abb`      | [`backend/workers/power-meter/abb`](../../../../../../backend/workers/power-meter/abb/README.md) | Modbus TCP               |
| `@tetherto/mdk-worker-satec`    | [`backend/workers/power-meter/satec`](../../../../../../backend/workers/power-meter/satec/README.md) | Modbus TCP           |
| `@tetherto/mdk-worker-schneider` | [`backend/workers/power-meter/schneider`](../../../../../../backend/workers/power-meter/schneider/README.md) | Modbus TCP  |
| `@tetherto/mdk-worker-seneca`   | [`backend/workers/temperature/seneca`](../../../../../../backend/workers/temperature/seneca/README.md) | Modbus TCP         |
| `@tetherto/mdk-worker-antspace` | [`backend/workers/containers/antspace`](../../../../../../backend/workers/containers/antspace/README.md) | HTTP JSON        |
| `@tetherto/mdk-worker-bitdeer`  | [`backend/workers/containers/bitdeer`](../../../../../../backend/workers/containers/bitdeer/README.md) | MQTT               |
| `@tetherto/mdk-worker-f2pool`   | [`backend/workers/minerpools/f2pool`](../../../../../../backend/workers/minerpools/f2pool/README.md) | Pool HTTP API        |
| `@tetherto/mdk-worker-mock` | [`backend/workers/mock`](../../../../../../backend/workers/mock/README.md) | Shared device-mock framework (BaseMock, category mocks, transports) |

Whatsminer support is the external [`whatsminer-mdk-worker`](https://github.com/whatsminer/whatsminer-mdk-worker) contract plugin
(CGMiner JSON over TCP, AES-encrypted), hosted directly on `WorkerRuntimeV2` via a thin per-deployment adapter
([`whatsminer-adapter.js`](../../../../../../examples/mvp-site/backend/whatsminer-adapter.js)). Antminer support is likewise the external
[`antminer-mdk-worker`](https://github.com/bitmain-official/antminer-mdk-worker) contract plugin (HTTP CGI, Digest auth), hosted the same
way ([`antminer-adapter.js`](../../../../../../examples/mvp-site/backend/antminer-adapter.js)). Ocean pool support is likewise the external
[`ocean-mdk-worker`](https://github.com/OCEAN-xyz/mdk-wrk-minerpool-ocean) contract plugin (Ocean HTTP API, optional DATUM gateway), hosted
the same way ([`ocean-adapter.js`](../../../../../../examples/mvp-site/backend/ocean-adapter.js)).

Generated Worker docs: [`backend/workers/docs/supported-workers.md`](../../../../../../backend/workers/docs/supported-workers.md) and
[`backend/workers/docs/catalog.json`](../../../../../../backend/workers/docs/catalog.json) (from
[`backend/workers/scripts/generate-catalog.js`](../../../../../../backend/workers/scripts/generate-catalog.js)).

## UI ([`ui/packages/`](../../../../../../ui/packages/))

| Package                       | Folder                                                                               | What it is                    |
| ----------------------------- | ------------------------------------------------------------------------------------ | ----------------------------- |
| `@tetherto/mdk-react-devkit`  | [`ui/packages/react-devkit`](../../../../../../ui/packages/react-devkit/README.md)   | React component toolkit; components under [`src/primitives/components/`](../../../../../../ui/packages/react-devkit/src/primitives/components/) and [`src/domain/components/`](../../../../../../ui/packages/react-devkit/src/domain/components/index.ts) |
| `@tetherto/mdk-react-adapter` | [`ui/packages/react-adapter`](../../../../../../ui/packages/react-adapter/README.md) | Hooks binding components to Worker/plugin data |
| `@tetherto/mdk-ui-foundation` | [`ui/packages/ui-foundation`](../../../../../../ui/packages/ui-foundation/README.md) | Styling base                  |

## Examples

| Folder                                                                  | What it runs |
| ----------------------------------------------------------------------- | ----------------------- |
| [`examples/mvp-site/`](../../../../../../examples/mvp-site/README.md) | Whole stack under PM2: mocks + Kernel + multiple Workers + Gateway + MCP + UI ([`start.js`](../../../../../../examples/mvp-site/start.js)) |
