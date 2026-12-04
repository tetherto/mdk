# Workers/containers

Mining container orchestration Workers. Containers are physical enclosures that house miners and manage shared infrastructure (cooling, power distribution, network). Each container Worker controls the enclosure's management system independently from the miners inside it.

## Packages

| Directory | Package | Description |
|-----------|---------|-------------|
| [`antspace/`](./antspace/README.md) | `@tetherto/mdk-worker-antspace` | Antspace HK3 hyperscale container |
| [`bitdeer/`](./bitdeer/README.md) | `@tetherto/mdk-worker-bitdeer` | Bitdeer platform integration |

## What container Workers manage

Container Workers manage the physical enclosure infrastructure — distinct from the miners inside it:

- **Thermal management** — enclosure temperature zones, cooling setpoints
- **Power distribution** — PDU monitoring and control
- **Network configuration** — internal switch, IP assignment
- **Environmental monitoring** — ambient temperature, humidity

The miners inside a container each have their own separate Worker process (`workers/miners/*`). Container and miner Workers both register with the same Kernel, which routes commands to each independently.

## Topology example

```text
container-A (Antspace HK3)   ← managed by antspace Worker
├── WM56S-001                ← managed by whatsminer Worker
├── WM56S-002                ← managed by whatsminer Worker
│   ... (10 miners total)
├── ABB B23 power meter      ← managed by power-meter/abb Worker
└── Seneca sensor            ← managed by temperature/seneca Worker
```

## Quickstart

Declare a Worker under [`spec.workers` in `mdk.yaml`](../../../docs/reference/setup/mdk-yaml.md#5-workers-the-worker-package-and-mock) and
[`mdk run`](../../../docs/reference/command-line/cli.md#mdk-run-target-name) boots it. To host one in your own process
instead, set up [`WorkerRuntimeV2`](../../../docs/guides/workers/test-a-worker.md#write-the-host-module) as each package
shows: [host an Antspace Worker](./antspace/README.md#usage) or [host a Bitdeer Worker](./bitdeer/README.md#usage). The
[Worker install pattern](../docs/install-pattern.md) covers what every Worker package shares.
