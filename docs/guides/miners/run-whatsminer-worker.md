---
title: Run a Whatsminer Worker
description: Add the external whatsminer-mdk-worker plugin to an MDK project with mdk add worker, then run it against its mock or a real device.
docs@tether_slug: guides/miners/run-whatsminer-worker
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run from your project folder (holding `mdk.yaml`). Runtime: `mdk run`. `mdk add worker` installs the plugin there, and
> `mdk run` writes the Kernel key to `.mdk/kernel.key`.

- `mdk add worker github:whatsminer/whatsminer-mdk-worker#<ref> --name whatsminer` adds the plugin with its mock switched on
- `mdk run` starts the Worker and its mock; `mdk status` in a second terminal shows it `READY`
- [Check the device reports telemetry](#check-the-device-reports-telemetry) with `curl` through the Gateway: `READY` proves the
  Worker registered, not that its device answers

## Overview

Whatsminer support ships as the external [`whatsminer-mdk-worker`][whatsminer-mdk-worker] contract plugin: a plain
`mdk-contract.json` plus handler files, with no model allowlist. Compatibility comes from the firmware API each miner
reports. `mdk add worker` installs it into an MDK project from GitHub, and `mdk run` hosts it against its bundled mock or
a real miner. A Node.js service can host it on [`WorkerRuntimeV2`][worker-runtime-v2] instead, through the adapter this
repo ships.

## Prerequisites

Review the [common deployment prerequisites][miner-guide-assumptions] before you start.

Deployment-specific requirements:

- An MDK project with `mdk.yaml`, from `mdk onboard`
- A supported Whatsminer device reachable from the machine or container running the Worker
- The miner API reachable over encrypted TCP: with no `port` set, the plugin probes API v3 on `4433` first, then API v2
  on `4028`; set either port to pin that version
- The Whatsminer API password, from which the plugin derives its auth tokens. API v3 firmware also takes an API
  `account`: the account set up on your miner

<Steps>

<Step>

### Add the Worker

If you chose `whatsminer-mdk-worker` in `mdk onboard`, the project already has this Worker at the same commit, with its
mock switched on, named `whatsminer-mdk-worker-a`: skip the command below, which would add a second one, and read that name
wherever this guide says `whatsminer`, and `whatsminer-mdk-worker-a-0` for `whatsminer-0`.

`whatsminer-mdk-worker` is a git dependency, not a package on the npm registry. Add it at the commit MDK tests against,
the `ref` of its entry in [`external-workers.json`][external-workers], from the project directory:

```bash
mdk add worker github:whatsminer/whatsminer-mdk-worker#a47fa82020454f9bfa9963ccaaa319b7948e8aa2 --name whatsminer --seed-opts
```

The command pins that commit in `package.json` and writes the Worker into `mdk.yaml` with the plugin's mock switched on:
`config.mock` names `mock/api-v3-server.js`, and one device points at that mock on a local port. `--seed-opts` runs one file
of the plugin, its `smoke.config.js`, to seed the device with the address, port, API version, account, and password the mock
expects. Without it, every telemetry read fails: the device gets placeholder options. The
[`mdk add worker` reference][cli-add-worker] covers how that file runs and every field the command seeds. npm prints a
deprecation warning for `crypto-js`, a dependency the plugin declares, and a warning that it skips the integrity check for the
git dependency; the install still succeeds, and [Worker troubleshooting][miner-dependency] explains both.

<details>
<summary>What the command writes to mdk.yaml</summary>

```yaml
spec:
  workers:
    - name: whatsminer
      package: whatsminer-mdk-worker
      config:
        mock: mock/api-v3-server.js
        telemetryPollIntervalMs: 60000
        devices:
          - id: whatsminer-0
            opts:
              address: 127.0.0.1
              port: 18080
              apiVersion: 3.0.3
              account: admin
              password: super
              type: miner-wm-m56s
```

</details>

</Step>

<Step>

### Run against the mock

The mock answers the API v3 protocol the Worker speaks. `mdk run` starts it with the Worker:

```bash
mdk run
```

<details>
<summary>Expected output includes a line for the Worker, with your own key</summary>

```text
✔ worker whatsminer ready 11db6adad0a9bea8
```

</details>

Check the stack from a second terminal in the project directory:

```bash
mdk status
```

<details>
<summary>Expected output ends with</summary>

```text
  WORKER      REGISTERED  STATE  HEALTH   DEVICES
  whatsminer  yes         READY  HEALTHY  1

✔ Health: healthy
```

</details>

While the stack runs, the Worker serves live telemetry (hashrate, power, temperature) from the mock.

> [!IMPORTANT]
> `READY` and `HEALTHY` prove the Worker registered, not that its device answers: [what a healthy run shows][miner-expected-output]
> covers the difference. To see a reading, [check the device reports telemetry](#check-the-device-reports-telemetry).

</Step>

<Step>

### Connect a miner

#### 3.1 Declare your miner

Replace the `whatsminer` entry `mdk add worker` wrote, rather than adding a second one: point the device at the real miner,
drop `mock`, and drop the mock's `port` and `apiVersion` so the plugin probes the
firmware. Replace the example address and account with your miner's values:

```yaml
spec:
  workers:
    - name: whatsminer
      package: whatsminer-mdk-worker
      config:
        telemetryPollIntervalMs: 60000   # written by mdk add worker
        devices:
          - id: WM-001
            opts: { address: 192.168.1.10, password: "${WHATSMINER_PASSWORD}", account: admin, type: miner-wm-m56s }
```

The password is a `${WHATSMINER_PASSWORD}` placeholder, so it stays out of `mdk.yaml`. Add it to the project's `.env`, quoted as
[writing a value in `.env`][env-file] describes:

```text
WHATSMINER_PASSWORD='<your-miner-password>'
```

Keep `.env` out of version control and readable by you alone (`chmod 600 .env`).
The CLI [resolves the placeholder][env-vars] when it loads `mdk.yaml`, and stops with an error naming the variable when it
is unset.

Leave `port` unset so the plugin probes API v3 on `4433` and then API v2 on `4028`; set it only to pin one version.
`account` is read by API v3 firmware and ignored by API v2. Leave it unset and the plugin sends `super`. The
[`whatsminer-mdk-worker`][whatsminer-mdk-worker] README lists every device option.

Run `mdk run` and `mdk status` again, then read `WM-001` through the [telemetry route][telemetry-read]: the status row looks
the same when the miner is unreachable, so only the read proves it answers.

> [!IMPORTANT]
> `mdk run` warns that the device may be missing `apiVersion`; that is expected, since the plugin probes the firmware for it.
> The read doesn't test the password: only commands use it. For an error on every channel, [read a failed check][read-failed-check].

> [!WARNING]
> Make sure each miner's IP is reachable from the machine or container running the Worker before registering.
> Commands act on physical hardware. Prioritize thermal safety.

> [!IMPORTANT]
> The device list is fixed when the Worker starts. There is no `registerThing`/`updateThing`/`forgetThings` equivalent:
> adding, updating, or removing a device means editing `devices` and restarting the Worker.

#### 3.2 (Optional) Host the Worker in your own service

A Node.js service that hosts its own Workers runs the plugin on [`WorkerRuntimeV2`][worker-runtime-v2] instead of `mdk run`.
[Test a new Worker][test-a-worker] gives the service's code: follow its [Install MDK][test-a-worker-install] step, then save
its [host module][test-a-worker-host] as `index.js` and its [live-Kernel script][test-a-worker-live] as `run-live.js`. The
script registers the Worker and reads one device's telemetry. This section gives the changes that are the Whatsminer's own.
Ignore Install MDK's advice on where to create the folder, which is for a package of your own: the service's folder
can be anywhere, since `index.js` loads the plugin from where npm installs it.

Install the plugin in the service's folder, at the commit MDK tests against:

```bash
npm install github:whatsminer/whatsminer-mdk-worker#a47fa82020454f9bfa9963ccaaa319b7948e8aa2
```

To try the service before connecting hardware, start the plugin's mock in a second terminal, from the same folder. It
listens on the port the plugin probes first:

```bash
node node_modules/whatsminer-mdk-worker/scripts/run-v3-mock.js 4433
```

<details>
<summary>Expected output</summary>

```text
WhatsMiner API v3 mock listening on 127.0.0.1:4433
```

</details>

In `index.js`, load the plugin from where npm installed it:

```js
const WORKER_DIR = path.dirname(require.resolve("whatsminer-mdk-worker/package.json"));
```

In `run-live.js`:

1. Delete the example's own mock, since the plugin's mock runs in its own terminal: the `vendorMock` line, the
   `onceListening` helper, `let mock;`, the `mock = vendorMock.createServer(...)` call with the `await onceListening(mock);`
   after it, and `if (mock) mock.exit();`.
2. Replace the device in `seedDevices` with the Whatsminer. For the mock:

   ```js
   { id: "WM-001", opts: { address: "127.0.0.1", password: "super", account: "admin", type: "miner-wm-m56s" } },
   ```

3. Replace the other two `"vendor-0"` with `"WM-001"`.

`opts` takes the same options as the device's `opts` in `mdk.yaml`. For a real miner, give its address and
`password: process.env.WHATSMINER_PASSWORD`, and copy the `.env` from step 3.1 into the service's folder. Then run the script
from that folder:

```bash
node --env-file-if-exists=.env run-live.js
```

<details>
<summary>Expected output, with your own value</summary>

```text
READY vendor-demo: WM-001
hashrate_rt=<value>
```

</details>

`ERR_WORKER_NOT_READY` means the Kernel did not accept the Worker within 30 seconds: [Worker
troubleshooting][miner-registration-check] covers the causes.

The MVP site, MDK's example mining site in `examples/mvp-site`, hosts the same plugin through its own
[Whatsminer adapter][mvp-site-adapter], which adds the site's placement fields from [`miner-metadata.js`][mvp-site-metadata].

The [`whatsminer-mdk-worker`][whatsminer-mdk-worker] README documents the plugin's own `mdk-contract.json`, supported
models, and connection options in full; the shared [install pattern][install-pattern] covers the broader deployment
mechanics.

</Step>

<Step>

### Check the device reports telemetry

Under `mdk run`, add the [telemetry route][telemetry-read] to an app once, sign in, then read the device from a second
terminal:

```bash
curl -sS -H "Authorization: Bearer $TOKEN" http://localhost:3847/apps/fleet/api/fleet/devices/whatsminer-0/telemetry
```

<details>
<summary>Expected output against the mock, with your own values, shortened</summary>

```text
{"deviceId":"whatsminer-0","metrics":{"hashrate_rt":101.84,"hashrate_avg":101.84,"power":3247.64,"temperature":92.9,"fan_speed_in":4980,"fan_speed_out":5070,"status":"mining","uptime":1175,"accepted_shares":0,"rejected_shares":0,"pool_url":"stratum+tcp://pool.example:3333","efficiency":31.88,"power_mode":"normal","api_version":"3.0.3",...
```

</details>

`mdk add worker` seeds the mock's device ID; for a real miner, put the ID you declared in `mdk.yaml` in the path.

> [!IMPORTANT]
> An error instead of a value? [Read a failed check][read-failed-check].

</Step>

</Steps>

## Troubleshooting

An unreachable miner doesn't fail at load time: the Worker reports the device online and the failure surfaces inside
the telemetry channel or command response that touched the network. If the Worker doesn't come up, or a mock port such
as the seeded `18080` is already in use, follow [Worker troubleshooting][miner-troubleshooting].

## Next steps

- Understand the [deployment topologies][deployment-topologies] for running the Worker service
- Review [`whatsminer-mdk-worker`][whatsminer-mdk-worker]'s own `mdk-contract.json` for telemetry units, command
  shapes, and error codes; it isn't vendored into this repo

## Links

[miner-guide-assumptions]: index.md#prerequisites
<!-- docs@tether.io: miner-guide-assumptions → guides/miners#prerequisites -->

[whatsminer-mdk-worker]: https://github.com/whatsminer/whatsminer-mdk-worker
<!-- docs@tether.io: external link — preserve URL -->

[external-workers]: ../../../backend/workers/external-workers.json
<!-- docs@tether.io: external-workers → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/external-workers.json -->

[cli-add-worker]: ../../reference/command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source
<!-- docs@tether.io: cli-add-worker → reference/command-line/cli#mdk-add-app-source-and-mdk-add-worker-source -->

[miner-dependency]: troubleshooting.md#antminer-or-whatsminer-installs-an-unexpected-dependency
<!-- docs@tether.io: miner-dependency → guides/miners/troubleshooting#antminer-or-whatsminer-installs-an-unexpected-dependency -->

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

[worker-runtime-v2]: ../../../backend/core/mdk-worker/lib/worker-runtime-v2.js
<!-- docs@tether.io: worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/lib/worker-runtime-v2.js -->

[mvp-site-adapter]: ../../../examples/mvp-site/backend/whatsminer-adapter.js
<!-- docs@tether.io: mvp-site-adapter → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/whatsminer-adapter.js -->

[install-pattern]: ../../../backend/workers/docs/install-pattern.md
<!-- docs@tether.io: install-pattern → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/install-pattern.md -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md -->

[miner-troubleshooting]: troubleshooting.md
<!-- docs@tether.io: miner-troubleshooting → guides/miners/troubleshooting -->

[mvp-site-metadata]: ../../../examples/mvp-site/backend/miner-metadata.js
<!-- docs@tether.io: mvp-site-metadata → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/miner-metadata.js -->

[telemetry-read]: troubleshooting.md#under-mdk-run
<!-- docs@tether.io: telemetry-read → guides/miners/troubleshooting#under-mdk-run -->

[read-failed-check]: troubleshooting.md#read-a-failed-check
<!-- docs@tether.io: read-failed-check → guides/miners/troubleshooting#read-a-failed-check -->

[env-vars]: ../../reference/setup/environment.md#variables-in-mdkyaml
<!-- docs@tether.io: env-vars → reference/setup/environment#variables-in-mdkyaml -->

[env-file]: ../../reference/setup/environment.md#write-a-value-in-env
<!-- docs@tether.io: env-file → reference/setup/environment#write-a-value-in-env -->
