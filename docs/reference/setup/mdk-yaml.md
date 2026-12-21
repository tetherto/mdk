---
title: Stack file
description: The `mdk.yaml` the CLI generates for a Worker and an app, with a note per block on what the CLI does with it
docs@tether_slug: reference/setup/mdk-yaml
---

## Overview

`mdk.yaml` declares a stack: the Kernel, the Gateway, and the Workers, apps, and access policy that run with them. Every `mdk` command that reads a
project loads it from the project directory. This page shows the file the commands in [Run your Worker with the CLI][run-your-worker] generate, and
each `[n]` in it has a note on what the CLI does with those lines and the page that teaches them. A stack started from code with
`@tetherto/mdk-core` doesn't need the file: the [MVP site example][mvp-site-example], MDK's example mining site in `examples/mvp-site`, runs a full
site under PM2 from its own config, and [Start apps from code][apps-from-code] shows the calls.

## The generated file

In an empty directory, [`mdk onboard`][cli-onboard] with every default, then
`mdk add worker --path ../mdk/backend/workers/miners/avalon` and `mdk create app site`, write this file. [`mdk rbac init`][cli-rbac]
leaves it as it is. Only `package` differs between machines: it is the path from the project to the Worker package.

```yaml
apiVersion: mdk/v1
kind: Stack
metadata:
  name: my-stack
spec:
  network:
    dht: # [1]
      host: 127.0.0.1
      port: 31737
  kernel:
    port: 3848 # [2]
  gateway: # [3]
    port: 3847
    config: {}
  mcp: {} # [4]
  workers:
    - name: avalon
      package: ../mdk/backend/workers/miners/avalon # [5]
      config:
        mock: true
        devices: # [6]
          - id: avalon-0
            opts:
              address: 127.0.0.1
              port: 18080
              password: root
              type: miner-av-a1346
              timeout: 2000
  apps: # [7]
    - name: site
      package: site
      config: {}
      serviceAccount: app:site
      permissionsDigest: 733dfe6a71754171
  rbac:
    enforcement: deny # [8]
    roles:
      - name: admin
        rules:
          - resources:
              - "*"
            verbs:
              - "*"
      - name: gateway
        rules:
          - resources:
              - policy
            verbs:
              - read
      - name: app-site
        rules:
          - resources:
              - workers
            verbs:
              - list
    bindings: # [9]
      - role: admin
        subjects:
          - kind: ServiceAccount
            name: mdk-cli
      - role: gateway
        subjects:
          - kind: ServiceAccount
            name: mdk-gateway
          - kind: ServiceAccount
            name: mdk-mcp
      - role: app-site
        subjects:
          - kind: ServiceAccount
            name: app:site
```

`metadata.name` names the stack; the CLI uses `mdk-stack` when it is missing.

### [1] `network.dht`: a private DHT on loopback

`spec.network.dht` puts the stack on a private HyperDHT: the process that runs the Kernel also runs a bootstrap node on
`127.0.0.1:31737`, and every other component joins it, so nothing reaches the public bootstrap nodes. `mdk onboard` writes it
([`buildStackSpec`][src-spec]). Without `spec.network`, the stack joins the public DHT, which needs
[outbound UDP to its bootstrap nodes][env-requirements]; where that is blocked, `mdk run` prints
`! worker <name> not registered with the Kernel (ERR_WORKER_IDENTITY_UNAVAILABLE)`. A port another stack holds stops the boot
with `Could not start the private DHT bootstrap on 127.0.0.1:31737` ([`runtime.ts`][src-runtime]). The
[private DHT guide][private-dht] covers both and the multi-host setup.

### [2] `kernel.port`: read by no command

[`loadStackSpec`][src-spec] parses `spec.kernel.port`, and no command reads it: the Kernel is reached over HyperDHT, not on a
port. Deleting the block changes nothing.

### [3] `gateway`: its port and settings

`spec.gateway.port` is the Gateway's HTTP port, and the MCP port is derived from it. `mdk run` refuses a port in use with
`Gateway port 3847 is already in use.` ([`runtime.ts`][src-runtime]). `spec.gateway.config` holds Gateway-wide settings, such as
`host`, `allowedHosts`, and `trustProxy`, and its strings resolve `${VAR}` placeholders; an app's own settings go in its
`spec.apps[].config`. The loader refuses `spec.gateway.config.authVerifier`. [Gateway-wide settings][hosted-site-settings]
lists each key.

### [4] `mcp`: the MCP server defaults

An empty `spec.mcp` keeps the defaults for [`mdk run mcp`][cli-run]: the server listens on the Gateway port plus 100
(`3947`), and each app route becomes a tool, except the operator agent app's. A tool that may write stays hidden unless
`allowWrite` is set or `allowTools` names it ([`_selectTools`][src-mcp-server]). Each agent signs in with its own service
account, so `spec.rbac` decides what it may call, and the loader refuses `spec.mcp.token` and `spec.mcp.identity`.

### [5] `workers`: the Worker package and mock

`mdk add worker --path` stores the package as a path relative to the project and installs nothing
([`addWorkerFromPath`][src-add-package]), so moving one without the other breaks the entry. The name is the package
name without its `mdk-worker-` prefix. `mock: true` starts the package's `mock/server.js` once per device
([`resolveMockModule`][src-runtime]). The entry has no `telemetryPollIntervalMs`, because the package's contract sets one.
[Declaring a Worker][declare-worker] covers each key.

### [6] `devices`: the seed device

The device id is the Worker name plus `-0`, and the loader refuses an id another Worker already uses. `opts` comes from the
package's own `smoke.config.js` ([`seedDeviceOpts`][src-example-config]): the CLI keeps its keys, and their values only when
the Worker runs on its mock with a numeric `port`; otherwise it leaves them `null`. On the mock, `port` becomes the first mock
port from `18080` that no other device in the file claims. The example's `password: root` is the mock's. For a real device,
write the password as a `${VAR}` placeholder and [put its value in `.env`][env-file]; an unset one
stops the load with `` `spec.workers[0].config.devices[0].opts.password` references ${NAME}, which is not set. ``
[`mdk add worker`][cli-add] documents the seeding flags.

### [7] `apps`: the app entry

`mdk create app site` adds the entry, links the package into the project's `package.json`, and grants the app the Kernel
access its `mdk-app.yaml` requests. The Gateway serves it under `/apps/site`. `serviceAccount` is the identity the app calls
the Kernel as, and the loader accepts only `app:<name>`. `permissionsDigest` records the request last granted:
[`planAppGrant`][src-rbac] keeps the app's role as it stands while the request matches it. The loader refuses a value that isn't
16 lowercase hexadecimal digits with ``is written by `mdk add app`; remove it rather than editing it.``
[Declaring and mounting an app][declare-app] covers the entry, and [App config and mount][app-config-mount] what its
`config` and `mount` keys do.

### [8] `rbac`: a default-deny policy and its roles

`deny` is the only accepted `enforcement`: a call no rule allows is refused. `admin` allows every verb on every resource,
`gateway` reads the policy, and `app-site` is what the [app template's `mdk-app.yaml`][app-template-manifest] requests, listing
Workers. `mdk run` refuses a policy nobody could administer, with a message containing
`so the Kernel would boot with nobody able to administer it.` ([`policyRefusal`][src-runtime]).
[Writing the access policy][security-policy] covers roles and rules.

### [9] `bindings`: who holds each role

The bindings give the CLI (`mdk-cli`) the `admin` role, the Gateway and the MCP server (`mdk-gateway`, `mdk-mcp`) the `gateway`
role, and the app (`app:site`) its own role. No `User` subject is bound yet: [`mdk user add --admin`][cli-user] creates the
first operator and binds it to `admin`, as [Create the first operator][first-operator] shows.

## Keys the CLI doesn't write

| Key                                                                                  | What it does | Taught by |
| ------------------------------------------------------------------------------------ | ------------ | --------- |
| `spec.workers[].config.telemetryPollIntervalMs`                                      | Sets the Worker's telemetry sweep, over the contract's. `null` turns polling off, and with no interval anywhere `snapshot` and `aggregate` reads fail with `ERR_TELEMETRY_STORE_DISABLED`. `mdk add worker` leaves it out when the package's contract sets an interval, as the example's Avalon contract does, and writes `60000` when the contract sets none. | [Telemetry collector][worker-collector] |
| `spec.workers[].config.telemetryTimeoutMs`                                           | Sets how long a live read of one device may take before its channels answer `ERR_DEVICE_TIMEOUT`, over the contract's. Default `8000`; above about `9000` a caller's read of a silent device can fail with `CHANNEL_DESTROYED` instead, and an invalid value stops the Worker with `ERR_TELEMETRY_TIMEOUT_INVALID` | [Device read time limit][worker-read-limit] |
| `spec.workers[].config.telemetryConcurrency`                                         | Sets how many devices a sweep or an all-devices read reads at once, over the contract's. Default `1`, at most `64`; a value that is not an integer in `1`–`64` stops the Worker with `ERR_TELEMETRY_CONCURRENCY_INVALID` | [Device read time limit][worker-read-limit] |
| `spec.workers[].config.writeActions`                                                 | Maps each command a write action may stage on this Worker to the approve votes it needs, from 1 to 10, such as `reboot: 2`. Without it, every push to the Worker's devices fails with `ERR_KERNEL_ACTION_CALLS_EMPTY`, and a name the Worker does not publish or a vote count outside 1 to 10 stops it with `ERR_WRITE_ACTIONS_INVALID` | [Write actions][worker-write-actions] |
| `spec.workers[].config.metadata`, `spec.workers[].config.devices[].metadata`         | Declares the label fields a Worker's devices carry and each device's values; the Kernel keeps them by device id, and aggregate reads can group by them | [Device metadata][kernel-metadata] |
| `${VAR}` in `spec.gateway.config`, `spec.workers[].env`, `spec.workers[].config`, `spec.apps[].config` | Resolved from the environment, then the project's `.env`. An unset one stops the load, and `$${VAR}` is the literal text `${VAR}`. | [Variables in `mdk.yaml`][env-vars], [Write a value in `.env`][env-file] |
| `spec.mcp.allowTools`                                                                | Exposes only the listed tool ids, including a write tool, without `allowWrite` | [`mdk run mcp`][cli-run] |
| `spec.apps[].mount`                                                                  | Serves the app at that path, such as `/`, instead of `/apps/<name>`. [Where `mount` serves the routes][app-mount-values] lists the accepted values and the clashes. | [Declaring and mounting an app][declare-app] |
| `spec.network.dht.bootstrap`                                                         | Joins a private bootstrap list already running elsewhere instead of starting one | [Running on a private DHT][private-dht] |
| `spec.rbac.bindings[].subjects[].kind: Group`                                        | Binds a role to everyone whose token carries that group | [Writing the access policy][security-policy] |
| `spec.rbac.roles[].rules[].resourceNames`                                            | Limits a rule to named instances, where `*` matches any run of characters, `/` included | [Writing the access policy][security-policy] |

## App config and mount

### How `spec.apps[].config` reaches the app

An app ships its defaults under `config` in its `mdk-app.yaml`, and `spec.apps[].config` lays this site's settings over them. The
app receives the merged result:

| In `spec.apps[].config`                                                                    | What the app receives |
| ------------------------------------------------------------------------------------------ | --------------------- |
| A mapping                                                                                  | The default and the override merged key by key, at any depth. A key only the default sets is kept. |
| An array, a scalar, or `null`                                                              | The override, replacing the default whole, even when the default is a mapping |
| A key the app has no default for                                                           | The key as written. Nothing checks config keys against the app, so a misspelled key raises no error. |
| `mdkClient`, `dataDir`                                                                     | The runtime's own [Kernel client and data directory][app-runtime-options], whatever either layer sets |
| `kernelKey`, `kernelKeyPair`, `kernelBootstrap`, `kernelDhtHost`, `kernelCredential`       | Nothing: the runtime drops them from both layers, without a warning |
| `${VAR}`                                                                                   | The variable's value, [resolved from the environment, then `.env`][env-vars]. Under `config` in `mdk-app.yaml` it is not resolved: the app receives the text `${VAR}`. |

With `history: { retentionDays: 10, sampleIntervalMs: 1000 }` and `sites: [a, b, c]` as the defaults, a `config` of
`{ history: { retentionDays: 200 }, sites: [z] }` gives the app `retentionDays: 200`, `sampleIntervalMs: 1000`, and `sites: [z]`.

The loader refuses a `config` that is a list or a scalar with
`` <project>/mdk.yaml: `spec.apps[0].config` must be a mapping. ``

### Where `spec.apps[].mount` serves the routes

`mount` is `/`, or `/` followed by literal path segments. A trailing or doubled slash is ignored, so `/ops/` serves at `/ops`. For
an app named `fleet` whose route table declares `/api/fleet/summary`:

| `mount`  | The route answers at              |
| -------- | --------------------------------- |
| Not set  | `/apps/fleet/api/fleet/summary`   |
| `/`      | `/api/fleet/summary`              |
| `/ops`   | `/ops/api/fleet/summary`          |
| `/a/b`   | `/a/b/api/fleet/summary`          |

The route answers at that path only: with `mount` set, `/apps/fleet/...` returns `404`. `mdk validate app <name>` and `mdk run`
both refuse any other value, such as `ops`, `/a/:b`, or `/..`, with
`` <project>/mdk.yaml: `spec.apps[0].mount` must be a path of literal segments starting with "/", e.g. / or /ops. ``

Apps can share the root, and a clash stops the Gateway when `mdk run` starts it. `mdk validate app <name>` does not report one:

| Entries                                                                                              | Result |
| ---------------------------------------------------------------------------------------------------- | ------ |
| Apps at `/` with different routes, or one app at `/a` and another at `/a/b`                          | Every route is served |
| Apps with the same `mount` other than `/`, or a `mount` equal to another app's `/apps/<name>`        | The Gateway stops with `ERR_GATEWAY_APP_MOUNT_DUPLICATE: <name> and <name> are both mounted at <path>` |
| Apps at `/` that declare the same method and path                                                    | The Gateway stops with `FST_ERR_DUPLICATED_ROUTE` for that method and route |
| An app at `/` that declares a route the Gateway serves, such as `GET /auth/me`                       | The Gateway stops with `FST_ERR_DUPLICATED_ROUTE` for that method and route |

### When a change takes effect

The stack reads `config` and `mount` when it starts, and a running stack keeps the values it started with. To apply an edit:

| Stack started with  | Apply the edit with |
| ------------------- | ------------------- |
| `mdk run --detach`  | [`mdk restart`][cli-restart], which reads `mdk.yaml` and `.env` again but keeps the environment `mdk run --detach` started in |
| `mdk run`           | `mdk stop`, then `mdk run` |

## Next steps

- [Run your Worker with the CLI][run-your-worker]: build a stack's `mdk.yaml` one command at a time and run it
- [Look up a CLI command][cli-reference]: every command that reads or writes `mdk.yaml`, with its flags
- [Resolve variables in `mdk.yaml`][env-vars]: keep secrets out of the file with `${VAR}` placeholders

## Links

[cli-onboard]: ../command-line/cli.md#mdk-onboard
<!-- docs@tether.io: cli-onboard → reference/command-line/cli#mdk-onboard -->

[cli-add]: ../command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source
<!-- docs@tether.io: cli-add → reference/command-line/cli#mdk-add-app-source-and-mdk-add-worker-source -->

[cli-rbac]: ../command-line/cli.md#mdk-rbac
<!-- docs@tether.io: cli-rbac → reference/command-line/cli#mdk-rbac -->

[cli-user]: ../command-line/cli.md#mdk-user
<!-- docs@tether.io: cli-user → reference/command-line/cli#mdk-user -->

[cli-run]: ../command-line/cli.md#mdk-run-target-name
<!-- docs@tether.io: cli-run → reference/command-line/cli#mdk-run-target-name -->

[app-config-mount]: #app-config-and-mount

[app-mount-values]: #where-specappsmount-serves-the-routes

[cli-restart]: ../command-line/cli.md#mdk-restart
<!-- docs@tether.io: cli-restart → reference/command-line/cli#mdk-restart -->

[app-runtime-options]: ../../../backend/core/app-runtime/README.md#options
<!-- docs@tether.io: app-runtime-options → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/app-runtime/README.md#options -->

[cli-reference]: ../command-line/cli.md
<!-- docs@tether.io: cli-reference → reference/command-line/cli -->

[hosted-site-settings]: ../../guides/deployment/hosted-site.md#gateway-and-kernel-settings
<!-- docs@tether.io: hosted-site-settings → guides/deployment/hosted-site#gateway-and-kernel-settings -->

[declare-worker]: ../../guides/cli/run-your-worker.md#declare-your-worker
<!-- docs@tether.io: declare-worker → guides/cli/run-your-worker#declare-your-worker -->

[declare-app]: ../../guides/gateway/apps.md#declare-and-mount-it
<!-- docs@tether.io: declare-app → guides/gateway/apps#declare-and-mount-it -->

[security-policy]: ../../guides/security/index.md#step-4-write-the-policy-and-put-identity-in-the-gateway
<!-- docs@tether.io: security-policy → guides/security#step-4-write-the-policy-and-put-identity-in-the-gateway -->

[first-operator]: ../../guides/security/create-the-first-operator.md
<!-- docs@tether.io: first-operator → guides/security/create-the-first-operator -->

[private-dht]: ../../guides/deployment/private-dht.md#b-mdk-run
<!-- docs@tether.io: private-dht → guides/deployment/private-dht#b-mdk-run -->

[env-requirements]: environment.md#requirements
<!-- docs@tether.io: env-requirements → reference/setup/environment#requirements -->

[env-vars]: environment.md#variables-in-mdkyaml
<!-- docs@tether.io: env-vars → reference/setup/environment#variables-in-mdkyaml -->

[env-file]: environment.md#write-a-value-in-env
<!-- docs@tether.io: env-file → reference/setup/environment#write-a-value-in-env -->

[worker-read-limit]: ../../../backend/core/mdk-worker/README.md#device-read-time-limit
<!-- docs@tether.io: worker-read-limit → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#device-read-time-limit -->

[worker-collector]: ../../../backend/core/mdk-worker/README.md#telemetry-collector
<!-- docs@tether.io: worker-collector → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#telemetry-collector -->

[worker-write-actions]: ../../../backend/core/mdk-worker/README.md#write-actions
<!-- docs@tether.io: worker-write-actions → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#write-actions -->

[kernel-metadata]: ../../../backend/core/kernel/README.md#device-metadata
<!-- docs@tether.io: kernel-metadata → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#device-metadata -->

[mvp-site-example]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site-example → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md -->

[apps-from-code]: ../../guides/gateway/apps.md#start-apps-from-code
<!-- docs@tether.io: apps-from-code → guides/gateway/apps#start-apps-from-code -->

[run-your-worker]: ../../guides/cli/run-your-worker.md
<!-- docs@tether.io: run-your-worker → guides/cli/run-your-worker -->

[app-template-manifest]: ../../../packages/cli/templates/app/mdk-app.yaml
<!-- docs@tether.io: app-template-manifest → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/templates/app/mdk-app.yaml -->

[src-spec]: ../../../packages/cli/src/lib/spec.ts
<!-- docs@tether.io: src-spec → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/src/lib/spec.ts -->

[src-runtime]: ../../../packages/cli/src/lib/runtime.ts
<!-- docs@tether.io: src-runtime → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/src/lib/runtime.ts -->

[src-add-package]: ../../../packages/cli/src/lib/add-package.ts
<!-- docs@tether.io: src-add-package → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/src/lib/add-package.ts -->

[src-example-config]: ../../../packages/cli/src/lib/worker-example-config.ts
<!-- docs@tether.io: src-example-config → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/src/lib/worker-example-config.ts -->

[src-rbac]: ../../../packages/cli/src/lib/rbac.ts
<!-- docs@tether.io: src-rbac → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/src/lib/rbac.ts -->

[src-mcp-server]: ../../../backend/core/mcp/server.js
<!-- docs@tether.io: src-mcp-server → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/server.js -->
