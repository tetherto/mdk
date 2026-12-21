---
title: Run MDK on a private HyperDHT
description: The local and air-gapped profile, with private HyperDHT bootstrap nodes, an explicit bind interface and no public hyperdht.org traffic
docs@tether_slug: guides/deployment/private-dht
lastReviewedAt: "1.0.0"
---

## TL;DR

- Under `mdk run`, `spec.network.dht` starts a private bootstrap and binds every DHT node to the interface you choose; the
  programmatic and PM2 profiles pass the same bootstrap list to every component
- Confirm with `lsof -nP -iUDP`: every UDP socket of `mdk run` and its app runtimes (`pgrep -af 'mdk run|run-app.js'` on
  Linux, `pgrep -fl` on macOS) is bound to that interface (for example `127.0.0.1:31737`), never `*` or `0.0.0.0`. The port alone proves nothing; the
  address does. To check one process, use `lsof -nP -iUDP -a -p <pid>`.

## Overview

This page sets up the local and air-gapped profile: every MDK process joins a HyperDHT network you run, binds its DHT node to an
interface you choose, and never contacts the public `node1/2/3.hyperdht.org` bootstrap nodes. It follows HyperDHT's own
[isolated-DHT pattern][hyperdht-isolated]: one bootstrap node plus persistent DHT nodes, and every component started with that bootstrap
list. The profile is HyperDHT configuration only. There is no proxy, relay or second transport in front of HRPC.

> [!NOTE]
> If Kernel, Worker, Gateway or HRPC are unfamiliar, read [terminology][terminology] first.

## Discovery and transport are separate

Discovery is how the Kernel learns a Worker's public key. Transport is how it then reaches that key. Every discovery mode, including the
same-process case, uses HRPC over HyperDHT, so every mode needs a reachable bootstrap. Moving to a private network changes the
bootstrap, not the discovery mode.

| Shape          | How the Kernel learns the Worker key                     | Transport          | What the private profile changes                          |
| -------------- | -------------------------------------------------------- | ------------------ | --------------------------------------------------------- |
| Single process | `kernel.registerWorker(rpcKey)` in memory                | HRPC over HyperDHT | Both DHT nodes join the private bootstrap and bind `dhtHost` |
| Local          | Key files in `<root>/.worker-keys` on one machine        | HRPC over HyperDHT | Same                                                      |
| Microservices  | A HyperDHT topic the Kernel and every Worker join        | HRPC over HyperDHT | Same; the topic announce and lookup also stay on the private network |

A same-process Kernel and Worker still open a HyperDHT connection to each other. Without a reachable bootstrap, public or private, that
connection never forms and the Worker never reaches `READY`. The [deployment topology concept][deployment-topologies] covers the
three shapes in depth.

## Choose a bind interface

`dhtHost` is the interface each DHT node binds (HyperDHT's `host` option). Without it a node binds every interface.

| Deployment                       | Bootstrap reached at       | `dhtHost` on every component        |
| -------------------------------- | -------------------------- | ----------------------------------- |
| One machine                      | `127.0.0.1:<port>`         | `127.0.0.1`                         |
| An isolated LAN                  | `<bootstrap LAN IP>:<port>` | That machine's address on the LAN   |

Every process in the stack needs the same bootstrap list. The Kernel, Workers, Gateway, app runtimes, the MCP server and CLI
clients each start a DHT node, and one process left on the defaults joins the public network.

## Pass the profile to each component

| Component                 | Programmatic option                                                     | Service environment (`worker.js`)  |
| ------------------------- | ----------------------------------------------------------------------- | ---------------------------------- |
| Bootstrap                 | `startDhtBootstrap({ host, port, nodes })`                              | `SERVICE=dht-bootstrap`, `MDK_DHT_HOST`, `MDK_DHT_PORT`, `MDK_DHT_NODES` |
| Kernel                    | `getKernel({ hrpc: { bootstrap, dhtHost } })`                           | Not run by `worker.js`             |
| Worker                    | `bootstrap`, `dhtHost` on every Worker boot function and `WorkerRuntime` | `MDK_DHT_BOOTSTRAP`, `MDK_DHT_HOST` |
| Gateway                   | `startGateway({ bootstrap, dhtHost })`                                  | `MDK_DHT_BOOTSTRAP`, `MDK_DHT_HOST` |
| App runtime               | `createAppRuntime({ bootstrap, dhtHost, kernelBootstrap, kernelDhtHost })` | Set by `mdk run`                |
| MCP server and plugins    | `config.kernelBootstrap`, `config.kernelDhtHost`                        | Set by `mdk run`                   |
| Client                    | `createMdkClient({ kernelBootstrap, kernelDhtHost })`, or `hrpc: { bootstrap, dhtHost }` | Not applicable    |

`startGateway({ bootstrap, dhtHost })` covers all three DHT nodes the Gateway starts: its net facility (the key the Kernel and Workers
admit), its Kernel client and its app runtime client. A bootstrap list that names a public `*.hyperdht.org` node is
refused: `startServices()`, `dhtFromProject()` and `dhtFromEnv()` (which reads `MDK_DHT_BOOTSTRAP`) throw
`ERR_MDK_DHT_BOOTSTRAP_PUBLIC`, and `mdk run` stops with an error naming the `spec.network.dht.bootstrap` entry. A list
passed straight to any other programmatic option, such as `getKernel()`, `startGateway()`, a Worker boot function,
`WorkerRuntime`, `createAppRuntime()` or `createMdkClient()`, is not checked, so pass only your own bootstrap nodes there.

## Run the profile

Each subsection is an alternative; pick the one that matches how the stack runs.

### A. Programmatic, one machine

> Run from the folder that holds the service. Runtime: a host script. The Kernel keeps its state in a new folder under the
> temporary directory each run.

[Test a new Worker][test-a-worker-live]'s `run-live.js` hosts a Worker in the [single-process shape][deployment-topologies]:
the script registers the Worker with the Kernel itself, so no topic is involved. Each Worker's guide gives the changes for
its own package and device. To keep the script off the public network, start a bootstrap first and hand its list to every
component the script starts:

| Component | What to pass                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------- |
| Bootstrap | `const net = await startDhtBootstrap({ host: "127.0.0.1", port: 31737 })`, from `@tetherto/mdk-core`, then `const dht = { bootstrap: net.bootstrap, dhtHost: net.host }` |
| Kernel    | `hrpc: dht` and `discovery: { mode: "local" }` on `getKernel()`                                           |
| Worker    | `bootstrap` and `dhtHost` on `WorkerRuntimeV2`: add `dht` to the options `startVendorWorker` takes in the host module and spread `...dht` into `WorkerRuntimeV2`'s, then pass `dht` to `startVendorWorker` in `run-live.js` |
| Client    | `kernelBootstrap: dht.bootstrap` and `kernelDhtHost: dht.dhtHost` on `createMdkClient()`                   |

`dhtHost` comes from the bootstrap, which resolves the interface when `host` names none, so every component binds the same
one, never every interface.

`run-live.js` stops everything after one read, and `shutdown(kernel)` stops a Gateway started on that Kernel too, so the
script serves no HTTP. A service that stays up passes the same list to its Gateway, as [the table above](#pass-the-profile-to-each-component)
gives for `startGateway()`.

Close the bootstrap last, with `await net.close()` after the Kernel and the Worker stop, so it outlives every DHT node that
joined it.

### B. `mdk run`

> Run from your project folder (holding `mdk.yaml`). Runtime: `mdk run`.

`mdk run` registers the Workers it hosts in process and reads the rest from the project's key folder, so no topic is involved.
Projects created with `mdk onboard` already have `spec.network.dht`. Add it to an older `mdk.yaml`:

```yaml
spec:
  network:
    dht:
      host: 127.0.0.1   # bind interface, and where the generated bootstrap is reached (default 127.0.0.1)
      port: 31737       # UDP port of the generated bootstrap (default 31737)
```

The process that runs the Kernel (`mdk run` or `mdk run kernel`) also runs the bootstrap and stops it after the
Kernel. Every other target (`gateway`, `mcp`, `worker <name>`, `app <name>`) and every CLI command that calls the Kernel joins
`host:port`. Leave `host` unset and it defaults to `127.0.0.1`, so every component stays on loopback. To join a bootstrap you
already run elsewhere, list it and no bootstrap is started; then set `host` to this machine's LAN address, or leave it unset to
bind every interface. A loopback `host` with a non-loopback bootstrap is refused, because a socket bound to loopback cannot
reach it:

```yaml
spec:
  network:
    dht:
      host: 10.20.0.7
      bootstrap:
        - 10.20.0.5:31737
```

Without `spec.network.dht` the stack joins the public DHT. Where outbound UDP to it is blocked, the Kernel, apps and Gateway
still start, but no Worker registers: `mdk run` prints `! worker <name> not registered with the Kernel
(ERR_WORKER_IDENTITY_UNAVAILABLE)`, then a hint naming the public DHT and this setting.

#### A component you host yourself

A process that starts a component without reading `mdk.yaml` — for example, a Worker you start yourself alongside `mdk run` —
has to be told the same settings, or it joins the public DHT while the rest of the stack is on the private one. The symptom is
narrow and quiet: that one Worker's devices never appear, and every other component is healthy. The process that runs the
Kernel (`mdk run` or `mdk run kernel`) reports it as
`warning: the Kernel could not reach the worker at <key prefix>… (ERR_WORKER_IDENTITY_UNAVAILABLE)`.

Rather than copying the values into a second config, read the ones the stack resolved. The process that runs the Kernel
(`mdk run` or `mdk run kernel`) publishes them to `<projectDir>/.mdk/network.json`, and mdk-core reads that back into a
[programmatic Worker boot](#a-programmatic-one-machine):

```js
const { dhtFromProject } = require('@tetherto/mdk-core')

// `{}` on the public DHT, so this is safe to spread either way.
const runtime = new WorkerRuntimeV2(pkgDir, { workerId, storeDir, devices, allowedKeys, ...dhtFromProject(projectDir) })
```

`pkgDir`, `workerId`, `storeDir`, `devices`, and `allowedKeys` are your host script's own values, and `projectDir` is the
folder holding `mdk.yaml`. [Test a third-party Worker][test-a-worker] builds such a host. Beside `mdk run`, the host waits for the
Kernel key in `<projectDir>/.mdk/trusted-keys` and publishes the Worker's key to `<projectDir>/.mdk/keys`.

Start the Kernel before the Worker: the file is written when the Kernel starts, and a host that reads it earlier gets `{}` and
joins the public DHT. `dhtFromProject` throws on a file it cannot trust — unreadable, unparseable, not an object, a malformed
or public bootstrap entry, a `dhtHost` that is not an IP address — rather than falling back to the public network.

A script that calls the Kernel with `createMdkClient` takes the same settings under the client's names, `kernelBootstrap` and
`kernelDhtHost`, from [`clientConfigFromProject`][client-config], which also sets up the key pair and credential the Kernel
requires. The [script walkthrough][script-walkthrough] runs one end to end.

> [!IMPORTANT]
> Every component dials the port the bootstrap runs on: `31737`, unless the stack sets another. A bootstrap list written by
> hand, such as a Worker booted with `bootstrap: ['127.0.0.1:31737']` or a LAN machine's `bootstrap` list, keeps its port when
> the stack's port changes. Both sides then start without an error and never find each other. Read the list with
> `dhtFromProject(projectDir)` rather than writing it by hand.

### C. PM2 with `startServices`

> Run from `examples/pm2-services` in your MDK checkout, after `npm install` at its root. Runtime: PM2, plus a Kernel you
> start yourself. The Kernel keeps its state in `~/.mdk`.

`startServices` writes a PM2 file for a private bootstrap, Gateways, and Workers. It starts no Kernel, so the
[`pm2-services` example][pm2-services] pairs it with one: [`services.js`][pm2-services-script] makes the call, and
[`kernel.js`][pm2-kernel-script] is the Kernel those services register with.

```js
await startServices({ runtime: 'pm2', repoRoot, dht: {}, services })
```

`repoRoot` is your MDK checkout, and `services` lists the components to run; a Worker entry also needs its `devices`, or the
call throws `ERR_MDK_WORKER_DEVICES_REQUIRED`. The [`@tetherto/mdk-core` reference][mdk-readme] documents both options.

The generated `ecosystem.config.js` starts `mdk-dht-bootstrap` first, on `127.0.0.1:31737`, and sets `MDK_DHT_BOOTSTRAP` and
`MDK_DHT_HOST=127.0.0.1` on every service. For an isolated LAN, pass `dht: { host: '<this machine>', bootstrap: ['<lan ip>:31737'] }`
and no bootstrap app is generated. With a `bootstrap` list and no `host`, `MDK_DHT_HOST` is not set and every service binds all
interfaces.

This is the [microservices shape][deployment-topologies]: each service is a process of its own, and the Workers and the Kernel
meet on a DHT topic. So the Kernel has to be told the same things as the services, and it has to be up before the Worker:

| The Kernel needs    | In `kernel.js`                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| The same bootstrap  | `hrpc: { bootstrap: ['127.0.0.1:31737'], dhtHost: '127.0.0.1' }`, or what `MDK_DHT_BOOTSTRAP` and `MDK_DHT_HOST` name, as for the generated services |
| To admit the Worker | `discovery: { allowAnyWorker: true }` for local development; each Worker's key in `workerKeys` anywhere else |
| To start first      | A Worker stops with `ERR_MDK_WORKER_ALLOWED_KEYS_REQUIRED` until the Kernel has published its key |
| The Workers' topic  | The Kernel and the Workers meet on the topic in `~/.mdk/.dht-topic`. `kernel.js` writes the file when it is absent, so the Workers that start after it read the same one |

The example's Worker reads an Avalon at `127.0.0.1:4028`. To try the stack before connecting hardware, start the Worker's mock
there, in a terminal of its own:

```bash
npm --prefix ../.. run mock a1346 4028
```

Write the PM2 file, with the mock's password:

```bash
AVALON_PASSWORD=root node services.js
```

For a real miner, give its own password instead.

Start the bootstrap alone, so every other component finds it serving:

```bash
pm2 start ecosystem.config.js --only mdk-dht-bootstrap
```

Start the Kernel in a second terminal:

```bash
node kernel.js
```

When it prints `Kernel started`, start the Gateway and the Worker:

```bash
pm2 start ecosystem.config.js --only mdk-gw,mdk-avalon-r1
```

Expected output in the Kernel's terminal, against the mock, ends with:

```text
Kernel running. Press Ctrl+C to stop.
```

Before that line it prints `Worker registered:` with the Worker's ID and the IDs of its devices. If no Worker registers
within two minutes, it says so and keeps running, so you can fix the Worker under PM2 and restart it. The Kernel runs on your
own store, `~/.mdk`, where the generated services look for it, and leaves its access policy and service accounts as they are.

To stop, press Ctrl+C in the Kernel's terminal, then remove the PM2 apps with `pm2 delete ecosystem.config.js`.

The [MVP site][run-a-site], MDK's example mining site, runs the same profile under PM2 with a Kernel role of its own.

## Verify the stack is private

1. List the UDP sockets the MDK processes hold, and check each is bound to the chosen interface rather than `0.0.0.0` or `*`.
   Under `mdk run`, the processes are `mdk run` and one app runtime per app. To list them with their commands,
   run `pgrep -af 'mdk run|run-app.js'` on Linux, or `pgrep -fl 'mdk run|run-app.js'` on macOS, where `-a` means something
   else and the first form prints process IDs alone.

   On Linux, Node 24 shows in `lsof` as `MainThrea`, not `node`, so list every UDP socket, or filter by process ID:

   ```bash
   lsof -nP -iUDP
   lsof -nP -iUDP -a -p <pid>
   ```

   On Linux without `lsof`, `ss` lists the same sockets, each with the ID of the process that holds it:

   ```bash
   ss -lunp
   ```

   The port alone proves nothing. Only the address, `127.0.0.1` or your chosen interface
   rather than `*`, shows the stack is private.

2. Start the process that runs the bootstrap with `DEBUG=mdk:dht-bootstrap` set to log the address it serves; other
   processes log nothing for it.
3. Block outbound UDP to the public bootstrap addresses at the perimeter, then confirm Workers still reach `READY`.

The `private-dht` integration test in [`backend/tests/integration/`][integration-tests] checks the same things for each
discovery mode and for the Gateway: sockets bound to `127.0.0.1`, and routing tables that hold loopback nodes only.

## Next steps

- [Deployment topologies][deployment-topologies]: choose between single-process, local and microservices shapes
- [Supervised services][all-workers]: run a multi-Worker site under PM2
- [Hosted-site reference configuration][hosted-site]: the full settings table for a managed site
- [`@tetherto/mdk-core` reference][mdk-readme]: `startDhtBootstrap`, `startServices` options and the DHT error codes

## Links

[hyperdht-isolated]: https://github.com/holepunchto/hyperdht#isolated-dht-network
<!-- docs@tether.io: hyperdht-isolated → https://github.com/holepunchto/hyperdht#isolated-dht-network -->

[terminology]: ../../reference/glossary.md
<!-- docs@tether.io: terminology → reference/glossary -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md -->

[test-a-worker]: ../workers/test-a-worker.md
<!-- docs@tether.io: test-a-worker → guides/workers/test-a-worker -->

[test-a-worker-live]: ../workers/test-a-worker.md#register-directly-with-a-live-kernel
<!-- docs@tether.io: test-a-worker-live → guides/workers/test-a-worker#register-directly-with-a-live-kernel -->

[all-workers]: run-all-workers-site.md
<!-- docs@tether.io: all-workers → guides/deployment/run-all-workers-site -->

[hosted-site]: hosted-site.md
<!-- docs@tether.io: hosted-site → guides/deployment/hosted-site -->

[mdk-readme]: ../../../backend/core/mdk/README.md
<!-- docs@tether.io: mdk-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md -->

[client-config]: ../../../backend/core/mdk/README.md#clientconfigfromprojectprojectdir-opts--promiseconfig
<!-- docs@tether.io: client-config → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md#clientconfigfromprojectprojectdir-opts--promiseconfig -->

[script-walkthrough]: ../../../backend/core/client/README.md#read-your-stack-from-a-script
<!-- docs@tether.io: script-walkthrough → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md#read-your-stack-from-a-script -->

[integration-tests]: ../../../backend/tests/integration/tests/private-dht.test.js
<!-- docs@tether.io: integration-tests → https://github.com/tetherto/mdk/blob/v1.0.0/backend/tests/integration/tests/private-dht.test.js -->

[pm2-services]: ../../../examples/pm2-services/
<!-- docs@tether.io: pm2-services → https://github.com/tetherto/mdk/tree/v1.0.0/examples/pm2-services -->

[pm2-services-script]: ../../../examples/pm2-services/services.js
<!-- docs@tether.io: pm2-services-script → https://github.com/tetherto/mdk/blob/v1.0.0/examples/pm2-services/services.js -->

[pm2-kernel-script]: ../../../examples/pm2-services/kernel.js
<!-- docs@tether.io: pm2-kernel-script → https://github.com/tetherto/mdk/blob/v1.0.0/examples/pm2-services/kernel.js -->

[run-a-site]: ../../tutorials/run-a-site.md
<!-- docs@tether.io: run-a-site → tutorials/run-a-site -->

