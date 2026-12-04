'use strict'

// Turns a profile run's raw measurements into the pass/fail + comparison
// artifacts described in docs/guides/deployment/capacity-metrics-template.md.
// renderMarkdown() mirrors that template's own section headings and table
// shapes exactly, cell for cell — real measurements where this harness has
// them, `_` (the template's own placeholder convention) everywhere it
// doesn't (heap/external memory, FDs, sockets, on-disk size, alert
// generation/Gateway/fan-out/history, action-approval, failure drills — see
// each section's comment below and README's "What's measured vs. left
// blank"; alert Kernel-visibility latency and induced-rule counts ARE
// measured, see renderLatency's Alerts path). Writes one JSON
// (machine-readable, feeds sweep comparison matrices) and one Markdown
// (this template-shaped render) file per profile under results/.

const path = require('path')
const fs = require('fs')
const { config } = require('./site')
const { dirSizeBytes } = require('./metrics')

function tier (value, greenBelow, amberBelow) {
  if (value == null) return '_'
  if (value < greenBelow) return 'green'
  if (value < amberBelow) return 'amber'
  return 'red'
}

// Lower is better: green at <= greenMax, amber at <= amberMax, red above.
function tierAtMost (value, greenMax, amberMax) {
  if (value == null) return '_'
  if (value <= greenMax) return 'green'
  if (value <= amberMax) return 'amber'
  return 'red'
}

function worstOf (tiers) {
  if (tiers.includes('red')) return 'red'
  if (tiers.includes('amber')) return 'amber'
  if (tiers.some((t) => t === '_')) return '_'
  return 'green'
}

// The site write path's derived numbers, shared by the verdict, the report
// and the comparison matrix (see runRoutineActions / runFleetAction /
// runCapacityRamp in lib/load.js).
function writePathStats (profile) {
  const routine = profile.routineActions || null
  const fleet = profile.fleetActions || []
  const capacity = profile.actionCapacity || null
  const routineAttempted = routine ? routine.attempted : 0
  const routineFailed = routine ? routineAttempted - ((routine.outcomes && routine.outcomes.SUCCESS) || 0) : 0
  const fleetAttempted = fleet.reduce((sum, r) => sum + r.devices, 0)
  const fleetFailed = fleet.reduce((sum, r) => sum + r.failed, 0)
  // Slowest run decides: any run where a device did not execute counts as unbounded.
  const fleetWorstMs = fleet.length
    ? (fleet.some((r) => r.allExecutedMs == null) ? Infinity : Math.max(...fleet.map((r) => r.allExecutedMs)))
    : null
  return {
    routine,
    fleet,
    capacity,
    fleetWorstMs,
    fleetFailed,
    routineAttempted,
    routineFailed,
    actionAttempted: routineAttempted + fleetAttempted,
    actionFailed: routineFailed + fleetFailed
  }
}

function evaluateThresholds (profile, thresholds) {
  const headroomStatus = tier(profile.headroomRatio, thresholds.headroomGreenBelow, thresholds.headroomAmberBelow)
  const wp = writePathStats(profile)

  // Routine command, submit -> executed (template row "Action e2e p99").
  // Any routine command that did not execute is red, whichever stage it failed
  // at: a refused submit only reaches the accept recorder, and a run where
  // every accepted command failed has no e2e samples at all.
  const e2e = profile.latencies.actionE2e
  const e2eP99 = e2e && e2e.n ? e2e.p99Ms : null
  let actionE2eStatus
  if (wp.routineAttempted > 0 && wp.routineFailed > 0) actionE2eStatus = 'red'
  else if (e2eP99 == null) actionE2eStatus = wp.routineAttempted > 0 ? 'red' : '_'
  else if (e2e.errors > 0) actionE2eStatus = 'red'
  else actionE2eStatus = tierAtMost(e2eP99, thresholds.actionE2eP99GreenMs, thresholds.actionE2eP99AmberMs)

  // Fleet-wide change: every device executed, slowest run.
  const fleetActionStatus = wp.fleetWorstMs == null
    ? '_'
    : tierAtMost(wp.fleetWorstMs, thresholds.fleetActionGreenMs, thresholds.fleetActionAmberMs)

  // Kernel accept capacity against the site's expected peak x headroom.
  const cap = wp.capacity ? wp.capacity.capacityPerSec : null
  const actionCapacityStatus = cap == null
    ? '_'
    : (cap >= thresholds.actionCapacityTargetPerSec ? 'green' : (cap >= thresholds.actionCapacityTargetPerSec / 2 ? 'amber' : 'red'))

  // Busiest single process, not the sum — see the "Steady-state CPU (host
  // or busiest process — state which)" threshold row.
  const cpu = Math.max(...Object.values(profile.resourceSummary).map((s) => s.avgCpuPct || 0))
  const cpuStatus = cpu == null ? '_' : (cpu <= thresholds.steadyCpuPctOfOneCore ? 'green' : 'red')

  // Reads under load plus every routine and fleet-wide command that did not
  // execute. The capacity ramp is left out: its last step is overloaded on
  // purpose, and it already stops at the first step that sheds or queues.
  const rejectsPlusTimeouts = profile.throughput.rejected + profile.throughput.timedOut + wp.actionFailed
  // Amber band per the template's own 3-tier definition (green `0`, amber
  // `< _`, red otherwise): a run that deliberately oversaturates the read
  // path (see renderThroughput) is expected to shed a few requests without
  // that meaning the system is actually failing — only red when attrition
  // exceeds rejectPlusTimeoutAmberPctOfAttempted of everything attempted.
  const attempted = profile.throughput.completed + profile.throughput.rejected + profile.throughput.timedOut + wp.actionAttempted
  const rejectsPct = attempted > 0 ? rejectsPlusTimeouts / attempted : 0
  const rejectsStatus = rejectsPlusTimeouts <= thresholds.rejectPlusTimeoutMax
    ? 'green'
    : (rejectsPct < thresholds.rejectPlusTimeoutAmberPctOfAttempted ? 'amber' : 'red')

  // A soak shorter than the template's 24h minimum makes the MiB/h
  // extrapolation noise-dominated (a few KB of GC jitter over milliseconds
  // reads as gigabytes/hour) — cap its severity at amber so it's visible in
  // the report without failing the whole profile on statistical noise.
  const isIndicativeSoak = profile.runReproducibility.soakMs < profile.runReproducibility.soakMinimumMsForGrowthClaims
  const rssSlope = profile.rssSlopeMiBPerHour
  // A full soak is held to the leak bar; a short run only to the load-calibrated one.
  const rssBar = isIndicativeSoak
    ? thresholds.rssSlopeFlatMiBPerHour
    : (thresholds.rssSlopeLeakMiBPerHour ?? thresholds.rssSlopeFlatMiBPerHour)
  // On a full soak only growth is a leak: a heap that shrinks over 24h is not one. A short
  // run keeps reading the magnitude, since its slope is noise in either direction.
  const rssMeasure = isIndicativeSoak ? Math.abs(rssSlope) : rssSlope
  let rssStatus = rssSlope == null
    ? '_'
    : (rssMeasure <= rssBar ? 'green' : 'red')
  if (isIndicativeSoak && rssStatus === 'red') rssStatus = 'amber'

  const overall = worstOf([headroomStatus, actionE2eStatus, fleetActionStatus, actionCapacityStatus, cpuStatus, rejectsStatus, rssStatus])

  return {
    telemetryFreshness: headroomStatus,
    actionE2eP99: actionE2eStatus,
    fleetAction: fleetActionStatus,
    actionCapacity: actionCapacityStatus,
    steadyCpu: cpuStatus,
    rejectsPlusTimeouts: rejectsStatus,
    rssSlope: rssStatus,
    rssSlopeIndicative: isIndicativeSoak,
    overall
  }
}

function fmt (n, digits = 1) {
  return n == null ? '_' : Number(n).toFixed(digits)
}

// A 0..1 ratio as a whole percentage; '_' when absent (a profile from before the bar existed).
function pct (r) {
  return r == null ? '_' : `${fmt(r * 100, 0)}%`
}

// --- Reference hardware ----------------------------------------------------

function renderHardware (hw) {
  return `## Reference hardware

### Hardware block (per profile)

| Field | Value |
| --- | --- |
| Reference tier | ${hw.referenceTier} |
| CPU model | ${hw.cpuModel} |
| CPU cores (physical / logical) | ${hw.cpuCoresPhysical} / ${hw.cpuCoresLogical} |
| RAM | ${hw.ramGiB} GiB |
| Disk type | ${hw.diskType} |
| Disk size | ${hw.diskSizeGiB} GiB |
| OS | ${hw.os} |
| Node.js version | ${hw.nodeVersion} |
| MDK version / commit | ${hw.mdkVersion} |
| Network path to devices | ${hw.networkPath} |
| Notes | ${hw.notes} |
`
}

// --- Capacity profile: Workers, Run reproducibility -------------------------

// The entry's configured ceiling, if this (type, model) still has one in the
// current config.workers — a sweep step's max may differ from a manual
// --devices override that doesn't correspond to any configured entry.
function configuredCeiling (type, model) {
  const spec = config.workers.find((w) => w.type === type && w.model === model)
  return spec ? spec.ceiling : null
}

function renderWorkersTable (workersBreakdown) {
  const rows = workersBreakdown.map((w) => {
    const ceiling = configuredCeiling(w.type, w.model)
    const max = ceiling && ceiling.maxDeviceCount ? ceiling.maxDeviceCount : '_'
    return `| ${w.type} (${w.model}) | ${w.deviceCount} | ${max} | simulated |`
  }).join('\n')
  return `## Capacity profile

### Workers

| Worker type | Device count | Max Device count | real / simulated |
| --- | --- | --- | --- |
${rows}
`
}

function renderRunReproducibility (profile) {
  const rr = profile.runReproducibility
  return `### Run reproducibility

| Field | Value |
| --- | --- |
| Profile id | ${profile.profileId} |
| \`n\` (samples per latency row) | ${rr.n} (minimum recommended: ${rr.nMinimumRecommended}) |
| Soak duration | ${rr.soakMs} ms ${rr.soakMs < rr.soakMinimumMsForGrowthClaims ? '(**indicative** — below the 24h minimum for growth/leak claims)' : ''} |
| Read load definition | ${rr.readLoadConcurrency} concurrent telemetry reads for ${rr.readLoadDurationMs} ms |
| Action load definition | \`${rr.actionType}\`: routine ${rr.routineActionRatePerSec}/s through the Gateway for ${rr.routineActionDurationMs} ms; fleet-wide burst (every device once, individual + per-Worker batch of ≤ ${rr.batchMaxDeviceIds}) × ${rr.fleetActionReps}; direct accept-capacity ramp ${rr.capacityRampRatesPerSec.join('/')}/s, ${rr.capacityRampStepMs} ms per step |
| Start time (UTC) | ${profile.timestamps.startUtc} |
| End time (UTC) | ${profile.timestamps.endUtc} |
`
}

// --- Resource metrics: per process, site aggregate, storage, zero-device ---

// RSS has real warm/steady/peak samples (ResourceSampler tracks first/last/
// peak already); CPU average only has an overall run average (shown under
// Steady, the most representative single number); heap/external/FDs/
// sockets/disk aren't visible cross-process via `ps` — that needs in-process
// instrumentation this harness doesn't have (see README).
function renderProcessTable (label, s) {
  return `#### ${label}

| Metric | Unit | Warm (after READY) | Steady (end of soak) | Peak | Notes |
| --- | --- | --- | --- | --- | --- |
| CPU average | % of 1 core | \`_\` | ${fmt(s.avgCpuPct)} | \`_\` | sampled cross-process via \`ps -o pcpu\` |
| CPU peak | % | \`_\` | \`_\` | ${fmt(s.peakCpuPct)} | |
| RSS | MiB | ${fmt(s.firstRssMiB)} | ${fmt(s.lastRssMiB)} | ${fmt(s.peakRssMiB)} | sampled cross-process via \`ps -o rss\` |
`
}

function renderSiteAggregate (profile) {
  const summaries = Object.values(profile.resourceSummary)
  const rssSum = summaries.reduce((sum, s) => sum + (s.avgRssMiB || 0), 0)
  const cpuSum = summaries.reduce((sum, s) => sum + (s.avgCpuPct || 0), 0)
  return `### Site aggregate

| Metric | Unit | Value |
| --- | --- | --- |
| Sum of process RSS | MiB | ${fmt(rssSum, 0)} |
| Host CPU (all MDK processes) | % | ${fmt(cpuSum)} |
`
}

// Only worker stores — Kernel/Gateway/alerts/logs storage isn't broken out
// per worker, so it doesn't belong in a "which worker costs how much disk"
// table. Row labels match the Workers table's own `type (model)` naming so
// the two tables cross-reference by the same name. Growth/day is a real
// delta — startSizeBytes was snapshotted right at profile start (see
// storeSizesAtStartBytes in processes/run-process.js), re-measured here
// (report-render time, i.e. "now") — divided by the run's own elapsed time,
// same short-soak caveat as the RSS slope (see Run reproducibility).
function renderStorageBreakdown (profile) {
  const rr = profile.runReproducibility
  const elapsedDays = (new Date(profile.timestamps.endUtc) - new Date(profile.timestamps.startUtc)) / 86400000
  const indicative = rr.soakMs < rr.soakMinimumMsForGrowthClaims

  const rows = profile.storePaths.workerStores.map((w) => {
    const nowBytes = dirSizeBytes(w.path)
    const sizeMiB = nowBytes / (1024 * 1024)
    const growthMiBPerDay = elapsedDays > 0 ? (nowBytes - w.startSizeBytes) / (1024 * 1024) / elapsedDays : null
    return { label: `${w.type} (${w.model})`, sizeMiB, growthMiBPerDay }
  })
  const totalMiB = rows.reduce((sum, r) => sum + r.sizeMiB, 0)
  const totalGrowthMiBPerDay = rows.every((r) => r.growthMiBPerDay != null)
    ? rows.reduce((sum, r) => sum + r.growthMiBPerDay, 0)
    : null

  const projected = (sizeMiB, growthMiBPerDay, months) =>
    growthMiBPerDay == null ? null : (sizeMiB + growthMiBPerDay * 30 * months) / 1024

  const fmtGrowth = (g) => `${fmt(g, 4)}${indicative ? ' (**indicative**)' : ''}`
  const workerRows = rows.map((r) =>
    `| ${r.label} | ${fmt(r.sizeMiB)} | ${fmtGrowth(r.growthMiBPerDay)} | ${fmt(projected(r.sizeMiB, r.growthMiBPerDay, 6), 4)} | ${fmt(projected(r.sizeMiB, r.growthMiBPerDay, 12), 4)} |`
  ).join('\n')

  return `### Storage breakdown

Growth/day is a real delta (size at profile start vs. now), divided by this run's own elapsed time (${fmt(elapsedDays * 24, 2)} h) — the same short-soak caveat as the RSS slope applies (see Run reproducibility): a soak below the 24h minimum makes this **indicative**, not a committed growth rate. Projections are linear extrapolations of that rate.

| Store | Size now (MiB) | Growth / day (MiB) | Projected 6 mo (GiB) | Projected 12 mo (GiB) |
| --- | --- | --- | --- | --- |
${workerRows}
| **Total** | ${fmt(totalMiB)} | ${fmtGrowth(totalGrowthMiBPerDay)} | ${fmt(projected(totalMiB, totalGrowthMiBPerDay, 6), 4)} | ${fmt(projected(totalMiB, totalGrowthMiBPerDay, 12), 4)} |
`
}

// mocks is excluded from both sides of the subtraction — it's a
// benchmark-simulation artifact (one TCP listener per worker, regardless of
// device count with the current mock topology), never part of a real MDK
// deployment, so it doesn't belong in a per-device marginal-cost figure.
function mdkOnlySummaries (resourceSummary) {
  return Object.entries(resourceSummary).filter(([key]) => key !== 'mocks').map(([, s]) => s)
}

function sumMetric (summaries, key) {
  return summaries.reduce((total, s) => total + (s[key] || 0), 0)
}

// Baseline comes from a same-shape Kernel + Gateway + one idle Worker per
// configured type/model (0 owned devices each), booted and sampled
// alongside the real run (see runZeroDeviceBaseline in processes/run-process.js)
// — a real subtraction, not a placeholder. Heap/external/FDs/sockets stay
// unmeasured (see README); disk growth needs repeated measurements over
// time, which a single snapshot baseline can't give either.
function renderZeroDeviceBaseline (profile) {
  const baseline = mdkOnlySummaries(profile.zeroDeviceBaseline.resourceSummary)
  const atD = mdkOnlySummaries(profile.resourceSummary)
  const d = profile.deviceCount

  const baselineCpu = sumMetric(baseline, 'avgCpuPct')
  const baselineRss = sumMetric(baseline, 'avgRssMiB')
  const atDCpu = sumMetric(atD, 'avgCpuPct')
  const atDRss = sumMetric(atD, 'avgRssMiB')
  const marginalCpu = d > 0 ? (atDCpu - baselineCpu) / d : null
  const marginalRss = d > 0 ? (atDRss - baselineRss) / d : null

  return `### Zero-device baseline and per-device marginal cost

Baseline: Kernel + Gateway + one idle Worker per configured type/model (0
owned devices each), booted and sampled the same way as the real run,
concurrently with it. \`mocks\` is excluded from both sides — see note below.

| Metric | Zero-device baseline | At ${d} devices | Per-device marginal | Unit |
| --- | --- | --- | --- | --- |
| CPU (site, all MDK processes) | ${fmt(baselineCpu)} | ${fmt(atDCpu)} | ${fmt(marginalCpu, 4)} | % of 1 core |
| RSS (site, all MDK processes) | ${fmt(baselineRss, 0)} | ${fmt(atDRss, 0)} | ${fmt(marginalRss, 4)} | MiB |
`
}

// worker-N keys are named after the Workers table's own `type (model)` —
// same name, so a reader can cross-reference the two tables directly.
function processLabel (key, workersBreakdown) {
  const m = /^worker-(\d+)$/.exec(key)
  if (!m) return key
  const w = workersBreakdown[Number(m[1])]
  return w ? `${w.type} (${w.model})` : key
}

function renderResourceMetrics (profile) {
  const processTables = Object.entries(profile.resourceSummary)
    .map(([key, s]) => renderProcessTable(processLabel(key, profile.workersBreakdown), s)).join('\n')
  return `## Resource metrics template

Sampled per OS process by pid (\`ps -o rss,pcpu\`) at ${profile.runReproducibility.resourceSampleIntervalMs} ms intervals — real per-process numbers, not one blended figure, but no heap/external breakdown (that needs in-process instrumentation this harness doesn't have).

### Per process

${processTables}
${renderSiteAggregate(profile)}
${renderStorageBreakdown(profile)}
${renderZeroDeviceBaseline(profile)}`
}

// --- Device baseline (MDK overhead) -----------------------------------------

function renderDeviceBaseline (profile) {
  const lat = profile.latencies
  const db = profile.deviceBaseline
  const readOverhead = fmt(lat.telemetrySingle.p99Ms - db.p99Ms)
  const execOverhead = lat.actionExec && lat.actionExec.p99Ms != null && db.p99Ms != null ? fmt(lat.actionExec.p99Ms - db.p99Ms) : '_'
  return `## Device baseline (MDK overhead)

| Measurement | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | Real / simulated |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Device-only telemetry / status read | Raw TCP connect to mock (**approximate**: not the full vendor-protocol round trip) | ${fmt(db.p50Ms)} | \`_\` | ${fmt(db.p99Ms)} | ${fmt(db.maxMs)} | ${db.n} | simulated |

| Derived | Formula | Value |
| --- | --- | --- |
| MDK overhead (read p99) | telemetry read p99 − device-only p99 | ${readOverhead} ms |
| MDK overhead (action exec p99) | action execution p99 (Kernel dispatch → Worker → device ack, routine rate) − device-only p99 | ${execOverhead} ms |
`
}

// --- Cycle headroom ----------------------------------------------------------

function renderCycleHeadroom (profile, verdict) {
  const c = profile.cycleHeadroomWorst
  return `## Cycle headroom (devices per Worker signal)

| Metric | Value | Unit |
| --- | --- | --- |
| Configured telemetry interval | ${profile.operatingParameters.workerCollectSnapsItvMs} | ms |
| Full collection cycle time (worst Worker, all owned devices) | ${fmt(c.avgCycleMs)} | ms (avg / max: ${fmt(c.avgCycleMs)} / ${fmt(c.maxCycleMs)}) |
| Cycle headroom ratio | ${fmt(profile.headroomRatio, 3)} | cycle_time / interval |
| Devices owned by this Worker | ${c.deviceCount} | count |
| Unreachable devices during cycle | ${c.rejected + c.timedOut} | count |
| Timeout budget consumed by unreachable devices | \`_\` | ms |

| Headroom | Meaning |
| --- | --- |
| \`< 0.7\` | Comfortable |
| \`0.7–1.0\` | Amber — little spare capacity |
| \`>= 1.0\` | Overrun — reduce devices per Worker or raise concurrency / interval |

This profile: **${verdict.telemetryFreshness}**.
`
}

// --- Throughput under load ---------------------------------------------------

function renderThroughput (profile) {
  const t = profile.throughput
  const a = profile.actionCapacity || { capacityPerSec: null, ceilingPerSec: null, rejected: 0, timedOut: 0, errorCodes: {} }
  const rr = profile.runReproducibility
  const workerConcurrency = profile.operatingParameters.workerConcurrency
  return `## Throughput under load

Reads below are driven at ${rr.readLoadConcurrency} concurrent readers for ${rr.readLoadDurationMs} ms — deliberately >= the Worker's own operating concurrency (${workerConcurrency}), to find the queueing/rejection ceiling rather than measure steady-state single-request latency. Per-call latency for this saturation phase is recorded separately from the "Telemetry read (single device)" row in the Latency metrics section below (see \`latencies.readLoadSaturation\` in the JSON output) precisely so induced queue wait doesn't read as ordinary read-path latency.

| Metric | Value | Unit |
| --- | --- | --- |
| Sustained telemetry reads / s | ${fmt(t.readsPerSec)} | 1/s |
| Sustained actions / s | ${fmt(a.capacityPerSec, 0)} (highest sustainable submit rate; Kernel ceiling ${fmt(a.ceilingPerSec, 0)}/s — see Site write path) | 1/s |
| Queue depth (peak / steady) | ${t.peakQueueDepth} / \`_\` | count |
| Rejected requests | ${t.rejected + a.rejected} | count |
| Timed-out requests | ${t.timedOut + a.timedOut} | count |
| Failure codes (reads) | ${formatErrorCodes(t.errorCodes)} | count per code |
| Failure codes (actions) | ${formatErrorCodes(a.errorCodes)} | count per code |
`
}

// --- Site write path ---------------------------------------------------------

function outcomeText (outcomes) {
  const entries = Object.entries(outcomes || {})
  return entries.length ? entries.map(([k, n]) => `${n} ${k}`).join(', ') : '_'
}

function renderWritePath (profile, verdict) {
  const wp = writePathStats(profile)
  const rr = profile.runReproducibility
  const t = profile.thresholds
  const lat = profile.latencies
  if (!wp.routine && !wp.fleet.length && !wp.capacity) return ''
  const fleetRows = wp.fleet.map((r) => `| ${r.mode === 'batch' ? `sendCommandBatch, ${r.calls} call(s) of ≤ ${rr.batchMaxDeviceIds}` : `${r.devices} × sendCommand at once`} | ${r.rep} | ${fmt(r.acceptAllMs, 0)} | ${r.allExecutedMs == null ? '**not all executed**' : fmt(r.allExecutedMs, 0)} | ${fmt(r.execMs.p50Ms)} / ${fmt(r.execMs.p99Ms)} | ${outcomeText(r.outcomes)}${r.unsettled ? `, ${r.unsettled} unsettled` : ''}${Object.keys(r.errorCodes).length ? ` (${formatErrorCodes(r.errorCodes)})` : ''} |`).join('\n')
  const rampRows = wp.capacity
    ? wp.capacity.steps.map((st) => `| ${st.ratePerSec} | ${fmt(st.offeredPerSec, 0)} | ${st.completed} | ${fmt(st.actionsPerSec, 0)} | ${st.peakInFlight} | ${fmt(st.latency.p50Ms)} / ${fmt(st.latency.p99Ms)} | ${st.rejected + st.timedOut} | ${st.sustainable ? 'yes' : '**no**'} |`).join('\n')
    : ''
  return `## Site write path

What a site's commands actually do, rather than a flood: routine commands through the Gateway followed to execution, one
command to every device at once (a fleet-wide change), and the Kernel's accept capacity as a number. Completion is the first
poll that sees a terminal state (\`SUCCESS\` / \`FAILED\` / \`TIMEOUT\`); a command's \`updatedAt\` is not used for it, since the
Kernel's ~5 s verification write restamps it.

### Routine commands (through the Gateway)

${rr.routineActionRatePerSec} \`${rr.actionType}\`/s for ${rr.routineActionDurationMs} ms (the production Gateway's per-client limit is 5/s), polled together with \`getCommandStatusBatch\` every ${rr.routineActionPollMs} ms until each settles.

| Measurement | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- |
| Accept (submit → \`QUEUED\`) | ${fmt(lat.routineActionAccept && lat.routineActionAccept.p50Ms)} | ${fmt(lat.routineActionAccept && lat.routineActionAccept.p95Ms)} | ${fmt(lat.routineActionAccept && lat.routineActionAccept.p99Ms)} | ${fmt(lat.routineActionAccept && lat.routineActionAccept.maxMs)} | ${lat.routineActionAccept ? lat.routineActionAccept.n : '_'} | ${lat.routineActionAccept ? lat.routineActionAccept.errors : '_'} |
| Execution (Kernel accept → device ack) | ${fmt(lat.actionExec && lat.actionExec.p50Ms)} | ${fmt(lat.actionExec && lat.actionExec.p95Ms)} | ${fmt(lat.actionExec && lat.actionExec.p99Ms)} | ${fmt(lat.actionExec && lat.actionExec.maxMs)} | ${lat.actionExec ? lat.actionExec.n : '_'} | ${lat.actionExec ? lat.actionExec.errors : '_'} |
| End to end (submit → executed, seen by client) | ${fmt(lat.actionE2e && lat.actionE2e.p50Ms)} | ${fmt(lat.actionE2e && lat.actionE2e.p95Ms)} | ${fmt(lat.actionE2e && lat.actionE2e.p99Ms)} | ${fmt(lat.actionE2e && lat.actionE2e.maxMs)} | ${lat.actionE2e ? lat.actionE2e.n : '_'} | ${lat.actionE2e ? lat.actionE2e.errors : '_'} |

Outcomes: ${wp.routine ? outcomeText(wp.routine.outcomes) : '_'}. Status polling (the harness's own load on the Kernel while measuring): ${wp.routine && wp.routine.statusCalls != null ? `${wp.routine.statusCalls} calls, ${fmt(wp.routine.statusCallsPerSec, 1)}/s, at most ${wp.routine.peakAwaiting} commands in flight` : '_'}. This profile: **${verdict.actionE2eP99}**.

### Fleet-wide change (every device once)

| Method | Rep | All accepted ms | All executed ms | Execution p50 / p99 ms | Outcome |
| --- | --- | --- | --- | --- | --- |
${fleetRows}

Slowest run: ${wp.fleetWorstMs == null ? '_' : (wp.fleetWorstMs === Infinity ? 'not every device executed' : `${fmt(wp.fleetWorstMs, 0)} ms`)} (green ≤ ${t.fleetActionGreenMs} ms). This profile: **${verdict.fleetAction}**.

### Kernel accept capacity (direct submit ramp)

A step is sustainable when its accept p99 is ≤ ${t.capacityP99Ms} ms, nothing is rejected or timed out, at least ${pct(t.capacityOfferedMinRatio)} of the step's commands were sent, and accepts/s keep up with at least ${pct(t.capacityAcceptedMinRatio)} of the offered rate (both over the send window). The ramp stops after the first step that is not.

| Offered /s | Offered actual /s | Commands | Accepted /s | Peak in flight | Accept p50 / p99 ms | Rejected + timed out | Sustainable |
| --- | --- | --- | --- | --- | --- | --- | --- |
${rampRows}

Capacity: **${wp.capacity ? wp.capacity.capacityPerSec : '_'}/s** sustainable (Kernel ceiling ${wp.capacity ? fmt(wp.capacity.ceilingPerSec, 0) : '_'}/s), against a target of ${t.actionCapacityTargetPerSec}/s. This profile: **${verdict.actionCapacity}**.
`
}

// --- Latency metrics ----------------------------------------------------------

function latRow (label, boundary, l) {
  if (!l) return `| ${label} | ${boundary} | \`_\` | \`_\` | \`_\` | \`_\` | \`_\` | \`_\` |`
  return `| ${label} | ${boundary} | ${fmt(l.p50Ms)} | ${fmt(l.p95Ms)} | ${fmt(l.p99Ms)} | ${fmt(l.maxMs)} | ${l.n} | ${l.errors} |`
}

function renderLatency (profile) {
  const lat = profile.latencies
  const rr = profile.runReproducibility
  return `## Latency metrics template

All latencies in **milliseconds**, same percentile set across profiles.

### Read path (telemetry and state)

| Operation | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
${latRow('Telemetry read (single device)', 'Gateway → Kernel → Worker → Gateway', lat.gatewayTelemetrySingle)}
${latRow('Telemetry read (single device)', 'Client → Kernel → Worker (bypasses Gateway)', lat.telemetrySingle)}
${latRow('Telemetry / overview read (aggregate)', 'Gateway (+ fleet-summary plugin) → Kernel → Workers', lat.gatewayRequest)}
${latRow('Device list / registry read', 'Client → Kernel (bypasses Gateway)', lat.status)}

### Write / action path

| Operation | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
${latRow('Send / submit action', 'Client → Gateway → Kernel accept', lat.gatewayActionSubmit)}
${latRow('Send / submit action (direct, at sustainable capacity)', 'Client → Kernel accept', lat.actionSubmit)}
${latRow('Action execution (Kernel dispatch → Worker → device ack)', 'Kernel ActionCaller → Worker → device', lat.actionExec)}
${latRow('End-to-end write action (submit → executed / terminal state)', 'Client → … → device → client-visible result', lat.actionE2e)}

Both submit rows stop when the Kernel accepts the command (\`status: 'QUEUED'\`). Execution and end-to-end come from the
routine-rate commands in Site write path: execution is the Kernel's own accept → terminal time, end to end is submit →
terminal state seen by the client.

| Action type | reqVotes | e2e p50 ms | e2e p99 ms | exec-only p50 ms | exec-only p99 ms | n |
| --- | --- | --- | --- | --- | --- | --- |
| ${rr.actionType} | \`_\` (allowlisted per-worker in each package's own boot.js — not read back here) | ${fmt(lat.actionE2e && lat.actionE2e.p50Ms)} | ${fmt(lat.actionE2e && lat.actionE2e.p99Ms)} | ${fmt(lat.actionExec && lat.actionExec.p50Ms)} | ${fmt(lat.actionExec && lat.actionExec.p99Ms)} | ${lat.actionE2e ? lat.actionE2e.n : '_'} |

### Alerts path

Induced condition: every device's temperature-warning threshold is forced below any real reading, so each device's own alert trips on the first snap the Worker collects. Both rows below are n samples of one-per-device "time since this checklist started watching until the alert first appeared" — bounded below by the poll interval, and by the Worker's own snap interval above (\`${profile.operatingParameters.workerCollectSnapsItvMs}\` ms): n = 0
| Operation | Boundary | p50 ms | p95 ms | p99 ms | max ms | n | errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
${latRow('Alert visible via Kernel (pull / list / query)', 'Consumer → Kernel → alert source', lat.alertVisibleViaKernel)}
${latRow('Alert visible via Gateway (HTTP / WebSocket / plugin)', 'Consumer → Gateway → Kernel / store', lat.alertVisibleViaGateway)}

${Object.keys(profile.alerts.byName).length ? `Active alert names this run: ${Object.entries(profile.alerts.byName).map(([name, n]) => `${name} (${n})`).join(', ')}.` : ''}
`
}

// --- Pass / fail thresholds ---------------------------------------------------

function renderThresholds (profile, verdict) {
  const t = profile.thresholds
  const lat = profile.latencies
  const wp = writePathStats(profile)
  const cpu = Math.max(...Object.values(profile.resourceSummary).map((s) => s.avgCpuPct || 0))
  const rejectsPlusTimeouts = profile.throughput.rejected + profile.throughput.timedOut + wp.actionFailed
  const attempted = profile.throughput.completed + profile.throughput.rejected + profile.throughput.timedOut + wp.actionAttempted
  const rejectsPct = attempted > 0 ? rejectsPlusTimeouts / attempted : 0
  return `## Pass / fail thresholds

| Criterion | Green | Amber | Red | Profile result |
| --- | --- | --- | --- | --- |
| Telemetry freshness (cycle ≤ interval) | headroom < ${t.headroomGreenBelow} | ${t.headroomGreenBelow}–${t.headroomAmberBelow} | ≥ ${t.headroomAmberBelow} | ${fmt(profile.headroomRatio, 3)} (**${verdict.telemetryFreshness}**) |
| Action e2e p99 (routine, submit → executed) | ≤ ${t.actionE2eP99GreenMs} ms | ≤ ${t.actionE2eP99AmberMs} ms | above amber, or any command not executed | ${fmt(lat.actionE2e && lat.actionE2e.p99Ms)} ms (**${verdict.actionE2eP99}**) |
| Fleet-wide action (every device executed, slowest run) | ≤ ${t.fleetActionGreenMs} ms | ≤ ${t.fleetActionAmberMs} ms | above amber, or any device not executed | ${wp.fleetWorstMs == null ? '_' : (wp.fleetWorstMs === Infinity ? 'not all executed' : `${fmt(wp.fleetWorstMs, 0)} ms`)} (**${verdict.fleetAction}**) |
| Action accept capacity (sustainable submit rate) | ≥ ${t.actionCapacityTargetPerSec}/s | ≥ ${t.actionCapacityTargetPerSec / 2}/s | below amber | ${wp.capacity ? wp.capacity.capacityPerSec : '_'}/s (**${verdict.actionCapacity}**) |
| Steady-state CPU (busiest process) | ≤ ${t.steadyCpuPctOfOneCore}% | n/a — binary criterion, no amber band | above green | ${fmt(cpu)}% (**${verdict.steadyCpu}**) |
| Rejected + timed-out under sustained load | 0 | < ${(t.rejectPlusTimeoutAmberPctOfAttempted * 100).toFixed(1)}% of attempted | otherwise | ${rejectsPlusTimeouts} / ${attempted} attempted, ${(rejectsPct * 100).toFixed(2)}% (**${verdict.rejectsPlusTimeouts}**) |
| RSS slope over 24 h soak | ≤ ${t.rssSlopeLeakMiBPerHour ?? t.rssSlopeFlatMiBPerHour} MiB/h on a ≥ 24 h soak; ≤ ${t.rssSlopeFlatMiBPerHour} MiB/h on a shorter, indicative run | red demoted to amber when soak < 24h (indicative) | above the bar on a ≥ 24 h soak (leak) | ${fmt(profile.rssSlopeMiBPerHour, 3)} MiB/h (**${verdict.rssSlope}**) |

**Overall: ${verdict.overall.toUpperCase()}**
`
}

// --- Failure behaviour ---------------------------------------------------------

// Per-process breakdown for the two "per process" rows below — pulls
// straight from ResourceSampler.summary() (see lib/metrics.js), already
// computed as a real 2-point (RSS: every tick; FD: start/stop only) slope
// across this run's own sampling window. Same short-soak caveat as every
// other slope in this harness: real numbers, but "indicative" until backed
// by a real >= 24h soak.
function perProcessSlopes (resourceSummary, key, unit) {
  return Object.entries(resourceSummary)
    .map(([label, s]) => `${label}: ${s[key] == null ? '_' : `${fmt(s[key], 4)} ${unit}`}`)
    .join(', ')
}

// Worker/Kernel restart and the device-outage drill are real kill+restart/
// outage induction (see runFailureDrills in processes/run-process.js), run
// once after the steady-state checklist finishes — never during, so a
// killed process can't contaminate the capacity numbers above. Skipped
// entirely (not measured) only when RUN_REPRODUCIBILITY.runFailureDrills
// is off (the smoke test does this to stay fast).
function renderFailureBehaviour (profile) {
  const fb = profile.failureBehaviour
  if (!fb) {
    return `## Failure behaviour

Skipped for this run (RUN_REPRODUCIBILITY.runFailureDrills was off) — not the same as "not implemented"; see README for a run with drills on.

| Scenario | Metric | Value | Notes |
| --- | --- | --- | --- |
| Worker restart | Time to healthy / owning devices again | \`_\` ms | |
| Worker restart | Time to device reads served again | \`_\` ms | |
| Kernel restart | Time to READY | \`_\` ms | |
| Kernel restart | Time to device reads served again | \`_\` ms | |
| Unreachable device | Time until a read fails | \`_\` ms | |
| Unreachable device | Time until every channel fails | \`_\` ms | |
| Unreachable device | Effect on cycle time | \`_\` | timeout × count |
| Unreachable device | Timeout budget per device | \`_\` ms | from operating parameters |
| 24 h soak | RSS slope (MiB / h) per process | \`_\` | leak detection |
| 24 h soak | FD / socket slope | \`_\` | |
`
  }

  const ud = fb.unreachableDevice
  const m = ud.measured
  const ms = (v) => v == null ? '`_`' : `${fmt(v, 0)} ms`
  return `## Failure behaviour

Worker restart and Kernel restart are real kill+respawn drills against the same on-disk store/root (both processes' identity persists across a restart). Every restart time counts from the kill, and READY is reported separately from the first device read that succeeds again. The unreachable-device drill kills the mocks process: every device behind a worker shares one mock server, so this can only make the **whole fleet** unreachable at once. A killed mocks process refuses the connection immediately (ECONNREFUSED), so failed reads are fast. The drill then reads one device until a read fails (a failed live \`snap\` read counts) and until every channel fails (the other channels serve cached values until the miner's 5s device-data cache expires).

| Scenario | Metric | Value | Notes |
| --- | --- | --- | --- |
| Worker restart | Time to healthy / owning devices again | ${fmt(fb.workerRestart.ms, 0)} ms | ${fb.workerRestart.workerId}, ${fb.workerRestart.deviceCount} devices, recovered=${fb.workerRestart.recovered} |
| Worker restart | Time to device reads served again | ${ms(fb.workerRestart.servingMs)} | from the kill; restored=${fb.workerRestart.servingRestored} |
| Kernel restart | Time to READY | ${fmt(fb.kernelRestart.ms, 0)} ms | recovered=${fb.kernelRestart.recovered} |
| Kernel restart | Time to device reads served again | ${ms(fb.kernelRestart.servingMs)} | from the kill; restored=${fb.kernelRestart.servingRestored} |
| Unreachable device | Time until a read fails (measured) | ${ms(m.detectedMs)} | from the kill; first failure ${m.firstFailureCode ? `\`${m.firstFailureCode}\`` : '`_`'}, failed read took ${fmt(m.failedReadMs, 1)} ms (fast refusal); baseline read ${fmt(m.baselineMs, 1)} ms${m.baselineFailed ? ' (failed)' : ''} |
| Unreachable device | Time until every channel fails (measured) | ${ms(m.allChannelsFailedMs)} | from the kill; cached channels return the last values until then |
| Unreachable device | Time to reads served again after the mocks return | ${ms(m.recoveredMs)} | recovered=${m.recovered} |
| Unreachable device | Effect on cycle time (analytical, hung-device worst case) | ${fmt(ud.analyticalEffectMs, 0)} ms | timeout (${ud.timeoutBudgetMs} ms) × ⌈${ud.unreachableCount} devices / ${ud.concurrency} concurrency⌉ |
| Unreachable device | Timeout budget per device | ${fmt(ud.timeoutBudgetMs, 0)} ms | \`thing.miner.timeout\` (\`MINER_DEVICE_TIMEOUT_MS\` in lib/constants.js) — the real per-device RPC timeout; not \`collectSnapTimeoutMs\`, which only bounds periodic snap collection |
| 24 h soak | RSS slope (MiB / h) per process | ${perProcessSlopes(profile.resourceSummary, 'rssSlopeMiBPerHour', 'MiB/h')} | leak detection — **indicative**, soak below 24h |
| 24 h soak | FD / socket slope (per hour) per process | ${perProcessSlopes(profile.resourceSummary, 'fdSlopePerHour', '/h')} | sampled via \`lsof -p <pid>\` at start/stop only (more expensive than \`ps\`) — **indicative**, soak below 24h |
`
}

function formatErrorCodes (codes) {
  const entries = Object.entries(codes || {})
  return entries.length ? entries.sort((x, y) => y[1] - x[1]).map(([code, n]) => `\`${code}\` ${n}`).join(', ') : 'none'
}

function renderMarkdown (profile, verdict) {
  const profileWithVerdict = { ...profile, verdict }
  return `# Capacity profile: ${profile.profileId}

Sweep: ${profile.sweep || '_'} · Mode: ${profile.mode} · Generated: ${profile.timestamps.endUtc}

${renderHardware(profile.hardware)}
${renderWorkersTable(profile.workersBreakdown)}
${renderRunReproducibility(profile)}
${renderResourceMetrics(profileWithVerdict)}
${renderDeviceBaseline(profile)}
${renderCycleHeadroom(profile, verdict)}
${renderThroughput(profile)}
${renderWritePath(profile, verdict)}
${renderLatency(profile)}
${renderThresholds(profile, verdict)}
${renderFailureBehaviour(profile)}`
}

function writeReport (profile, { resultsDir }) {
  fs.mkdirSync(resultsDir, { recursive: true })
  const verdict = evaluateThresholds(profile, profile.thresholds)
  const jsonPath = path.join(resultsDir, `${profile.profileId}.json`)
  const mdPath = path.join(resultsDir, `${profile.profileId}.md`)
  fs.writeFileSync(jsonPath, JSON.stringify({ ...profile, verdict }, null, 2))
  fs.writeFileSync(mdPath, renderMarkdown(profile, verdict))
  return { jsonPath, mdPath, verdict }
}

function matrixRow (profile, verdict) {
  const wp = writePathStats(profile)
  const cpu = Object.values(profile.resourceSummary).reduce((sum, s) => sum + (s.avgCpuPct || 0), 0)
  const rss = Object.values(profile.resourceSummary).reduce((sum, s) => sum + (s.avgRssMiB || 0), 0)
  return [
    profile.profileId, profile.hardware.referenceTier, 'simulated',
    1, 1, 1, profile.workerCount, profile.deviceCount, profile.alerts.rulesCount,
    fmt(cpu), fmt(rss, 0), '_', '_', '_',
    fmt(profile.headroomRatio, 3),
    fmt(profile.throughput.readsPerSec), wp.capacity ? fmt(wp.capacity.capacityPerSec, 0) : '_',
    profile.throughput.rejected + profile.throughput.timedOut + wp.actionFailed,
    fmt(profile.latencies.telemetrySingle.p99Ms), fmt(profile.latencies.actionE2e && profile.latencies.actionE2e.p99Ms), '_',
    verdict.overall
  ]
}

function buildComparisonMatrixMarkdown (entries) {
  const header = '| Profile id | Tier | Real/sim | Kernels | Gateways | Plugins | W | D | Alert rules | CPU sum % | RSS sum | Heap sum | Disk now | Disk/day | Headroom | Reads/s | Actions/s | Rejects+timeouts | Read p99 | Action e2e p99 | Alert gen p99 | Status |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  const rows = entries.map(({ profile, verdict }) => `| ${matrixRow(profile, verdict).join(' | ')} |`)
  return [header, ...rows].join('\n') + '\n'
}

function writeComparisonMatrix (entries, { resultsDir, sweepId }) {
  fs.mkdirSync(resultsDir, { recursive: true })
  const mdPath = path.join(resultsDir, `sweep-${sweepId}-matrix.md`)
  fs.writeFileSync(mdPath, `# Sweep ${sweepId} — profile comparison matrix\n\n${buildComparisonMatrixMarkdown(entries)}`)
  return mdPath
}

module.exports = { evaluateThresholds, writeReport, buildComparisonMatrixMarkdown, writeComparisonMatrix }
