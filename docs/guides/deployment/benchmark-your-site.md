---
title: Benchmark your site
description: Measure real CPU, RAM, disk, and latency for your MDK deployment and size Workers against pass/fail thresholds
docs@tether_slug: guides/deployment/benchmark-your-site
lastReviewedAt: "0.15.0"
---

Turn a sizing guess into a number you can trust: real Kernel, Gateway, and Worker processes under real load, for
your own hardware. Use the benchmark harness when you want a filled [capacity and metrics template][capacity-template] from measured
runs on your own hardware, instead of by hand. See [when to use this][benchmark-when] for the specific cases.

## Run the benchmark

> Run from `backend/tests/benchmark` in a source checkout, after `npm install` at the repository root. Runtime: the harness
> starts its own Kernel, Gateway, and Worker processes and keeps their state in `.mdk-data/`. `./setup-config.sh` copies the
> `config/*.example` files into `config/`.

- Follow the benchmark harness [config][benchmark-config]
- Use the [quick start][benchmark-run]

> [!NOTE]
> Learn more from the [benchmark readme][benchmark-readme].

## Next steps

- [Benchmark results and operating limits](benchmark-results.md): representative results from this harness, measured limits, and recommended operating envelopes
- Fill in the [capacity and metrics template][capacity-template] by hand for a topology this harness doesn't cover yet
- Run [a multi-Worker site][run-all-workers] to reproduce a profile's topology before benchmarking it

## Links

[capacity-template]: capacity-metrics-template.md
<!-- docs@tether.io: capacity-template → guides/deployment/capacity-metrics-template -->

[run-all-workers]: run-all-workers-site.md
<!-- docs@tether.io: run-all-workers → guides/deployment/run-all-workers-site -->

[benchmark-readme]: ../../../backend/tests/benchmark/README.md
<!-- docs@tether.io: benchmark-readme → guides/deployment/benchmark-your-site#overview -->

[benchmark-when]: ../../../backend/tests/benchmark/README.md#when-to-use-this
<!-- docs@tether.io: benchmark-when → guides/deployment/benchmark-your-site#when-to-use-this -->

[benchmark-config]: ../../../backend/tests/benchmark/config/benchmark.config.json.example
<!-- docs@tether.io: benchmark-config → https://github.com/tetherto/mdk/blob/v1.0.0/backend/tests/benchmark/config/benchmark.config.json.example -->

[benchmark-run]: ../../../backend/tests/benchmark/README.md#quickstart
<!-- docs@tether.io: benchmark-run → guides/deployment/benchmark-your-site#quickstart -->
