# Measured envelope

## Overview

`envelope.json` is the only number source this skill may quote.
[`compile-envelope.mjs`](../scripts/compile-envelope.mjs) builds it from the published benchmark runs, and
[`size-site.mjs`](../scripts/size-site.mjs) looks a site up in it.

## Published runs

| Run | Fleet | Host | MDK Version |
| --- | --- | --- | --- |
| [`2026-08-26-epyc7b12`](../../../../../../backend/tests/benchmark/published/2026-08-26-epyc7b12/README.md) | `cap-4500devices-6workers`: 2,200 Whatsminer, 1,550 Antminer and 750 Avalon devices on 6 Workers | AMD EPYC 7B12, 4 cores, 31 GiB RAM, simulated devices | 0.7.0 |
| [`2026-10-27-m3max`](../../../../../../backend/tests/benchmark/published/2026-10-27-m3max/README.md) | Avalon A1346 only, 10 to 5,000 devices on 1 to 5 Workers; some profiles ran two or three times | Apple M3 Max, 14 cores, 36 GiB RAM, simulated devices | 0.12.1 |

Both hosts are tier `custom`. An answer for an `edge` or `site-server` host still comes from one of them.

## Profile shape

Each profile is either a full harness report (`backend/tests/benchmark/published/<run>/<id>.json` for the committed runs,
`backend/tests/benchmark/results/<id>.json` for a local one) or the slim fields `compile-envelope.mjs` keeps:

- `profileId`, `tier`, `hardware`
- `deviceCount`, `workerCount`, `workers[]` (`type`, `model`, `deviceCount`)
- `status` (`green` / `amber` / `red`)
- `headroomRatio`, `rssSumMiB`, `cpuSumPct`, `readP99Ms`, `actionP99Ms`
- `actionP99Kind`: `e2e` when `actionP99Ms` is a routine action's submit-to-done p99 (`latencies.actionE2e`), `accept` when it
  is the Kernel accept p99 under a flood (`latencies.actionSubmit`, runs from before the site write path)
- `actionCapacityPerSec`: highest Kernel action rate the run sustained (`actionCapacity.capacityPerSec`), `null` on older runs
- `fleetActionMs`: slowest fleet-wide action, one command to every device, until the last finished (`fleetActions[].allExecutedMs`),
  `null` on older runs
- `fleetActionIncompleteRuns`: fleet-wide runs where some device never executed (no `allExecutedMs`). Counted, not dropped, so a
  profile with one failed repeat never reads as "all devices done". `null` on older runs
- `source` (`measured` or `fixture`)
- `runs[]`: the id and status of each run merged into the profile
- `derivedFrom`: the mixed-fleet run a family-subset profile comes from

`status` is the harness verdict, and `thresholds` mirrors the harness bars: `headroomGreenBelow` 0.7, `headroomAmberBelow` 1.0,
routine action e2e p99 500 ms green and 2000 ms amber, fleet-wide action 60 s green and 120 s amber, Kernel action capacity at
least 50/s with p99 under 2000 ms, steady CPU 80% of one core. Runs from before the site write path were judged on a 2000 ms flood
accept p99 instead, and keep the status they recorded. Never compare an `e2e` action p99 with an `accept` one. **Supported up to** is the densest green profile on that family mix and tier, matching the
[capacity metrics template](../../../../../../docs/guides/deployment/capacity-metrics-template.md).

## Repeat runs

Reports named `<profile>-r1`, `-r2`, ... are runs of one profile and compile into a single entry under `<profile>`:

- Any red run makes the profile red. A failure at that size was measured, so a green run beside it is not a supported size.
  `cap-5000devices-5workers` ran red once and green once and compiles red.
- Otherwise the most common status wins, the worse one on a tie. `cap-10devices-1workers` ran green, green, amber and compiles
  green.
- RSS, CPU, headroom, p99 and fleet-wide action time take the worst run, action capacity the lowest, unfinished fleet-wide runs
  add up. When only some runs have an `e2e` action p99, the profile keeps that one

These match how the [benchmark results page](../../../../../../docs/guides/deployment/benchmark-results.md) reads the same runs.

## Mixed-fleet runs

Each Worker serves one device family, so a mixed-fleet run measures every family's Workers while the whole site runs. The
compiler adds a profile for each proper subset of the run's families, named `<run>/<families>`:

| Field | Derived profile |
| --- | --- |
| Workers and devices | The subset's own Workers and devices |
| Status, headroom, read and action p99, action capacity, fleet-wide action | The run's, measured with the full site running |
| RSS and CPU | An empty site with the subset's Workers, plus the subset's share, by device count, of what the run used above its own empty site |

`cap-4500devices-6workers/whatsminer` is 2,200 Whatsminer devices on 3 Workers, so a Whatsminer-only site is green up to 2,200
devices. Red runs derive nothing, because their failure is not attributable to one family.

## Empty site

RSS and CPU count the Kernel, Gateway and Worker processes. The harness's device simulator (`mocks`) is not part of a site and is
left out, as in the harness report.

Each harness report also measures a zero-device baseline: a Kernel, a Gateway and one idle Worker per configured Worker, booted
beside the run. The compiler fits `emptySite` from every baseline as a fixed cost plus a cost per idle Worker:

```json
"emptySite": { "rssMiB": { "base": 234, "perWorker": 82.6 }, "cpuPct": { "base": 0.6, "perWorker": 0 }, "baselines": 16 }
```

Below the smallest measured profile, RSS and CPU sit on the line from an empty site with the recommended Worker count to that
profile. Scaling the profile down in a straight line through zero would drop the fixed cost and quote a 50-device site at tens of
MiB. Latency has no zero-device value, so p99 is the profile's, and the answer says so.

## Recommended cap

`recommendations.maxDevicesPerWorker` is 1,000, the devices-per-Worker row of the recommended operating envelopes on the
benchmark results page (half the largest green profile). The sizer never puts more devices on a Worker than that, even where a
denser profile measured green, and adds a caveat when the cap changes the Worker count. Update it with the page when a new run
changes the recommendation.

## Compile

```bash
# the published runs (default)
node scripts/compile-envelope.mjs

# a local results/ directory from npm run benchmark, gitignored
node scripts/compile-envelope.mjs --from <repo>/backend/tests/benchmark/results
```

Each `--from` directory holds one `.json` per run; `--from` can repeat, and any `--from` replaces the default list.
`compiledAt` is the newest run's end time, so recompiling the same reports writes the same file. When a run is published, add
its directory to `DEFAULT_FROM` in [`compile-envelope.mjs`](../scripts/compile-envelope.mjs), recompile, and re-run
[`eval-held-out.mjs`](../scripts/eval-held-out.mjs): keep any case whose expected window still matches, and rewrite cases the
new data invalidates.

## Lookup

[`size-site.mjs`](../scripts/size-site.mjs) does not invent a topology:

1. It picks the smallest covering profile (`deviceCount >= requested`) at the best status, preferring fewer Workers on a tie.
2. It caps devices per Worker at the recommendation, plans each family's Workers separately (`ceil(familyDevices / devices-per-Worker)`), and sums them into `workerCount`.
3. It interpolates RSS and CPU between the next-smaller green point and that cover. Below the smallest measured point it
   interpolates from an empty site with the same Worker count, and keeps that point's p99.
4. It refuses to label anything past the last non-red point as supported.
