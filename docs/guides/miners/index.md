---
title: Run a miner Worker
description: Task guides for running MDK miner Workers, Antminer, Whatsminer, and Avalon. Each guide is independent; read only the one for your hardware.
docs@tether_slug: guides/miners
---

## Overview

MDK drives each miner brand through its own Worker. These guides are task-focused and **independent**; you only need the one for the hardware you operate.

> [!NOTE]
> If Kernel, Worker, manager, or thing are unfamiliar, read [terminology][terminology] first.

## Pick your hardware

The authoritative model list for every Worker is the generated [Supported Workers catalog][catalog-miners]. For example, you may:

- [Run an Antminer Worker][run-antminer]
- [Run a Whatsminer Worker][run-whatsminer]
- [Run an Avalon Worker][run-avalon]

## Prerequisites

Every guide assumes:

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- An MDK project made with `mdk onboard`, with commands run from the project directory
- Outbound UDP access to the HyperDHT bootstrap nodes, or a [private bootstrap][private-dht] on an air-gapped machine

For the mock/development path:

- No physical miner is required
- The runnable example for your model starts the bundled mock device and registers it

> [!IMPORTANT]
> HRPC relies on HyperDHT for peer connectivity. Use the [network requirements and checks][troubleshooting]
> if an example stalls before printing the Kernel key.

For the deployment path:

- A Node.js service or script in your deployment that runs the MDK Worker and registers devices; [where a Worker's
  package comes from][worker-package] says how it installs the Worker
- A supported miner reachable from the machine or container running the Worker
- Access to the miner's native API and credentials, if that API requires them
- The Worker's README (and `USAGE.md` where present) for its device options

## Next steps

- Browse the [Supported Workers catalog][supported-workers]
- New to the moving parts? Read [terminology][terminology] (Kernel, Worker, manager, thing, mock)
- If an example does not start or a mock port is busy, use [troubleshooting][troubleshooting]
- Drive the registered device from a dashboard: [run a mining site end to end][get-started]

## Links

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[terminology]: ../../reference/glossary.md
<!-- docs@tether.io: terminology → reference/glossary -->

[catalog-miners]: ../../../backend/workers/docs/supported-workers.md
<!-- docs@tether.io: catalog-miners → reference/workers/supported-workers -->

[supported-workers]: ../../reference/workers/supported-workers.md
<!-- docs@tether.io: supported-workers → reference/workers/supported-workers -->

[run-antminer]: run-antminer-worker.md
<!-- docs@tether.io: run-antminer → guides/miners/run-antminer-worker -->

[run-whatsminer]: run-whatsminer-worker.md
<!-- docs@tether.io: run-whatsminer → guides/miners/run-whatsminer-worker -->

[run-avalon]: run-avalon-worker.md
<!-- docs@tether.io: run-avalon → guides/miners/run-avalon-worker -->

[troubleshooting]: troubleshooting.md
<!-- docs@tether.io: troubleshooting → guides/miners/troubleshooting -->
[worker-package]: ../../concepts/the-integration-model.md#where-a-workers-package-comes-from
<!-- docs@tether.io: worker-package → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/the-integration-model.md#where-a-workers-package-comes-from -->

[get-started]: ../../tutorials/run-a-site.md
<!-- docs@tether.io: get-started → tutorials/run-a-site -->

[private-dht]: ../deployment/private-dht.md
<!-- docs@tether.io: private-dht → guides/deployment/private-dht -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->
