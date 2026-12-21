# Troubleshooting

Quote the CLI's own message, then map it here. Change nothing on the [ask first](../SKILL.md#ask-first) list without asking.

## `mdk status` exit codes

| Exit | Fires when                                                                                          | Fix                                                             |
| ---- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `4`  | Node or npm outside the CLI's `engines`, `mdk.yaml` missing or invalid, or declared packages not installed | The failed environment line names its fix. Packages not installed: `npm install` in the project |
| `5`  | The Kernel or Gateway is unreachable, a declared Worker is not registered, or a declared App is not running | Start it if `stack.run.mode` is `stopped`. Otherwise find the failing component below |

## Errors and symptoms

| Message or symptom                                                                    | Cause                                                        | Fix                                                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `--detach runs the stack under PM2, which is not on the PATH`                         | PM2 is not installed                                         | Ask, then `npm install -g pm2`                                                          |
| `<name> is already running under PM2`                                                 | The stack already runs                                       | `mdk restart`, or `mdk stop` first                                                      |
| `Gateway port <port> is already in use`                                               | Another process, often another stack, holds the port         | `mdk status` in the other project, if there is one. Otherwise ask before changing `spec.gateway.port` |
| `spec.rbac binds nobody` or `lets nobody write the policy`                            | Gateway auth is not set up                                   | Ask, then `mdk rbac init`                                                               |
| `worker <name> not registered with the Kernel`, followed by a DHT hint                | No outbound UDP to the HyperDHT bootstrap nodes              | Open the network, or ask and add `spec.network.dht` for the [private DHT](../../../../../../docs/guides/deployment/private-dht.md) |
| `ERR_WORKER_IDENTITY_UNAVAILABLE` or `ERR_CHANNEL_NOT_CONNECTED`, and no Worker registers | No outbound UDP to the HyperDHT bootstrap nodes              | The DHT row above                                                                       |
| `worker <name> not registered with the Kernel`, naming a binding                      | A Worker of the same name is already bound                   | Report it with the binding the CLI names; do not terminate it yourself                  |
| `Kernel unreachable` from a CLI command                                               | The Kernel is not running, or the DHT is blocked             | `mdk status`, then the DHT row above                                                    |
| `Kernel is not running (no key file found)` from `mdk run mcp`                       | A standalone `mdk run mcp` reuses no Kernel; none is running  | Start the stack with `mdk run --detach`, or `mdk run kernel`, then `mdk run mcp`         |
| `MCP port <port> is already in use`                                                   | Another process, often another stack, holds `spec.mcp.port` (the Gateway port + 100 when unset) | `mdk status` in the other project, if there is one. Otherwise ask before changing `spec.mcp.port` |
| `Map keys must be unique` when the CLI reads `mdk.yaml`                               | A second top-level `spec:` block                             | Merge the new keys into the existing `spec`                                             |
| `` `spec.gateway.plugins` is not supported ``                                         | Legacy plugins block under `spec.gateway`                    | Move each entry under `spec.apps` with a `name` (add `mount: /` for Gateway-root apps), then run `mdk validate app <name>` |
| The CLI refuses `mdk add app` because the App's requested access changed              | The newer version asks for different Kernel access           | Show the old and new rules, ask, then pass `--accept-permissions` or `--keep-permissions` |
| The CLI refuses `mdk add app` because the App requests high-risk access              | It asks for `policy: write`, `identities: write`, `actions: delegate`, `actions: vote`, `devices: write` on every device or across brands, or `workers: delete` with no `resourceNames` or a `*` in one | Show the rules the CLI printed, ask, then pass `--accept-permissions` only on a yes |
| The CLI refuses `mdk rbac init` because an App requests high-risk access             | An App in `spec.apps` asks for such access and no role grants it yet; nothing was written | Show the Apps and rules the CLI named, ask, then run `mdk rbac init --accept-permissions` only on a yes |
| The CLI refuses `mdk remove app` because the App is running                           | Removal needs a stopped stack                                | Ask, `mdk stop`, then `mdk remove app <name>`                                           |
| The output of `mdk add worker` says the Worker has no mock                            | The package ships no simulator                               | Stop: it needs real device addresses. Ask, or choose a Worker with a mock               |
| An App answers `devices: []`, or `workerCount` is `0`                                 | The Workers have not registered yet                          | Wait a few seconds and check `mdk status`. Still empty: the DHT row above               |
| An App route answers `401`, `403`, or `503`                                           | No token, no rule for the caller, or the App is not up yet   | The [Gateway errors](../../../../../../backend/core/gateway/docs/http-api.md#errors-on-every-app-route) list each one. A `403` from the Kernel (`ERR_KERNEL_ACTION_FORBIDDEN`) goes to `mdk-app-rbac` |
| `mdk run --detach` exits `1` with the end of the log                                  | The stack failed to boot                                     | Match the quoted lines against this table. The full log is `.mdk/logs/<process>.log`    |

## Report a failure

1. Quote the CLI's message and its exit code.
2. Name the cause from the table, or say it matches no row.
3. Link the doc section.
4. Say what you changed, if anything, and what is left half done.
