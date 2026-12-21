---
title: Run an Avalon Worker
description: Start an MDK Worker for a Canaan Avalon A1346 against a mock or a real device.
docs@tether_slug: guides/miners/run-avalon-worker
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run `mdk run` from your project folder (holding `mdk.yaml`). Runtime: `mdk run`, which writes the Kernel key to
> `.mdk/kernel.key`, or a host script, which keeps the Kernel's state in a new folder under the temporary directory each run.

- Under `mdk run`, `mock: true` starts the Worker's own mock; your own service starts it with
  `node node_modules/@tetherto/mdk-worker-avalon/mock/server.js --type a1346 --port 4028`, from the service's folder; the
  port is an example, and any free port works when `run-live.js` names the same one
- [Check the device reports telemetry](#check-the-device-reports-telemetry) with `curl` through the Gateway: `READY` proves the
  Worker registered, not that its device answers

## Overview

This page details how to run the Canaan Avalon Worker. The package is a directory-loaded Worker Plugin
(`mdk-contract.json` plus handler files) that `mdk run` hosts from `mdk.yaml`, or that your own Node.js service
hosts on [`WorkerRuntimeV2`][worker-runtime-v2]. Select the development (mock) or real-device path.

## Prerequisites

Review [common deployment prerequisites][miner-guide-assumptions] before you start.

Deployment-specific requirements:

- An MDK project with `mdk.yaml`, made with `mdk onboard` with the Avalon Worker picked, which
  [links the Worker into the project][worker-package] from a clone your own service can link it from too
- A supported Avalon device reachable from the machine or container running the Worker
- The miner API reachable over the native CGMiner TCP API, typically port `4028`
- A `password` for each device: reads need no credentials, and the Worker's own validation refuses to load a device without one
  (`ERR_DEVICE_CONFIG_INVALID`)

<Steps>

<Step>

### Development

<details>
<summary>Run against a mock</summary>

The Avalon Worker ships a mock A1346 that answers the CGMiner API with canned data. Declare the Worker under `spec.workers`
in the `mdk.yaml` `mdk onboard` wrote, replacing any entry onboarding seeded
for it, with `mock: true`, and `mdk run` starts one mock per device, on the port each device names:

```yaml
spec:
  workers:
    - name: avalon
      package: '@tetherto/mdk-worker-avalon'
      config:
        mock: true
        devices:
          - id: AV-DEV-001
            opts: { address: 127.0.0.1, port: 14030, password: root }
```

```bash
mdk run
```

<details>
<summary>Expected output includes a line for the Worker, with your own key</summary>

```text
✔ worker avalon ready 98edeb00a6142891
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
  WORKER  REGISTERED  STATE  HEALTH   DEVICES
  avalon  yes         READY  HEALTHY  1

✔ Health: healthy
```

</details>

> [!IMPORTANT]
> `READY` and `HEALTHY` prove the Worker registered, not that its device answers: [what a healthy run shows][miner-expected-output]
> covers the difference. To see a reading, [check the device reports telemetry](#check-the-device-reports-telemetry).

To host the Worker yourself instead of with `mdk run`, [host it in your own service](#23-optional-host-the-worker-in-your-own-service)
against the same mock.

Either way, the Worker serves live telemetry (hashrate, power, temperature) from the mock. In your own service,
`run-live.js` reads it. The mock's options are in [USAGE.md][avalon-usage].

</details>

</Step>

<Step>

### Connect a miner

#### 2.1 Confirm the model

Avalon ships one model family today, `a1346` — confirm this against the [USAGE.md][avalon-usage] as new models are added.

#### 2.2 Declare your miner

Avalon devices use the native CGMiner TCP API on port 4028. Reads over the API need no credentials, but the Avalon Worker Plugin's
own validation refuses to load a device with no `password` ([`ERR_DEVICE_CONFIG_INVALID`][avalon-errors]).

> [!WARNING]
> `setupPools` sends no device credentials, so the miner rejects the pool change, keeps its pools, and reboots. With a `pools`
> parameter the command returns `success: false`; without one it still returns `success: true`.

Point the `mdk.yaml` entry at the real miner and drop `mock`:

```yaml
spec:
  workers:
    - name: avalon
      package: '@tetherto/mdk-worker-avalon'
      config:
        devices:
          - id: AV-001
            opts: { address: 192.168.1.30, port: 4028, password: "${AVALON_PASSWORD}" }
```

The password is a `${AVALON_PASSWORD}` placeholder, so it stays out of `mdk.yaml`. Add it to the project's `.env`, quoted as
[writing a value in `.env`][env-file] describes:

```text
AVALON_PASSWORD='<your-miner-password>'
```

Keep `.env` out of version control and readable by you alone (`chmod 600 .env`).
The CLI [resolves the placeholder][env-vars] when it loads `mdk.yaml`, and stops with an error naming the variable when it
is unset.

> [!WARNING]
> Make sure each miner's IP is reachable from the machine or container running the Worker before registering. Commands act on physical hardware — prioritize thermal safety.

> [!IMPORTANT]
> The device list is fixed at construction — there is no `registerThing`/`updateThing`/`forgetThings` equivalent.
> Adding, updating, or removing a miner means editing the device list and restarting the Worker.

The full device option reference and the mock `createServer` options are in the Worker's [USAGE.md][avalon-usage]
and the shared [install pattern][install-pattern].

#### 2.3 (Optional) Host the Worker in your own service

A Node.js service that hosts its own Workers runs the package on [`WorkerRuntimeV2`][worker-runtime-v2] instead of `mdk run`.
[Test a new Worker][test-a-worker] gives the service's code: follow its [Install MDK][test-a-worker-install] step, then save
its [host module][test-a-worker-host] as `index.js` and its [live-Kernel script][test-a-worker-live] as `run-live.js`. The
script registers the Worker and reads one device's telemetry. This section gives the changes that are the Avalon's own.
Ignore Install MDK's advice on where to create the folder, which is for a package of your own: the service's folder
can be anywhere, since `index.js` loads the Worker from where npm installs it.

`@tetherto/mdk-worker-avalon` is not on npm, so the service [links it from the clone `mdk onboard` made][worker-package].
In the service's folder:

```bash
npm install <mdk-clone>/backend/workers/miners/avalon
```

`<mdk-clone>` is the clone's folder, such as `~/.mdk/src/mdk-v1.0.0`. `mdk onboard` prints it on its `Cloned` line, and the
project's `README.md` names it under Catalog workers.

To try the service before connecting hardware, start the Worker's mock in a second terminal, from the service's folder.
This example gives it `4028`, the CGMiner port a real Avalon listens on; any free port works when `run-live.js` names the
same one. It prints nothing while it listens:

```bash
node node_modules/@tetherto/mdk-worker-avalon/mock/server.js --type a1346 --port 4028
```

In `index.js`, load the Worker from where npm linked it:

```js
const WORKER_DIR = path.dirname(require.resolve("@tetherto/mdk-worker-avalon/package.json"));
```

In `run-live.js`:

1. Delete the example's own mock, since the Worker's mock runs in its own terminal: the `vendorMock` line, the
   `onceListening` helper, `let mock;`, the `mock = vendorMock.createServer(...)` call with the `await onceListening(mock);`
   after it, and `if (mock) mock.exit();`.
2. Replace the device in `seedDevices` with the Avalon. For the mock:

   ```js
   { id: "AV-001", opts: { address: "127.0.0.1", port: 4028, password: "root" } },
   ```

3. Replace the other two `"vendor-0"` with `"AV-001"`.
4. Replace each `hashrate_rt` with `hashrate_avg`, the hashrate channel the Avalon reports.

`opts` takes the same options as the device's `opts` in `mdk.yaml`. For a real miner, give its address and
`password: process.env.AVALON_PASSWORD`, and copy the `.env` from step 2.2 into the service's folder. Then run the script
from that folder:

```bash
node --env-file-if-exists=.env run-live.js
```

<details>
<summary>Expected output, with your own value</summary>

```text
READY vendor-demo: AV-001
hashrate_avg=<value>
```

</details>

`ERR_WORKER_NOT_READY` means the Kernel did not accept the Worker within 30 seconds: [Worker
troubleshooting][miner-registration-check] covers the causes. Stop the mock with Ctrl+C in its own terminal when you are
done; nothing else stops it.

</Step>

<Step>

### Check the device reports telemetry

Under `mdk run`, add the [telemetry route][telemetry-read] to an app once, sign in, then read the device from a second
terminal:

```bash
curl -sS -H "Authorization: Bearer $TOKEN" http://localhost:3847/apps/fleet/api/fleet/devices/AV-DEV-001/telemetry
```

<details>
<summary>Expected output against the mock, with your own values, shortened</summary>

```text
{"deviceId":"AV-DEV-001","metrics":{"hashrate_avg":299.93,"power":3100,"temperature":36,"fan_speed":0,"status":"mining","uptime":11,"efficiency":10.34,"power_mode":"normal",...
```

</details>

For a real miner, put its device ID, `AV-001`, in the path.

In a service of your own, `run-live.js` from [step 2.3](#23-optional-host-the-worker-in-your-own-service) reads the
device once.

> [!IMPORTANT]
> An error instead of a value? [Read a failed check][read-failed-check].

</Step>

</Steps>

## Troubleshooting

An unreachable miner doesn't fail at load time: the Worker reports the device online and the failure surfaces as
`ERR_MINER_UNREACHABLE` inside the telemetry channel or command response that touched the network, within the device's
`connectTimeout` (2 s by default) when it does not connect and its `timeout` otherwise. A command that waits for the miner's answer (`setLED`, `setupPools` with `pools`) settles `FAILED`; `reboot` and
`setPowerMode` do not wait for one and settle `SUCCESS` either way. A live read of the device stops at the Worker runtime's
[time limit][worker-read-limit] of 8 s: a miner that never answers a connect shows `ERR_MINER_UNREACHABLE` on every
channel after about 6 s, and one that connects but answers too slowly shows `ERR_DEVICE_TIMEOUT` for the channels the
read did not reach. Its `health` channel reports `reachable: false`, and every poll
stores an error point for it, so a snapshot or aggregate never serves its last reading as current. If the Worker
doesn't come up, or a mock port such as `14030` or `4028` is already in use, follow [Worker troubleshooting][miner-troubleshooting].

## Next steps

- Decide how to run the Worker service — [Deployment topologies][deployment-topologies]
- Review telemetry units, command shapes, and error codes — [`mdk-contract.json`][avalon-contract]

## Links

[miner-guide-assumptions]: index.md#prerequisites
<!-- docs@tether.io: miner-guide-assumptions → guides/miners#prerequisites -->

[avalon-usage]: ../../../backend/workers/miners/avalon/USAGE.md
<!-- docs@tether.io: avalon-usage → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/miners/avalon/USAGE.md -->

[install-pattern]: ../../../backend/workers/docs/install-pattern.md
<!-- docs@tether.io: install-pattern → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/install-pattern.md -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md -->

[worker-package]: ../../concepts/the-integration-model.md#where-a-workers-package-comes-from
<!-- docs@tether.io: worker-package → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/the-integration-model.md#where-a-workers-package-comes-from -->

[avalon-contract]: ../../../backend/workers/miners/avalon/mdk-contract.json
<!-- docs@tether.io: avalon-contract → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/miners/avalon/mdk-contract.json -->

[worker-runtime-v2]: ../../../backend/core/mdk-worker/lib/worker-runtime-v2.js
<!-- docs@tether.io: worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/lib/worker-runtime-v2.js -->

[miner-troubleshooting]: troubleshooting.md
<!-- docs@tether.io: miner-troubleshooting → guides/miners/troubleshooting -->

[worker-read-limit]: ../../../backend/core/mdk-worker/README.md#device-read-time-limit
<!-- docs@tether.io: worker-read-limit → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#device-read-time-limit -->

[miner-expected-output]: troubleshooting.md#expected-output
<!-- docs@tether.io: miner-expected-output → guides/miners/troubleshooting#expected-output -->

[test-a-worker]: ../workers/test-a-worker.md
<!-- docs@tether.io: test-a-worker → guides/workers/test-a-worker -->

[test-a-worker-install]: ../workers/test-a-worker.md#install-mdk
<!-- docs@tether.io: test-a-worker-install → guides/workers/test-a-worker#install-mdk -->

[test-a-worker-host]: ../workers/test-a-worker.md#write-the-host-module
<!-- docs@tether.io: test-a-worker-host → guides/workers/test-a-worker#write-the-host-module -->

[test-a-worker-live]: ../workers/test-a-worker.md#register-directly-with-a-live-kernel
<!-- docs@tether.io: test-a-worker-live → guides/workers/test-a-worker#register-directly-with-a-live-kernel -->

[miner-registration-check]: troubleshooting.md#worker-is-not-registered-with-the-kernel
<!-- docs@tether.io: miner-registration-check → guides/miners/troubleshooting#worker-is-not-registered-with-the-kernel -->

[miner-warnings]: troubleshooting.md#mdk-run-warns-that-a-worker-may-be-missing-device-options
<!-- docs@tether.io: miner-warnings → guides/miners/troubleshooting#mdk-run-warns-that-a-worker-may-be-missing-device-options -->

[telemetry-read]: troubleshooting.md#under-mdk-run
<!-- docs@tether.io: telemetry-read → guides/miners/troubleshooting#under-mdk-run -->

[read-failed-check]: troubleshooting.md#read-a-failed-check
<!-- docs@tether.io: read-failed-check → guides/miners/troubleshooting#read-a-failed-check -->

[env-vars]: ../../reference/setup/environment.md#variables-in-mdkyaml
<!-- docs@tether.io: env-vars → reference/setup/environment#variables-in-mdkyaml -->

[env-file]: ../../reference/setup/environment.md#write-a-value-in-env
<!-- docs@tether.io: env-file → reference/setup/environment#write-a-value-in-env -->

[avalon-errors]: ../../../backend/workers/miners/avalon/README.md#errors
<!-- docs@tether.io: avalon-errors → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/miners/avalon/README.md#errors -->
