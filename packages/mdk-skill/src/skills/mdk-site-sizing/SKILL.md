---
name: mdk-site-sizing
description: >
  Size an MDK deployment from a plain description of a site using measured
  benchmark envelopes. Use when the task mentions "size a site", "how many
  Workers", "capacity", "hardware for N miners", "sizing recommendation",
  "deployment envelope", "devices per Worker", or turning benchmark results
  into a Kernel/Worker/Gateway layout.
metadata:
  suite: mdk-developer-skill
  mdk_version: "{{MDK_VERSION}}"
license: Apache-2.0
---

# Size an MDK site from a description

Measured performance data turned into an Agent Skill that sizes an MDK
deployment from a plain description of a site. Bar: the Skill's recommendations
match the measured envelope on a held-out set of site descriptions.

Do **not** invent CPU, RAM, devices-per-Worker, or pass/fail status. Parse the
site, run the sizer, quote the matching envelope.

## When to use

| Situation                                           | Action     |
| --------------------------------------------------- | ---------- |
| "How many Workers for N miners on this host?"       | This skill |
| "Size a site from this description"                 | This skill |
| Turn committed `backend/tests/benchmark/published/<run>/*.json`, or a local `results/*.json`, into advice | Compile the envelope, then this skill |
| Write `mdk.yaml` / `mdk run` after a size is agreed | Hand off to `mdk-deployment` |
| Measure a new host | Point at the [capacity harness](../../../../../backend/tests/benchmark/README.md); do not guess |

## Workflow

Copy this checklist:

```
Task Progress:
- [ ] 1. Parse the site description into facts
- [ ] 2. Run size-site.mjs against the envelope (never skip)
- [ ] 3. Present the script output as the recommendation
- [ ] 4. If status is unmeasured or beyond-envelope, stop claiming support
```

### 1. Parse

Extract facts matching this shape (or run `scripts/parse-site.mjs`):

```json
{
  "devices": [
    { "type": "mdk-worker-whatsminer", "model": "m56s", "count": 80 }
  ],
  "deviceCount": 80,
  "host": {
    "tier": "edge | site-server | custom",
    "cpuCoresPhysical": 16,
    "ramGiB": 64,
    "diskType": "nvme | sata | hdd | sd"
  },
  "kernels": 1,
  "gateways": 1
}
```

Worker `type` values are package names (`mdk-worker-whatsminer`,
`mdk-worker-antminer`, `mdk-worker-avalon`). Map vendor prose (MicroBT,
Bitmain, Canaan) onto those names. Default topology is **1 Kernel, 1 Gateway**.

If a count or family is missing, leave it null. Do not fill gaps with a guess.

### 2. Size (mandatory)

From this skill directory. Never paste the operator's text into a shell
command (not even inside double quotes: `$( )`, backticks and `"` still
expand). Write it verbatim to a file with your file-writing tool, then pass the
file:

```bash
node scripts/size-site.mjs --description-file site.txt --md
# or, if you already wrote facts.json:
node scripts/size-site.mjs facts.json --md
```

The script reads [`references/envelope.json`](./references/envelope.json) and
prints the recommendation. That JSON is the measured envelope. Treat its
`status`, Worker count, devices-per-Worker, and resource numbers as
authoritative.

The envelope shipped with this skill is compiled from two published runs:

| Run | Fleet | Host | MDK Version |
| --- | --- | --- | --- |
| [`2026-08-26-epyc7b12`](../../../../../backend/tests/benchmark/published/2026-08-26-epyc7b12/README.md) | 4,500 devices on 6 Workers: Whatsminer, Antminer and Avalon together | AMD EPYC 7B12, 4 cores, 31 GiB | 0.7.0 |
| [`2026-10-27-m3max`](../../../../../backend/tests/benchmark/published/2026-10-27-m3max/README.md) | Avalon A1346 sweeps, 10 to 5,000 devices on 1 to 5 Workers | Apple M3 Max, 14 cores, 36 GiB | 0.12.1 |

Rebuild the envelope from a clone of the repo:

```bash
# the published runs (the default)
node scripts/compile-envelope.mjs

# local: your own `npm run benchmark` output, gitignored
node scripts/compile-envelope.mjs --from <repo>/backend/tests/benchmark/results
```

`results/` is gitignored, so it is empty until you run the harness yourself.
`published/` carries the committed runs, one directory per measurement date.

### 3. Present

Use the script's `--md` output, or the same table it renders: status, tier,
devices, Workers, devices per Worker, Kernels, Gateways, matching profile,
RSS, CPU, p99, supported-up-to (densest **green** profile on that mix and
tier). Runs with the site write path add Kernel action capacity and the
fleet-wide action time. Repeat the script's caveats verbatim.

Say which action p99 the profile carries: "submit to done" (`e2e`, what an
operator waits for) or "accept under flood" (`accept`, older runs, a queueing
number). Do not compare one with the other.

**Supported** means `status: green` inside the envelope. Amber is "little spare
capacity", not a supported-up-to bound. `beyond-envelope` and `unmeasured` are
not sizes: tell the operator to run the harness.

### 4. Hand-off

Once the operator accepts a green (or explicit amber) layout, use
`mdk-deployment` to write `mdk.yaml` with that Worker count and device split.

## Envelope rules (do not override)

- Match on device-family set, then reference tier (`edge` / `site-server` /
  `custom`). Custom profiles may fill a tier gap; they do not change the host
  tier you report.
- Repeat runs of one profile (`-r1`, `-r2`, ...) count as one profile: red if
  any run was red, otherwise the most common status, with the worst run's
  numbers.
- A mixed-fleet run also answers for each subset of its families: its
  Whatsminer Workers are the measurement for a Whatsminer-only site, up to the
  Whatsminer devices that run carried.
- A site needs at least one Worker per device family.
- Below the smallest measured profile, RSS and CPU sit on a line from an empty
  MDK site (`emptySite`, measured) to that profile; p99 stays at the profile's.
- Action capacity and fleet-wide action time are the covering profile's
  measurement, never scaled or interpolated.
- Covering profile = smallest profile with `deviceCount >= requested` at the
  best pass/fail (`green` then `amber`). Each device family is planned with
  `ceil(familyDevices / devices-per-Worker)` Workers (minimum 1 per family), and
  `workerCount` is their sum, with devices-per-Worker capped at
  `recommendations.maxDevicesPerWorker` (1,000, the published recommended
  operating envelope).
- Resource numbers interpolate between the next-smaller green point and the
  covering profile. Do not extrapolate past the last non-red point and call it
  green.
- Densest green on that mix+tier is `supportedUpTo`. A red profile is a
  measured failure, not a layout to copy.
- Unknown families (no profile in the envelope) → `unmeasured`.

Full compile/lookup notes: [`references/envelope.md`](./references/envelope.md).

## Held-out bar

The bar is that the Skill's recommendations match the measured envelope on a
held-out set of site descriptions. Prove it against the shipped envelope:

```bash
node scripts/eval-held-out.mjs
```

From a clone of the repo, run `node scripts/compile-envelope.mjs` first to
rebuild the envelope from the committed run.

[`eval/held-out.json`](./eval/held-out.json) is the held-out set: prose the
train profiles never use as ids, expected windows read off the envelope.
`eval-held-out.mjs` parses each description, sizes it, and exits 0 only when
every case matches. Do not edit expected windows to make a bad recommendation
pass; fix parse/size or add a measured profile.

## Utility scripts

| Script                 | Run                                                     |
| ---------------------- | ------------------------------------------------------- |
| `parse-site.mjs`       | `node scripts/parse-site.mjs < site.txt`                |
| `size-site.mjs`        | `node scripts/size-site.mjs --description-file site.txt [--md]` |
| `compile-envelope.mjs` | `node scripts/compile-envelope.mjs [--from <dir>]`      |
| `eval-held-out.mjs`    | `node scripts/eval-held-out.mjs`                        |

Execute these. Do not reimplement them in the conversation.
