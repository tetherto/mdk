# Workers/temperature

Temperature and humidity sensor Workers. These Workers connect to environmental sensors and report ambient conditions through the MDK Protocol. Used to monitor container and rack-level temperatures independent of the miners' chip temperature sensors.

## Packages

| Directory | Package | Device |
|-----------|---------|--------|
| [`seneca/`](./seneca/README.md) | `@tetherto/mdk-worker-seneca` | Seneca Z-4RTD-2 (Modbus TCP) |

## Common telemetry

| Field | Unit | Description |
|-------|------|-------------|
| `temperature` | °C | Ambient temperature reading |

## Deployment

Typically one sensor per container, placed at the air/liquid inlet:

```text
container-A
├── 10x miners
├── ABB B23 power meter
└── Seneca Z-4RTD-2 (temperature/seneca Worker) ← inlet monitoring
```

## Quickstart

Declare a Worker under [`spec.workers` in `mdk.yaml`](../../../docs/reference/setup/mdk-yaml.md#5-workers-the-worker-package-and-mock) and
[`mdk run`](../../../docs/reference/command-line/cli.md#mdk-run-target-name) boots it. To host one in your own process
instead, set up [`WorkerRuntimeV2`](../../../docs/guides/workers/test-a-worker.md#write-the-host-module) as the package
shows: [host a Seneca Worker](./seneca/README.md#usage). The [Worker install pattern](../docs/install-pattern.md) covers
what every Worker package shares.
