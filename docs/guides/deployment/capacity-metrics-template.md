---
title: Capacity and metrics template
description: Size MDK Workers for a given host and device count by measuring CPU, RAM, disk, cycle headroom, and latency against pass/fail thresholds
docs@tether_slug: guides/deployment/capacity-metrics-template
---

## Overview

This template turns measured runs into **sizing answers**: given your hardware and `N` miners, how many Workers do you need, and what do they cost in CPU, RAM, and disk?

Fill each profile with what is running, record host resources and end-to-end latencies, then derive per-device cost, cycle headroom, and pass/fail status. Use the same percentile set, soak rules, and load definition across profiles so rows stay comparable.

Absolute numbers without reference hardware, device baseline, and a zero-device floor are not enough to size a site. Prefer formulas (`RAM ≈ base + n × per-device`) and headroom ratios over one-off tables.

> [!NOTE]
> The [benchmark harness][benchmark-harness] fills this template in from measured runs automatically. Fill it in by hand only for a topology it doesn't cover yet.

## What a filled profile should answer

| Question | Where it comes from |
| --- | --- |
| How many devices per Worker? | Cycle time / configured interval (headroom); ceiling sweeps |
| How many Workers for `N` devices? | Devices-per-Worker recommendation × `N`, validated by Worker-split sweeps |
| CPU / RAM / disk for that layout | Zero-device baseline + per-device marginal cost |
| Is this configuration supported? | Pass/fail thresholds (green / amber / red) |
| What breaks first? | Profile comparison matrix (the first red row of a sweep) and failure-behavior section |

## Reference hardware

Record one hardware block per profile.

### Hardware block (per profile)

| Field | Value |
| --- | --- |
| Reference tier | `edge` / `site-server` / `custom` |
| CPU model | `_` |
| CPU cores (physical / logical) | `_` / `_` |
| RAM | `_` GiB |
| Disk type | NVMe / SATA SSD / HDD / SD-class / other |
| Disk size | `_` GiB |
| OS | `_` |
| Node.js version | `_` |
| MDK version / commit | `_` |
| Network path to devices | local LAN / VLAN / WAN / simulated-in-process |
| Notes | `_` |

### Reference tiers

| Tier | Intent | Typical shape (fill with your lab hosts) |
| --- | --- | --- |
| `edge` | Small box colocated with a rack or container | `_` cores, `_` GiB RAM, SD-class or SATA |
| `site-server` | Proper site host for hundreds–thousands of devices | `_` cores, `_` GiB RAM, NVMe |

Map a customer host to the nearest tier before quoting sizing numbers. If hardware differs materially (especially disk class or core count), treat results as indicative only.

## Capacity profile

Define what is running before you measure anything.



### Workers

List Worker types and device counts.

| Worker type | Device count | Max Device count | real / simulated |
| --- | --- | --- | - |
| `_` | `_` | `_` | - |
| `_` | `_` | `_` | - |



### Run reproducibility

Define enough that someone outside the team can repeat the run.

| Field | Value |
| --- | --- |
| Profile id | e.g. `cap-100devices-2workers` |
| `n` (samples per latency row) | `_` (minimum recommended: `_`) |
| Soak duration | `_` (minimum **24 h** for growth / leak claims) |
| Load generator | name / script / commit |
| Read load definition | e.g. `R` concurrent telemetry reads, mix `_` |
| Action load definition | e.g. `A` actions/s, types `_`, batch size `_` |
| Alert induction method | real condition / injected / wait |
| Config artifact path / hash | `_` |
| Start time (UTC) | `_` |
| End time (UTC) | `_` |

## Resource metrics template

Record process-level and site-level resources. CPU and RSS are sampled cross-process (e.g. `ps -o rss,pcpu`), which any consumer can do without being inside the Node process — heap and external/buffer memory need in-process instrumentation instead, so they're out of scope here even though Hypercore traffic shows up outside the V8 heap.

### Per process

Repeat one table per process (Kernel, each Worker, Gateway, MCP, and the mock devices on a simulated run).

| Metric | Unit | Warm (after READY) | Steady (end of soak) | Peak | Notes |
| --- | --- | --- | --- | --- | --- |
| CPU average | % of 1 core or host | `_` | `_` | `_` | |
| CPU peak | % | `_` | `_` | `_` | |
| RSS | MiB | `_` | `_` | `_` | |

### Site aggregate

| Metric | Unit | Value |
| --- | --- | --- |
| Sum of process RSS | MiB / GiB | `_` |
| Host CPU (all MDK processes) | % | `_` |

### Storage breakdown

Per-Worker-store disk size and growth (Kernel/Gateway/alerts/logs storage isn't broken out per worker, so it's out of scope here; the
[retention table][retention] says what bounds each store). Growth/day is a real delta — size at profile start vs. now — divided by the run's own elapsed time; label **indicative** unless the soak is at least 24 h. Projections are linear extrapolations of that rate, not a model of Hyperbee/Corestore's actual (non-linear) growth curve — do not extrapolate a short soak to 12 months and treat it as a commitment.

| Store | Size now (MiB) | Growth / day (MiB) | Projected 6 mo (GiB) | Projected 12 mo (GiB) |
| --- | --- | --- | --- | --- |
| `_` | `_` | `_` | `_` | `_` |
| **Total** | `_` | `_` | `_` | `_` |

### Zero-device baseline and per-device marginal cost

Sums do not extrapolate. Measure a **zero-device** (or idle Worker with no owned devices) baseline, then subtract to get marginal cost.

| Metric | Zero-device baseline | At `D` devices | Per-device marginal | Unit |
| --- | --- | --- | --- | --- |
| CPU (site, all MDK processes) | `_` | `_` | `_` | % of 1 core |
| RSS (site, all MDK processes) | `_` | `_` | `_` | MiB |

**Sizing formulas** (fill coefficients from the table):

```text
RSS  ≈ RSS_base  + D × RSS_per_device
CPU  ≈ CPU_base  + D × CPU_per_device
```

State whether coefficients are per Worker process or site-wide, and which reference tier they belong to.

## Device baseline (MDK overhead)

Firmware round-trip dominates on real hardware. Record device-only response time so you can subtract it from MDK path latencies.

| Measurement | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | Real / simulated |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Device-only telemetry / status read | Direct to device (no MDK) or mock equivalent | `_` | `_` | `_` | `_` | `_` | |
| Device-only action ack | Direct to device | `_` | `_` | `_` | `_` | `_` | |

| Derived | Formula | Value |
| --- | --- | --- |
| MDK overhead (read p99) | MDK path p99 − device-only p99 | `_` ms |
| MDK overhead (action exec p99) | Exec path p99 − device-only p99 | `_` ms |

The number that makes MDK credible for sizing is the **overhead MDK adds** on top of what the device itself takes.

## Cycle headroom (devices per Worker signal)

For each profile, record how long a full collection cycle takes against the interval it is configured for. The ratio is headroom; the point where it crosses **1.0** is the practical answer to "how many devices per Worker."

| Metric | Value | Unit |
| --- | --- | --- |
| Configured telemetry interval | `_` | ms |
| Full collection cycle time (worst Worker, all owned devices) | `_` | ms (avg / max: `_` / `_`) |
| Cycle headroom ratio | `_` | `cycle_time` / interval |
| Devices owned by this Worker | `_` | count |
| Unreachable devices during cycle | `_` | count |
| Timeout budget consumed by unreachable devices | `_` | ms |

| Headroom | Meaning |
| --- | --- |
| `< 0.7` | Comfortable |
| `0.7–1.0` | Amber — little spare capacity |
| `≥ 1.0` | Overrun — reduce devices per Worker or raise concurrency / interval |

## Throughput under load

Record sustained rates and backpressure.

| Metric | Value | Unit |
| --- | --- | --- |
| Sustained telemetry reads / s | `_` | 1/s |
| Sustained actions / s | `_` | 1/s |
| Queue depth (peak / steady) | `_` / `_` | count |
| Rejected requests | `_` | count |
| Timed-out requests | `_` | count |
| Failure codes (reads) | `_` | count per code |
| Failure codes (actions) | `_` | count per code |

## Site write path

Record what the site's commands do: routine commands through the Gateway followed to execution, one command to every
device at once (a fleet-wide change), and the Kernel's accept capacity as a rate. A command completes at the first status
poll that sees a terminal state (`SUCCESS`, `FAILED`, or `TIMEOUT`).

This section is where the write path is measured, and other sections reuse its numbers rather than measuring them again:

| Value here | Also recorded as |
| --- | --- |
| Routine commands: execution and end to end | The execution and end-to-end rows of the [write / action path][write-action-path], and the "Action e2e p99" threshold |
| Fleet-wide change: slowest "All executed ms" | The "Fleet-wide action" threshold |
| Kernel accept capacity: highest sustainable rate | "Sustained actions / s" in [throughput under load][throughput], and the "Action accept capacity" threshold |
| Kernel accept capacity: accept latency at the highest sustainable step | The direct submit row of the [write / action path][write-action-path] |

The routine commands' accept row is its own measurement, taken at the routine rate. The Gateway submit row of the
[write / action path][write-action-path] times sequential submits instead, so record both.

### Routine commands (through the Gateway)

Send commands through the Gateway at a realistic rate and follow each one until it settles.

| Measurement | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- |
| Accept (submit → `QUEUED`) | `_` | `_` | `_` | `_` | `_` | `_` |
| Execution (Kernel accept → device ack) | `_` | `_` | `_` | `_` | `_` | `_` |
| End to end (submit → executed, seen by client) | `_` | `_` | `_` | `_` | `_` | `_` |

| Field | Value |
| --- | --- |
| Rate, action type, and duration | `_` /s of `_` for `_` ms |
| Outcomes | `_` per terminal state |
| Status polling (the measurement's own load on the Kernel) | `_` calls, `_` /s, at most `_` commands in flight |

### Fleet-wide change (every device once)

Send one command to every device at once, both as individual sends and as batches per Worker, and repeat each. The
slowest run is the one judged.

| Method | Rep | All accepted ms | All executed ms | Execution p50 / p99 ms | Outcome |
| --- | --- | --- | --- | --- | --- |
| `D` × `sendCommand` at once | `_` | `_` | `_` | `_` / `_` | `_` |
| `sendCommandBatch`, `_` call(s) of ≤ `_` | `_` | `_` | `_` | `_` / `_` | `_` |

### Kernel accept capacity (direct submit ramp)

Submit commands straight to the Kernel at a fixed rate per step, whatever the answers, and raise the rate step by step. A
step is sustainable when its accept p99 stays within the bar, nothing is rejected or timed out, and both the commands sent
and the accepts per second keep up with the offered rate. The ramp stops after the first step that isn't sustainable.

| Offered /s | Offered actual /s | Commands | Accepted /s | Peak in flight | Accept p50 / p99 ms | Rejected + timed out | Sustainable |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `_` | `_` | `_` | `_` | `_` | `_` / `_` | `_` | yes / no |

| Field | Value |
| --- | --- |
| Capacity (highest sustainable offered rate) | `_` /s |
| Kernel ceiling (highest accepted /s in any step) | `_` /s |
| Target (expected peak command rate × headroom) | `_` /s |

## Latency metrics template

All latencies in **milliseconds** use the same percentile set across profiles so rows are comparable. Record `n` on every row (see run reproducibility).

### Read path (telemetry and state)

Time from consumer request until usable payload returns.

| Operation | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Telemetry read (single device) | Gateway → Kernel → Worker → Gateway | `_` | `_` | `_` | `_` | `_` | `_` |
| Telemetry read (single device) | Client → Kernel → Worker (bypasses Gateway) | `_` | `_` | `_` | `_` | `_` | `_` |
| Telemetry / overview read (aggregate) | Gateway → app runtime → Kernel → Workers | `_` | `_` | `_` | `_` | `_` | `_` |
| Device list / registry read | Client → Kernel (bypasses Gateway) | `_` | `_` | `_` | `_` | `_` | `_` |

Scheduled Kernel telemetry pull and health ping are Kernel-internal timers with no client-observable start/end signal distinct from the reads above — not independently measurable without in-process Kernel instrumentation, so they're not tracked as separate rows.

### Write / action path

Split **submit** and **execution** so bottlenecks are visible. Submission ends when the Kernel accepts the command (`status: 'QUEUED'`); execution settles asynchronously after acceptance, so the two stay separate measurements even at a single required vote — the Avalon Worker the benchmark harness drives allowlists all its write actions at one vote, which only removes the separate approval round, not the execution step, and container Workers such as Antspace and Bitdeer allowlist some actions at two votes, adding a real approval round. A harness that times acceptance alone leaves the execution and end-to-end rows blank rather than filling them with the submit number.

| Operation | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Send / submit action | Client → Gateway → Kernel accept | `_` | `_` | `_` | `_` | `_` | `_` |
| Send / submit action (direct, at sustainable capacity) | Client → Kernel accept | `_` | `_` | `_` | `_` | `_` | `_` |
| Action execution (Kernel dispatch → Worker → device ack) | Kernel ActionCaller → Worker → device | `_` | `_` | `_` | `_` | `_` | `_` |
| End-to-end write action (submit → executed / terminal state) | Client → … → device → client-visible result | `_` | `_` | `_` | `_` | `_` | `_` |

Record separately by action type (for example reboot vs setPowerMode vs `updateThing`).

| Action type | `reqVotes` | e2e p50 ms | e2e p99 ms | exec-only p50 ms | exec-only p99 ms | n |
| --- | --- | --- | --- | --- | --- | --- |
| `_` | `_` | `_` | `_` | `_` | `_` | `_` |

### Alerts path

Track delivery — when Kernel or Gateway consumers can read the alert — separately by boundary. Alert generation (condition → persisted alert record) happens synchronously inside the Worker process and isn't independently observable without in-process instrumentation, so it isn't tracked as its own row.

| Operation | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Alert visible via Kernel (pull / list / query) | Consumer → Kernel → alert source | `_` | `_` | `_` | `_` | `_` | `_` |
| Alert visible via Gateway (HTTP / WebSocket / app route) | Consumer → Gateway → Kernel / store | `_` | `_` | `_` | `_` | `_` | `_` |

Fan-out to N subscribers and historical (range-read) alert queries need Gateway capabilities (a subscription/push mechanism, a history store) beyond a single request/response endpoint — out of scope until the Gateway carries one.

## Pass / fail thresholds

Set site-wide defaults, then mark each profile green / amber / red.

| Criterion | Green | Amber | Red | Profile result |
| --- | --- | --- | --- | --- |
| Telemetry freshness (cycle ≤ interval) | headroom `< 0.7` | `0.7–1.0` | `≥ 1.0` | `_` |
| Action e2e p99 (routine, submit → executed) | `≤ _` ms | `≤ _` ms | above amber, or any command not executed | `_` |
| Fleet-wide action (every device executed, slowest run) | `≤ _` ms | `≤ _` ms | above amber, or any device not executed | `_` |
| Action accept capacity (highest sustainable submit rate) | `≥ _` /s | `≥ _` /s | below amber | `_` |
| Steady-state CPU (host or busiest process) | `≤ _` % | `≤ _` % | above amber | `_` |
| Rejected + timed-out under sustained load | `0` | `< _` | otherwise | `_` |
| RSS slope over 24 h soak | flat / `_` MiB/h | `_` | clear leak | `_` |

**Supported up to** means the densest green profile on that reference tier (devices per Worker and total `D`). Publish that bound explicitly after ceiling sweeps.

## Failure behavior

Measure process failure recovery on at least one profile per reference tier. "Unreachable device" can only be induced fleet-wide if every device behind a Worker shares one mock/gateway endpoint rather than an isolated one per device — note the actual scope achieved, not just "one device" by assumption.

| Scenario | Metric | Value | Notes |
| --- | --- | --- | --- |
| Worker restart | Time to healthy / owning devices again | `_` ms | |
| Worker restart | Time to device reads served again | `_` ms | from the kill |
| Kernel restart | Time to READY | `_` ms | |
| Kernel restart | Time to device reads served again | `_` ms | from the kill |
| Unreachable device | Time until a read fails (measured) | `_` ms | from the kill; note whether the failure mode was a fast refusal or an actual hang |
| Unreachable device | Time until every channel fails (measured) | `_` ms | from the kill; cached channels return the last values until then |
| Unreachable device | Time to reads served again after the mocks return | `_` ms | |
| Unreachable device | Effect on cycle time (measured) | `_` | live drill result |
| Unreachable device | Effect on cycle time (analytical, hung-device worst case) | `_` | timeout × ⌈unreachable count / concurrency⌉ |
| Unreachable device | Timeout budget per device | `_` ms | from operating parameters |
| 24 h soak | RSS slope (MiB / h) per process | `_` | leak detection |
| 24 h soak | FD / socket slope (per hour) per process | `_` | |

## Profile comparison matrix

One row per capacity profile. Copy columns as needed. Leave cells blank until measured. Use the harness's profile id form, `cap-<N>devices-<W>workers` (for example `cap-100devices-2workers`), so hand-filled rows match harness reports. For a repeat run, add an `-r<n>` suffix as the [benchmark quickstart][benchmark-repeat-runs] describes.

| Profile id | Tier | Real/sim | Kernels | Gateways | Apps | W | D | Alert rules | CPU sum % | RSS sum | Heap sum | Disk now | Disk/day | Headroom | Reads/s | Actions/s | Rejects+timeouts | Read p99 | Action e2e p99 | Alert gen p99 | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `cap-12devices-3workers` | `_` | `_` | 1 | 1 | 1 | 3 | 12 | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |
| `cap-50devices-<W>workers` | `_` | `_` | 1 | 1 | `_` | `_` | 50 | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |
| `cap-100devices-<W>workers` | `_` | `_` | 1 | 1 | `_` | `_` | 100 | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |
| `cap-500devices-<W>workers` | `_` | `_` | 1 | 1 | `_` | `_` | 500 | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |
| `cap-1000devices-<W>workers` | `_` | `_` | 1 | 1 | `_` | `_` | 1000 | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |
| `cap-5000devices-<W>workers` | `_` | `_` | 1 | 1 | `_` | `_` | 5000 | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |
| `cap-custom` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` | `_` |

## Measurement checklist

Use the same checklist for every profile so results stay comparable.

1. Record reference hardware (tier, CPU, RAM, disk class, OS, Node, MDK, network path)
2. Record the capacity profile (control plane, Workers, devices, real vs simulated, operating parameters including alert rule count)
3. Record run reproducibility (`n`, soak ≥ 24 h for growth/leak claims, load generator, config hash)
4. Bring the site to READY; capture zero-device baseline if this run includes marginal-cost derivation
5. Sample CPU and RSS on a fixed interval throughout the soak; sample open FDs/sockets and on-disk store size at start and end (heap/external memory need in-process instrumentation and stay out of scope)
6. Measure device-only baseline response times; derive MDK overhead
7. Measure full telemetry cycle time vs configured interval (headroom)
8. Drive a defined read load; record read-path latencies and sustained reads/s
9. Drive the site's write path: routine commands at a realistic rate, followed to execution (submit, exec, e2e); one command to
   every device at once, individually and in batches (time until every device has executed it); and the accept capacity, ramping
   the submit rate until the accept p99 or rejects say it is no longer sustainable (actions/s, queue depth, rejects/timeouts)
10. Induce or wait for alerts; record Kernel and Gateway visibility latencies (alert generation itself is Worker-internal and not independently observable)
11. Run failure drills (Worker restart, Kernel READY, unreachable-device impact — measured live plus the analytical hung-device worst case) for the profile set
12. Compute storage growth per Worker store from the soak (size at start vs. now, divided by elapsed time); label 6/12-month projections **indicative**
13. Apply pass/fail thresholds; copy summary into the comparison matrix and relevant sweep tables
14. Note failures, timeouts, config drift, and which single variable changed vs the previous profile

## Links

[write-action-path]: #write--action-path

[throughput]: #throughput-under-load

[retention]: ../../concepts/the-storage-model.md#retention
<!-- docs@tether.io: retention → concepts/the-storage-model#retention -->

[benchmark-harness]: benchmark-your-site.md
<!-- docs@tether.io: benchmark-harness → guides/deployment/benchmark-your-site -->

[benchmark-repeat-runs]: ../../../backend/tests/benchmark/README.md#quickstart
<!-- docs@tether.io: benchmark-repeat-runs → guides/deployment/benchmark-your-site#quickstart -->
