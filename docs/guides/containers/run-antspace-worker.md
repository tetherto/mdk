---
title: Run an Antspace Worker
description: Start an MDK Worker for a Bitmain Antspace container (HK3, immersion) against a mock or a real container
docs@tether_slug: guides/containers/run-antspace-worker
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run `mdk run` from your project folder (holding `mdk.yaml`). Runtime: `mdk run`, which writes the Kernel key to
> `.mdk/kernel.key`, or a host script, which writes it to `~/.mdk/.kernel-key` wherever you run it.

- Under `mdk run`, `mock: true` starts the Worker's own mock; a host script starts it with
  `node node_modules/@tetherto/mdk-worker-antspace/mock/server.js --type hk3 --port 18001`, run from your project; the
  port is an example, and any free port works when the script names the same one
- [Check the device reports telemetry](#check-the-device-reports-telemetry) with `curl` through the Gateway: `READY` proves the
  Worker registered, not that its device answers

## Overview

This page details how to run the Bitmain Antspace container Worker. The package is a directory-loaded Worker Plugin
(`mdk-contract.json` plus handler files) that `mdk run` hosts from `mdk.yaml`, or that your own Node.js service
hosts on [`WorkerRuntimeV2`][worker-runtime-v2]. Select the development (mock) or real-container path.

## Prerequisites

- Review the [common deployment prerequisites][container-guide-assumptions] before you start

Deployment-specific requirements:

- An MDK project with `mdk.yaml`, made with `mdk onboard` with the Antspace Worker picked, which
  [links the Worker into the project][worker-package], so `mdk run` and a host script both run from the project directory
- A supported Antspace container reachable from the machine or container running the Worker over its REST HTTP API, typically port `8000`

<Steps>

<Step>

### Development

<details>
<summary>Run against a mock</summary>

The Antspace Worker ships a mock container that answers its HTTP API with canned data. Declare the Worker under `spec.workers`
in the `mdk.yaml` `mdk onboard` wrote, replacing any entry onboarding seeded
for it, with `mock: true`, and `mdk run` starts one mock per device, on the port each device names:

```yaml
spec:
  workers:
    - name: antspace
      package: '@tetherto/mdk-worker-antspace'
      config:
        mock: true
        devices:
          - id: HK3-DEV
            opts: { address: 127.0.0.1, port: 18001, model: hk3 }
```

```bash
mdk run
```

<details>
<summary>Expected output includes a line for the Worker, with your own key</summary>

```text
✔ worker antspace ready 7473f43be06d59af
```

</details>

> [!IMPORTANT]
> A `warning` that the Worker may be missing device options can print with it: [Worker troubleshooting][miner-warnings] covers
> what it checks.

Check the stack from a second terminal in the project directory:

```bash
mdk status
```

<details>
<summary>Expected output ends with</summary>

```text
  WORKER    REGISTERED  STATE  HEALTH   DEVICES
  antspace  yes         READY  HEALTHY  1

✔ Health: healthy
```

</details>

> [!IMPORTANT]
> `READY` and `HEALTHY` prove the Worker registered, not that its device answers: [what a healthy run shows][miner-expected-output]
> covers the difference. To see a reading, [check the device reports telemetry](#check-the-device-reports-telemetry).

To host the Worker yourself instead of with `mdk run`, stop `mdk run` first, since its mock holds the same port. Then run the
mock in one terminal and a host script in a second, both from your project directory:

1. Start a mock HK3 container. `18001` is an example: any free port works when the script in the next step names the same
   one:

   ```bash
   node node_modules/@tetherto/mdk-worker-antspace/mock/server.js --type hk3 --port 18001
   ```

2. Save this script as `antspace-dev.js` in your project directory. It is the boot call from Connect a container, pointed
   at `127.0.0.1`:

   ```js
   'use strict'

   const os = require('os')
   const path = require('path')
   const { getKernel } = require('@tetherto/mdk-core')
   const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

   const main = async () => {
     const kernel = await getKernel({ handleSignals: true })

     const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-antspace/package.json')), {
       workerId: 'antspace-dev',
       storeDir: path.join(os.tmpdir(), 'mdk-dev', 'antspace'),
       allowedKeys: [kernel.getClientPublicKey()],
       devices: [{ deviceId: 'HK3-DEV', config: { address: '127.0.0.1', port: 18001, model: 'hk3' } }]
     })
     await runtime.start()
     const registration = await kernel.registerWorker(runtime.getPublicKey())
     if (!registration.registered) throw new Error(`Worker not registered: ${registration.error}`)
     kernel._cleanup.push(() => runtime.stop()) // Ctrl+C stops the Worker before the Kernel

     console.log('Worker registered:', registration.workerId)
     console.log('Kernel HRPC key:', kernel.getPublicKey().toString('hex'))
     console.log('Ctrl+C to stop.')
   }

   main().catch((err) => { console.error(err); process.exit(1) })
   ```

3. Run the script in a second terminal:

   ```bash
   node antspace-dev.js
   ```

<details>
<summary>Expected output, with your own key</summary>

```text
Worker registered: antspace-dev
Kernel HRPC key: de61f30cd7bd65923d9c8089e4fa684335a37371600e1610823a4fc20aba0247
Ctrl+C to stop.
```

</details>

> [!IMPORTANT]
> A Kernel that refuses the Worker stops the script with `Error: Worker not registered: <error>` and a stack trace instead:
> [Worker troubleshooting][miner-registration-check] covers each error.

Ctrl+C stops the Worker, then the Kernel; [stop the services cleanly][teardown] covers the contract. Stop the mock with Ctrl+C
in its own terminal when you are done; nothing else stops it.

Either way, the Worker serves live telemetry (temperatures, cooling status) from the mock. In the host
script, [the telemetry check](#check-the-device-reports-telemetry) reads it. The mock's model and port options are in
[the Antspace README][antspace-readme].

</details>

> [!TIP]
> The Kernel keeps its state in `~/.mdk`, wherever you run a host script: its store, its trusted keys, and its key in `~/.mdk/.kernel-key`.
> To run more than one Kernel on a machine, keep each one's state next to its Worker's.

<details>
<summary>Keep the Kernel's state next to the Worker's</summary>

Pass the Kernel a root and key file under the same temp folder as the Worker's store:

```js
const kernelRoot = path.join(os.tmpdir(), 'mdk-dev', 'antspace-kernel')
const kernel = await getKernel({
  handleSignals: true,
  root: kernelRoot,
  keyFile: path.join(kernelRoot, '.kernel-key')
})
```

A Gateway in another process needs this `keyFile` and `trustedKeysDir: path.join(kernelRoot, '.trusted-keys')`; one started in
the same process with `kernel` needs neither. The telemetry check in [Worker troubleshooting][telemetry-check] spreads its own
`root` and `keyFile: false` into `getKernel()`, so use it or this change, not both.

</details>

</Step>

<Step>

### Connect a container

#### 2.1 Pick your model

Use [the Antspace README][antspace-readme] to confirm the `model` value for your container: `hk3` or `immersion`. This
guide uses `hk3`, replace it with the value for your container.

#### 2.2 Declare your container

Point the `mdk.yaml` entry at the real container and drop `mock`:

```yaml
spec:
  workers:
    - name: antspace
      package: '@tetherto/mdk-worker-antspace'
      config:
        devices:
          - id: HK3-A
            opts: { address: 192.168.1.100, port: 8000, model: hk3 }
```

Without `mdk run`, add this to the Node.js service or script that hosts the Worker. The snippet declares one Antspace
container; replace the example address and port with your container's values:

```js
const path = require('path')
const { getKernel } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const main = async () => {
  const kernel = await getKernel()

  const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-antspace/package.json')), {
    workerId: 'antspace-rack-1',
    storeDir: './store/antspace-rack-1',
    allowedKeys: [kernel.getClientPublicKey()],
    devices: [{ deviceId: 'HK3-A', config: { address: '192.168.1.100', port: 8000, model: 'hk3' } }]
  })
  await runtime.start()
  const registration = await kernel.registerWorker(runtime.getPublicKey())
  if (!registration.registered) throw new Error(`Worker not registered: ${registration.error}`)
}

main().catch((err) => { console.error(err); process.exit(1) })
```

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

> [!WARNING]
> Make sure each container's address is reachable from the machine or container running the Worker before registering. Commands affect live cooling for racks of miners, prioritize thermal safety.

> [!IMPORTANT]
> The device list is fixed at construction. There is no `registerThing`/`updateThing`/`forgetThings` equivalent:
> adding, updating, or removing a container means editing the device list and restarting the Worker.

The full device option reference, the telemetry and command tables, and the shared install pattern are in
[the Antspace README][antspace-readme] and the [install pattern][install-pattern].

</Step>

<Step>

### Check the device reports telemetry

Under `mdk run`, add the [telemetry route][telemetry-read] to an app once, sign in, then read the device from a second
terminal:

```bash
curl -sS -H "Authorization: Bearer $TOKEN" http://localhost:3847/apps/fleet/api/fleet/devices/HK3-DEV/telemetry
```

<details>
<summary>Expected output against the mock, with your own values, shortened</summary>

```text
{"deviceId":"HK3-DEV","metrics":{"inlet_temp":49,"outlet_temp":43,"liquid_supply_temp":35,"cooling_status":"running",...
```

</details>

For a real container, put its device ID, `HK3-A`, in the path.

In a script that boots your Kernel, add the [telemetry check][telemetry-check] instead. In `antspace-dev.js`, call it after the
line that prints the Kernel key:

```js
const { checkKernelOpts, checkTelemetry } = require('./check-telemetry')

const kernel = await getKernel({ handleSignals: true, ...checkKernelOpts })
// ...
console.log('Kernel HRPC key:', kernel.getPublicKey().toString('hex'))
await checkTelemetry(kernel, 'HK3-DEV')
console.log('Ctrl+C to stop.')
```

For a real container, make the same change to the script from Connect a container and pass its device ID, `HK3-A`.

<details>
<summary>Expected output against the mock, with your own key and values</summary>

```text
Worker registered: antspace-dev
Kernel HRPC key: 10a8ff609ec4954cabb359fa04e09cc7041558aa269a33970e5e416ac583ed82
Telemetry from HK3-DEV:
  inlet_temp: 49
  outlet_temp: 43
  liquid_supply_temp: 35
  cooling_status: running
Ctrl+C to stop.
```

</details>

> [!IMPORTANT]
> An error instead of a value? [Read a failed check][read-failed-check].

</Step>

</Steps>

## Troubleshooting

An unreachable container doesn't fail at load time: the Worker reports the device online and the failure surfaces as
`ERR_CONTAINER_UNREACHABLE` inside the telemetry channel or command response that touched the network. If the Worker
doesn't come up, or a mock port such as `18001` is already in use, the network and port checks in
[Worker troubleshooting][miner-troubleshooting] apply here too: the underlying HRPC and DHT requirements are the same
across every Worker.

If you replace a Worker after deleting its `storeDir`, the Kernel may still hold its old key or device bindings. An
authorized client can call `terminateWorker(oldWorkerId)` to release those bindings before registering the replacement.
See [Worker bindings][worker-bindings].

## Next steps

- Decide how to run the Worker service, [Deployment topologies][deployment-topologies]
- Review telemetry units, command shapes, and error codes, [the Antspace README][antspace-readme]

## Links

[teardown]: ../gateway/teardown.md
<!-- docs@tether.io: teardown → guides/gateway/teardown -->

[container-guide-assumptions]: index.md#prerequisites
<!-- docs@tether.io: container-guide-assumptions → guides/containers#prerequisites -->

[antspace-readme]: ../../../backend/workers/containers/antspace/README.md
<!-- docs@tether.io: antspace-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/containers/antspace/README.md -->

[install-pattern]: ../../../backend/workers/docs/install-pattern.md
<!-- docs@tether.io: install-pattern → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/install-pattern.md -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md -->

[worker-package]: ../../concepts/the-integration-model.md#where-a-workers-package-comes-from
<!-- docs@tether.io: worker-package → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/the-integration-model.md#where-a-workers-package-comes-from -->

[worker-runtime-v2]: ../../../backend/core/mdk-worker/lib/worker-runtime-v2.js
<!-- docs@tether.io: worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/lib/worker-runtime-v2.js -->

[miner-troubleshooting]: ../miners/troubleshooting.md
<!-- docs@tether.io: miner-troubleshooting → guides/miners/troubleshooting -->

[miner-expected-output]: ../miners/troubleshooting.md#expected-output
<!-- docs@tether.io: miner-expected-output → guides/miners/troubleshooting#expected-output -->

[miner-registration-check]: ../miners/troubleshooting.md#worker-is-not-registered-with-the-kernel
<!-- docs@tether.io: miner-registration-check → guides/miners/troubleshooting#worker-is-not-registered-with-the-kernel -->

[miner-warnings]: ../miners/troubleshooting.md#mdk-run-warns-that-a-worker-may-be-missing-device-options
<!-- docs@tether.io: miner-warnings → guides/miners/troubleshooting#mdk-run-warns-that-a-worker-may-be-missing-device-options -->

[worker-bindings]: ../../../backend/core/kernel/README.md#worker-bindings
<!-- docs@tether.io: worker-bindings → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#worker-bindings -->

[telemetry-read]: ../miners/troubleshooting.md#under-mdk-run
<!-- docs@tether.io: telemetry-read → guides/miners/troubleshooting#under-mdk-run -->

[telemetry-check]: ../miners/troubleshooting.md#in-a-script-that-boots-its-own-kernel
<!-- docs@tether.io: telemetry-check → guides/miners/troubleshooting#in-a-script-that-boots-its-own-kernel -->

[read-failed-check]: ../miners/troubleshooting.md#read-a-failed-check
<!-- docs@tether.io: read-failed-check → guides/miners/troubleshooting#read-a-failed-check -->
