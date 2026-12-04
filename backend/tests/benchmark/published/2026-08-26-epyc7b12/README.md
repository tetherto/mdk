---
title: Benchmark report, 2026-08-26, AMD EPYC 7B12
description: A mixed Whatsminer, Antminer and Avalon fleet of 4,500 devices on 6 Workers, measured on one 4-core server
---

## Overview

This directory holds one capacity profile, `cap-4500devices-6workers`, in the slim profile format the site-sizing Skill's
[`compile-envelope.mjs`](../../../../../packages/mdk-skill/src/skills/mdk-site-sizing/scripts/compile-envelope.mjs) reads.
The run used MDK 0.7.0 on 2026-08-26, from 21:50 to 22:02 UTC, on one server with simulated devices in-process.

## Test setup

| Item              | Value                                                   |
| ----------------- | ------------------------------------------------------- |
| CPU               | AMD EPYC 7B12, 4 physical cores, 8 logical              |
| RAM               | 31 GiB                                                  |
| Disk              | SSD                                                     |
| OS and runtime    | Ubuntu 24.04 LTS, Node.js 24.17.0                       |
| MDK               | 0.7.0                                                   |
| Devices           | Simulated in-process                                    |
| Telemetry cadence | Every 10 s per device, per-device RPC timeout 10 s      |
| Load              | Worker query concurrency 100, 60 s soak, 3 s load phases |

| Worker                  | Model     | Devices |
| ----------------------- | --------- | ------- |
| `mdk-worker-whatsminer` | `m56s`    | 800     |
| `mdk-worker-whatsminer` | `m63`     | 650     |
| `mdk-worker-whatsminer` | `m30sp`   | 750     |
| `mdk-worker-antminer`   | `s19xp`   | 700     |
| `mdk-worker-antminer`   | `s19xp_h` | 850     |
| `mdk-worker-avalon`     | `a1346`   | 750     |

## Results

Every pass/fail criterion is green.

| Criterion                                | Bar        | Result              |
| ---------------------------------------- | ---------- | ------------------- |
| Telemetry freshness (cycle / interval)   | < 0.7      | 0.517               |
| Action end-to-end p99                    | ≤ 2,000 ms | 139.9 ms            |
| Steady CPU, busiest process              | ≤ 80%      | 77.7% (`m56s` Worker) |
| Rejected and timed-out requests under load | 0        | 0 of 3,404          |

| Metric                                  | Value                       |
| --------------------------------------- | --------------------------- |
| Site RSS, all MDK processes             | 4,176 MiB                   |
| Host CPU, all MDK processes             | 381% (3.8 of 8 logical cores) |
| Telemetry read p99, single device       | 3,385.7 ms                  |
| Action submit p99, Gateway to Kernel accept | 86.7 ms                 |
| Worker restart, 800 devices             | Owning its fleet in 3.2 s   |
| Kernel restart                          | `READY` in 3.8 s            |

## Next steps

- [Size a site from these profiles](../../../../../packages/mdk-skill/src/skills/mdk-site-sizing/SKILL.md): the site-sizing Skill compiles this run with the other published runs
- [Run the benchmark harness](../../README.md): produce a profile like this one on your own hardware
