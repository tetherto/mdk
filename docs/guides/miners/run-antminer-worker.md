---
title: Run an Antminer Worker
description: Add the external antminer-mdk-worker plugin to an MDK project with mdk add worker, then run it against its mock or a real device.
docs@tether_slug: guides/miners/run-antminer-worker
lastReviewedAt: "0.15.0"
---

## TL;DR

> Run from your project folder (holding `mdk.yaml`). Runtime: `mdk run`. `mdk add worker` installs the plugin there, and
> `mdk run` writes the Kernel key to `.mdk/kernel.key`.

- `mdk add worker github:bitmain-official/antminer-mdk-worker#<ref> --name antminer` adds the plugin with its mock switched on
- `mdk run` starts the Worker and its mock; `mdk status` in a second terminal shows it `READY`
- [Check the device reports telemetry](#check-the-device-reports-telemetry) with `curl` through the Gateway: `READY` proves the
  Worker registered, not that its device answers

## Overview

Antminer support ships as the external [`antminer-mdk-worker`][antminer-mdk-worker] contract plugin, maintained by
Bitmain. It's a plain `mdk-contract.json` plus handler files, with no model allowlist: compatibility comes from the
firmware capabilities each miner reports. `mdk add worker` installs it into an MDK project from GitHub, and `mdk run`
hosts it against its bundled mock or a real miner. A Node.js service can host it on [`WorkerRuntimeV2`][worker-runtime-v2]
instead, through the adapter this repo ships.

## Prerequisites

Review the [common deployment prerequisites][miner-guide-assumptions] before you start.

Deployment-specific requirements:

- An MDK project with `mdk.yaml`, from `mdk onboard`
- An Antminer running stock firmware and reachable from the machine or container running the Worker
- The miner's HTTP CGI API reachable, port `80` by default
- HTTP Digest credentials for the miner. The factory default is `root`/`root`; use your site's configured credentials

<Steps>

<Step>

### Add the Worker

`antminer-mdk-worker` is a git dependency, not a package on the npm registry. Add it at the commit MDK tests against, the
`ref` of its entry in [`external-workers.json`][external-workers], from the project directory:

```bash
mdk add worker github:bitmain-official/antminer-mdk-worker#4fd776b4a048a1bc8284ec2eceed82b4631f960c --name antminer --seed-opts
```

The command pins that commit in `package.json` and writes the Worker into `mdk.yaml` with the plugin's mock switched on:
`config.mock` names `mock/cgi-server.js`, and one device points at that mock on a local port. `--seed-opts` runs one file of
the plugin, its `smoke.config.js`, to seed the device with the address, port, and credentials the mock expects; without it,
the device gets placeholder options. The [`mdk add worker` reference][cli-add-worker] covers how that file runs and every
field the command seeds. npm warns that it skips the integrity check for the git dependency; the install still succeeds,
and [Worker troubleshooting][miner-dependency] explains why.

<details>
<summary>What the command writes to mdk.yaml</summary>

```yaml
spec:
  workers:
    - name: antminer
      package: antminer-mdk-worker
      config:
        mock: mock/cgi-server.js
        telemetryPollIntervalMs: 60000
        devices:
          - id: antminer-0
            opts:
              address: 127.0.0.1
              port: 18080
              username: root
              password: test
```

</details>

</Step>

<Step>

### Run against the mock

The mock enforces real digest authentication, serves every CGI endpoint the Worker uses, and applies command writes to
its state. `mdk run` starts it with the Worker:

```bash
mdk run
```

Expected output includes a line for the Worker, with your own key:

```text
✔ worker antminer ready 4ba643c6bc5e27ea
```

Check the stack from a second terminal in the project directory:

```bash
mdk status
```

Expected output ends with:

```text
  WORKER    REGISTERED  STATE  HEALTH   DEVICES
  antminer  yes         READY  HEALTHY  1

✔ Health: healthy
```

While the stack runs, the Worker serves live telemetry (hashrate, power, temperature) from the mock.

> [!IMPORTANT]
> `READY` and `HEALTHY` prove the Worker registered, not that its device answers: [what a healthy run shows][miner-expected-output]
> covers the difference. To see a reading, [check the device reports telemetry](#check-the-device-reports-telemetry).

</Step>

<Step>

### Connect a miner

#### 3.1 Declare your miner

Replace the `antminer` entry `mdk add worker` wrote, rather than adding a second one: point the device at the real miner and
drop `mock`. Replace the example address and username with your miner's values:

```yaml
spec:
  workers:
    - name: antminer
      package: antminer-mdk-worker
      config:
        telemetryPollIntervalMs: 60000   # written by mdk add worker
        devices:
          - id: AM-001
            opts: { address: 192.168.1.10, port: 80, username: root, password: "${ANTMINER_PASSWORD}", type: miner-am-s21 }
```

The password is a `${ANTMINER_PASSWORD}` placeholder, so it stays out of `mdk.yaml`. Add it to the project's `.env`, quoted as
[writing a value in `.env`][env-file] describes:

```text
ANTMINER_PASSWORD='<your-miner-password>'
```

Keep `.env` out of version control and readable by you alone (`chmod 600 .env`).
The CLI [resolves the placeholder][env-vars] when it loads `mdk.yaml`, and stops with an error naming the variable when it
is unset.

Device `opts` fields the plugin reads:

| Field                   | Required | Description                                                                   |
| ----------------------- | -------- | ----------------------------------------------------------------------------- |
| `address`               | Yes      | Miner IPv4 address or hostname. `host` is accepted as an alias                |
| `username`              | No       | HTTP Digest username. Defaults to `root`                                      |
| `password`              | No       | HTTP Digest password. Defaults to `root`; override with the real credentials |
| `port`                  | No       | HTTP API port. Defaults to `80`                                               |
| `timeout`               | No       | Per-request timeout in milliseconds. Defaults to `10000`                      |
| `type`                  | No       | Device type tag such as `miner-am-s21xp_hyd`. Resolves the rated J/TH reported in `snap` |
| `nominalEfficiencyWThs` | No       | Overrides the nominal efficiency table for `snap`                             |
| `conf`                  | No       | Configured pools (`conf.pools`, max 3), timeouts, and size limits             |

Run `mdk run` and `mdk status` again, then read `AM-001` through the [telemetry route][telemetry-read]: the status row looks
the same when the miner is unreachable, so only the read proves it answers.

> [!WARNING]
> Make sure each miner's IP is reachable from the machine or container running the Worker before registering.
> Commands act on physical hardware. Prioritize thermal safety.

> [!IMPORTANT]
> The device list is fixed when the Worker starts. There is no `registerThing`/`updateThing`/`forgetThings` equivalent:
> adding, updating, or removing a device means editing `devices` and restarting the Worker.

#### 3.2 (Optional) Host the Worker in your own service

A Node.js service that hosts its own Workers runs the plugin on [`WorkerRuntimeV2`][worker-runtime-v2] instead of
`mdk run`. Copy the [Antminer adapter][mvp-site-adapter] and the [`miner-metadata.js`][mvp-site-metadata] it loads,
and add `debug` to your dependencies. The adapter maps a seed device list onto the runtime and forwards `allowedKeys` and
`allowAll`; the metadata schema declares the Starter site's own placement fields (`container`, `pdu`, `socket`), so
replace them with your site's. `bootAntminerWorker` in that example's `backend/site.js` shows the call. After
`kernel.registerWorker`, [check that the Kernel accepted the Worker][miner-registration-check], then
[check a device reports telemetry][telemetry-check] from the same service.

The [`antminer-mdk-worker`][antminer-mdk-worker] README and USAGE document the plugin's telemetry channels, commands,
failure semantics, and live-device test scripts in full; the shared [install pattern][install-pattern] covers the
broader deployment mechanics.

</Step>

<Step>

### Check the device reports telemetry

Under `mdk run`, add the [telemetry route][telemetry-read] to an app once, sign in, then read the device from a second
terminal:

```bash
curl -sS -H "Authorization: Bearer $TOKEN" http://localhost:3847/apps/fleet/api/fleet/devices/antminer-0/telemetry
```

Expected output against the mock, with your own values, shortened:

```text
{"deviceId":"antminer-0","metrics":{"hashrate_rt":198.45,"hashrate_avg":199.61,"hashrate_ideal":200,"power":3420,"efficiency":17.1,"temperature":97,"ambient_temp":32.5,...
```

`mdk add worker` seeds the mock's device ID; for a real miner, put the ID you declared in `mdk.yaml` in the path.

> [!IMPORTANT]
> An error instead of a value? [Read a failed check][read-failed-check].

</Step>

</Steps>

## Troubleshooting

An unreachable miner doesn't fail at load time: the Worker reports the device online and the failure surfaces inside
the telemetry channel or command response that touched the network. If the Worker doesn't come up, or a mock port is
already in use, follow [Worker troubleshooting][miner-troubleshooting].

## Next steps

- Understand the [deployment topologies][deployment-topologies] for running the Worker service
- Review [`antminer-mdk-worker`][antminer-mdk-worker]'s own [`mdk-contract.json`][antminer-contract] for telemetry
  units, command shapes, and error codes; it isn't vendored into this repo

## Links

[miner-guide-assumptions]: index.md#prerequisites
<!-- docs@tether.io: miner-guide-assumptions → guides/miners#prerequisites -->

[antminer-mdk-worker]: https://github.com/bitmain-official/antminer-mdk-worker
<!-- docs@tether.io: external link — preserve URL -->

[antminer-contract]: https://github.com/bitmain-official/antminer-mdk-worker/blob/4fd776b4a048a1bc8284ec2eceed82b4631f960c/mdk-contract.json
<!-- docs@tether.io: external link — preserve URL -->

[external-workers]: ../../../backend/workers/external-workers.json
<!-- docs@tether.io: external-workers → https://github.com/tetherto/mdk/blob/v0.15.0/backend/workers/external-workers.json -->

[cli-add-worker]: ../../reference/command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source
<!-- docs@tether.io: cli-add-worker → reference/command-line/cli#mdk-add-app-source-and-mdk-add-worker-source -->

[miner-dependency]: troubleshooting.md#antminer-or-whatsminer-installs-an-unexpected-dependency
<!-- docs@tether.io: miner-dependency → guides/miners/troubleshooting#antminer-or-whatsminer-installs-an-unexpected-dependency -->

[miner-expected-output]: troubleshooting.md#expected-output
<!-- docs@tether.io: miner-expected-output → guides/miners/troubleshooting#expected-output -->

[miner-registration-check]: troubleshooting.md#worker-is-not-registered-with-the-kernel
<!-- docs@tether.io: miner-registration-check → guides/miners/troubleshooting#worker-is-not-registered-with-the-kernel -->

[worker-runtime-v2]: ../../../backend/core/mdk-worker/lib/worker-runtime-v2.js
<!-- docs@tether.io: worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/mdk-worker/lib/worker-runtime-v2.js -->

[mvp-site-adapter]: ../../../examples/mvp-site/backend/antminer-adapter.js
<!-- docs@tether.io: mvp-site-adapter → https://github.com/tetherto/mdk/blob/v0.15.0/examples/mvp-site/backend/antminer-adapter.js -->

[install-pattern]: ../../../backend/workers/docs/install-pattern.md
<!-- docs@tether.io: install-pattern → https://github.com/tetherto/mdk/blob/v0.15.0/backend/workers/docs/install-pattern.md -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v0.15.0/docs/concepts/deployment-topologies.md -->

[miner-troubleshooting]: troubleshooting.md
<!-- docs@tether.io: miner-troubleshooting → guides/miners/troubleshooting -->

[mvp-site-metadata]: ../../../examples/mvp-site/backend/miner-metadata.js
<!-- docs@tether.io: mvp-site-metadata → https://github.com/tetherto/mdk/blob/v0.15.0/examples/mvp-site/backend/miner-metadata.js -->

[telemetry-read]: troubleshooting.md#under-mdk-run
<!-- docs@tether.io: telemetry-read → guides/miners/troubleshooting#under-mdk-run -->

[telemetry-check]: troubleshooting.md#in-a-script-that-boots-its-own-kernel
<!-- docs@tether.io: telemetry-check → guides/miners/troubleshooting#in-a-script-that-boots-its-own-kernel -->

[read-failed-check]: troubleshooting.md#read-a-failed-check
<!-- docs@tether.io: read-failed-check → guides/miners/troubleshooting#read-a-failed-check -->

[env-vars]: ../../reference/setup/environment.md#variables-in-mdkyaml
<!-- docs@tether.io: env-vars → reference/setup/environment#variables-in-mdkyaml -->

[env-file]: ../../reference/setup/environment.md#write-a-value-in-env
<!-- docs@tether.io: env-file → reference/setup/environment#write-a-value-in-env -->
