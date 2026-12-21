---
title: Run a container Worker
description: Task guides for running MDK container Workers
docs@tether_slug: guides/containers
---

## Overview

MDK drives each container system through its own Worker. These guides are task-focused and independent, you only need the one for the hardware you
operate.

> [!NOTE]
> If Kernel, Worker, manager, or thing are unfamiliar, read [terminology][terminology] first.

## Pick your hardware

The authoritative model list for every Worker is the generated [Supported Workers catalog][catalog-containers]. Covered so far:

- [Run a Bitdeer Worker][run-bitdeer]
- [Run an Antspace Worker][run-antspace]

## Prerequisites

Every guide assumes:

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- An MDK project made with `mdk onboard`, with commands run from the project directory
- Outbound UDP access to the HyperDHT bootstrap nodes, or a [private bootstrap][private-dht] on an air-gapped machine

For the mock or development path:

- No physical container is required
- The runnable example for your model starts the bundled mock and registers it

> [!IMPORTANT]
> HRPC relies on HyperDHT for peer connectivity. Use the [network requirements and checks][troubleshooting]
> if an example stalls before printing the Kernel key.

For the deployment path:

- `mdk run`, or a Node.js service or script in your deployment, that runs the MDK Worker with its device list; a
  service [gets the Worker's package][worker-package] from a clone of the repository
- A supported container system reachable from the machine or container running the Worker
- The Worker's README for its device options

## Next steps

- Browse the [Supported Workers catalog][supported-workers]
- New to the moving parts? Read [terminology][terminology] (Kernel, Worker, manager, thing, mock)
- If an example does not start or a mock port is busy, use [Worker troubleshooting][troubleshooting], the same HRPC and DHT checks apply
- Drive the registered device from a dashboard: [run a mining site end to end][get-started]

## Links

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[terminology]: ../../reference/glossary.md
<!-- docs@tether.io: terminology → reference/glossary -->

[catalog-containers]: ../../../backend/workers/docs/supported-workers.md
<!-- docs@tether.io: catalog-containers → reference/workers/supported-workers -->

[supported-workers]: ../../reference/workers/supported-workers.md
<!-- docs@tether.io: supported-workers → reference/workers/supported-workers -->

[run-bitdeer]: run-bitdeer-worker.md
<!-- docs@tether.io: run-bitdeer → guides/containers/run-bitdeer-worker -->

[run-antspace]: run-antspace-worker.md
<!-- docs@tether.io: run-antspace → guides/containers/run-antspace-worker -->

[troubleshooting]: ../miners/troubleshooting.md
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
