# Core

Core infrastructure packages for MDK. These packages form the coordination layer between consumers (UI, AI agents) and the device Workers.

## Packages

| Package                         | npm name               | Description                            |
| ------------------------------- | ---------------------- | -------------------------------------- |
| [`kernel/`](./kernel/README.md) | `@tetherto/mdk-kernel` | Orchestration Kernel — DHT discovery, command dispatch, telemetry, health monitoring, and the token issuer |
| [`mdk/`](./mdk/README.md)       | `@tetherto/mdk-core`   | Lifecycle: `getKernel()`, `startGateway()`, `waitForDiscovery()`, `startServices()` and a private HyperDHT bootstrap |
| [`mdk-worker/`](./mdk-worker/README.md) | `@tetherto/mdk-worker` | Worker Runtime: hosts a Worker Plugin's devices behind one HRPC channel to Kernel; `/kit` holds the device classes, store-backed services and `HttpClient` |
| [`stats/`](./stats/README.md) | `@tetherto/mdk-stats` | Telemetry aggregation ops (`applyStats`, `tallyStats`, `mergeStats`, `groupBy`): the Worker Runtime aggregates with them, the Kernel merges Worker results with them, and the device kit's `StatsService` and the Worker plugins' stats templates use them |
| [`gateway/`](./gateway/README.md) | `@tetherto/mdk-gateway` | HTTP router — signs callers in, checks each app route against `spec.rbac`, forwards to the app's runtime |
| [`app-runtime/`](./app-runtime/README.md) | `@tetherto/mdk-app-runtime` | Runs one app's controllers in its own process and serves them to the Gateway over HRPC |
| [`mcp/`](./mcp/README.md) | `@tetherto/mdk-mcp` | Standalone MCP server that exposes app routes and native tools to AI agents |
| [`protocol/`](./protocol/README.md) | `@tetherto/mdk-protocol` | MDK Protocol: message envelope, action set, payload and parameter validators, command states, device metadata rules; no dependencies |
| [`client/`](./client/README.md) | `@tetherto/mdk-client` | Protocol client — the HRPC transport apps, the Gateway and the MCP server use to reach Kernel |
| [`identity/`](./identity/README.md) | `@tetherto/mdk-identity` | Token issuer and JWT verification: users, service accounts, rotating refresh tokens |
| [`rbac/`](./rbac/README.md) | `@tetherto/mdk-rbac` | Policy library: validates `spec.rbac` from `mdk.yaml` and judges callers at the Gateway, MCP server, and Kernel |
| [`agent/`](./agent/README.md) | `@tetherto/mdk-agent` | Operator agent: a headless loop over a local model, using MDK tools over MCP |

The end-to-end runnable example is [`examples/mvp-site/`](../../examples/mvp-site/README.md) at the repository root.

## Dependency graph

Runtime dependencies between the core packages (devDependencies left out):

```text
@tetherto/mdk-core            (lifecycle: start the Kernel and Gateway, generate stacks)
  └── @tetherto/mdk-kernel
  └── @tetherto/mdk-gateway

@tetherto/mdk-kernel          (orchestration Kernel)
  └── @tetherto/mdk-protocol
  └── @tetherto/mdk-identity
  └── @tetherto/mdk-rbac
  └── @tetherto/mdk-stats

@tetherto/mdk-gateway         (HTTP router)
  └── @tetherto/mdk-app-runtime  (forwarding client, plugin loader, authority)
  └── @tetherto/mdk-client       (the remote authority's connection to the Kernel)
  └── @tetherto/mdk-rbac

@tetherto/mdk-mcp             (standalone MCP server, a separate process)
  └── @tetherto/mdk-app-runtime  (plugin loader, module context, forwarding helpers, authority)
  └── @tetherto/mdk-client
  └── @tetherto/mdk-rbac

@tetherto/mdk-app-runtime     (runs one app's handlers)
  └── @tetherto/mdk-client
  └── @tetherto/mdk-identity
  └── @tetherto/mdk-rbac

@tetherto/mdk-client          (HRPC client to the Kernel)
  └── @tetherto/mdk-protocol
  └── @tetherto/mdk-identity

@tetherto/mdk-worker          (Worker Runtime and device kit)
  └── @tetherto/mdk-protocol
  └── @tetherto/mdk-stats
```

`@tetherto/mdk-protocol`, `@tetherto/mdk-identity`, `@tetherto/mdk-rbac` and `@tetherto/mdk-stats` depend on no other MDK package.
Neither the Gateway nor the MCP server depends on the other: both reach an app through `@tetherto/mdk-app-runtime`, so the
standalone MCP process (`mdk run mcp`) converts an app's routes into tools without installing the Gateway.

Workers are a separate dependency tree ([`backend/workers/`](../workers/README.md)). They import `@tetherto/mdk-worker` for the
runtime and `@tetherto/mdk-worker/kit` for device classes, and do not import from `core/` directly otherwise.

## Shared conventions

All packages in `core/` follow these rules:

- `'use strict'` at the top of every file
- Logging via the `debug` module: `require('debug')('mdk:<package>:<module>')`
- Error constants in `SCREAMING_SNAKE_CASE` prefixed with `ERR_`
- Tests use the `brittle` framework — run with `npm test` (unit) or `npm run test:coverage` (full suite with `tests/**/*.test.js`)
- Linting with `@bitfinex/lint-js` (`npm run lint`)

## Running tests

> [!NOTE]
> Needs npm 11 [(< 12)](../../docs/reference/setup/environment.md#why-npm-stays-below-12); `npm install` from the repo root
> installs every package.

Each package has its own test suite. Run from the package root:

```bash
cd backend/core/kernel && npm test
cd backend/core/mdk && npm test
cd backend/core/client && npm test
cd backend/core/gateway && npm test
cd backend/core/mcp && npm test
```
