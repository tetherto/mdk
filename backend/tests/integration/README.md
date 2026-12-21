# Integration tests

## Overview

`@tetherto/mdk-integration-tests` is a private test harness for behavior that spans packages: a
[Kernel](../../core/kernel/README.md), a [Worker runtime](../../core/mdk-worker/README.md) and a
[client](../../core/client/README.md), plus the [lifecycle helpers](../../core/mdk/README.md), and a
[Gateway](../../core/gateway/README.md) in front of [app runtimes](../../core/app-runtime/README.md), running together over a
local test DHT. Each test reaches the packages only through their public entry points, so no core package needs another as a
devDependency to run them.

## Tests

| File | What it checks |
|---|---|
| [`actions.test.js`](./tests/actions.test.js) | Actions end to end: write calls resolved and stored, approval by vote, approved commands dispatched, batches and queries |
| [`actions-stress.test.js`](./tests/actions-stress.test.js) | Concurrent action dispatch across several Workers and their devices on one Kernel |
| [`agent-command-log.test.js`](./tests/agent-command-log.test.js) | An agent's service-account token and reported approver, sent to a real app runtime, reach a real Kernel through `req.mdk`, and its write-command log names the agent via the app with the approver |
| [`command-result-levels.test.js`](./tests/command-result-levels.test.js) | Accepted, terminal and device-verified command results are reported separately, for one command and for a batch |
| [`device-metadata.test.js`](./tests/device-metadata.test.js) | The Kernel keeps the metadata a Worker declares and answers `device.query` over it |
| [`telemetry-snapshots.test.js`](./tests/telemetry-snapshots.test.js) | Fleet snapshots and aggregates come from the Worker's telemetry store with no device call |
| [`local-discovery.test.js`](./tests/local-discovery.test.js) | `getKernel` and a Worker runtime reach `READY` through the shared key directory |
| [`gateway-app-forwarding.test.js`](./tests/gateway-app-forwarding.test.js) | A real Gateway forwards to real app runtimes over HRPC: JSON round trip, open and `auth: true` routes, per-caller caching and `overwriteCache`, error mapping, streamed replies, and a runtime that is missing, refuses the Gateway or stops mid-stream |
| [`gateway-rbac.test.js`](./tests/gateway-rbac.test.js) | `spec.rbac` at a real Gateway in front of a real app runtime: sign-in, the httpOnly refresh cookie and its rotation, body refresh tokens and logout, a service account signing in over HTTP, per-route and per-instance rules, and per-caller caching |
| [`private-dht.test.js`](./tests/private-dht.test.js) | Topic discovery, local discovery, `registerWorker` and the Gateway's net facility all stay on a private HyperDHT bootstrap |

The Worker Plugins they run, and the echo app the Gateway tests serve, are in `tests/fixtures/`.

## Running

```sh
npm test
```

## Next steps

- [Kernel tests](../../core/kernel/README.md): the Kernel's own unit and white-box integration tests
- [Worker runtime](../../core/mdk-worker/README.md): the runtime's own tests
