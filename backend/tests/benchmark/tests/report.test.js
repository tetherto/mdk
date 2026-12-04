'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { THRESHOLDS } = require('../lib/constants')
const { evaluateThresholds, writeReport, buildComparisonMatrixMarkdown, writeComparisonMatrix } = require('../lib/report')
const { makeProfile, failureBehaviour, processSummary, latency, fleetRun } = require('./fixtures/profile')

function tmpDir (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-bench-report-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('evaluateThresholds: a healthy profile is green on every criterion', (t) => {
  const verdict = evaluateThresholds(makeProfile(), THRESHOLDS)
  t.alike(verdict, {
    telemetryFreshness: 'green',
    actionE2eP99: 'green',
    fleetAction: 'green',
    actionCapacity: 'green',
    steadyCpu: 'green',
    rejectsPlusTimeouts: 'green',
    rssSlope: 'green',
    rssSlopeIndicative: true,
    overall: 'green'
  })
})

test('evaluateThresholds: headroom tiers green / amber / red / unmeasured', (t) => {
  t.is(evaluateThresholds(makeProfile({ headroomRatio: 0.69 }), THRESHOLDS).telemetryFreshness, 'green')
  t.is(evaluateThresholds(makeProfile({ headroomRatio: 0.8 }), THRESHOLDS).telemetryFreshness, 'amber')
  t.is(evaluateThresholds(makeProfile({ headroomRatio: 0.8 }), THRESHOLDS).overall, 'amber')
  t.is(evaluateThresholds(makeProfile({ headroomRatio: 1.0 }), THRESHOLDS).telemetryFreshness, 'red')
  t.is(evaluateThresholds(makeProfile({ headroomRatio: 1.0 }), THRESHOLDS).overall, 'red')
  const unmeasured = evaluateThresholds(makeProfile({ headroomRatio: null }), THRESHOLDS)
  t.is(unmeasured.telemetryFreshness, '_')
  t.is(unmeasured.overall, '_', 'an unmeasured criterion with nothing worse reads `_`')
})

test('evaluateThresholds: action e2e p99 tiers, and any command not executed is red', (t) => {
  const at = (p99Ms, errors = 0) => {
    const profile = makeProfile()
    profile.latencies.actionE2e = { ...latency('actionE2e', p99Ms), errors }
    return evaluateThresholds(profile, THRESHOLDS).actionE2eP99
  }
  t.is(at(THRESHOLDS.actionE2eP99GreenMs), 'green')
  t.is(at(THRESHOLDS.actionE2eP99GreenMs + 1), 'amber')
  t.is(at(THRESHOLDS.actionE2eP99AmberMs + 1), 'red')
  t.is(at(10, 1), 'red', 'a routine command that did not execute')

  const unmeasured = makeProfile({ routineActions: null })
  unmeasured.latencies.actionE2e = latency('actionE2e', null)
  unmeasured.latencies.actionE2e.n = 0
  t.is(evaluateThresholds(unmeasured, THRESHOLDS).actionE2eP99, '_')
  delete unmeasured.latencies.actionE2e
  t.is(evaluateThresholds(unmeasured, THRESHOLDS).actionE2eP99, '_', 'an older profile without the row')

  const refusedAtSubmit = makeProfile({ routineActions: { ratePerSec: 5, durationMs: 30000, attempted: 150, outcomes: { SUCCESS: 149 }, errorCodes: { ERR_RBAC_DENIED: 1 } } })
  t.is(refusedAtSubmit.latencies.actionE2e.errors, 0, 'a refused submit never reaches the e2e recorder')
  t.is(evaluateThresholds(refusedAtSubmit, THRESHOLDS).actionE2eP99, 'red', 'it is still a command that did not execute')

  const noneExecuted = makeProfile({ routineActions: { ratePerSec: 5, durationMs: 30000, attempted: 150, outcomes: { FAILED: 150 }, errorCodes: {} } })
  noneExecuted.latencies.actionE2e = { ...latency('actionE2e', null), n: 0, errors: 150 }
  t.is(evaluateThresholds(noneExecuted, THRESHOLDS).actionE2eP99, 'red', 'no e2e sample because every command failed is red, not `_`')
})

test('evaluateThresholds: fleet-wide action is judged on its slowest run', (t) => {
  const withRuns = (...runs) => evaluateThresholds(makeProfile({ fleetActions: runs }), THRESHOLDS).fleetAction
  t.is(withRuns(fleetRun(1, 'individual', 1000), fleetRun(1, 'batch', THRESHOLDS.fleetActionGreenMs)), 'green')
  t.is(withRuns(fleetRun(1, 'individual', 1000), fleetRun(1, 'batch', THRESHOLDS.fleetActionGreenMs + 1)), 'amber')
  t.is(withRuns(fleetRun(1, 'batch', THRESHOLDS.fleetActionAmberMs + 1)), 'red')
  t.is(withRuns(fleetRun(1, 'individual', 1000), fleetRun(1, 'batch', null, { succeeded: 4, failed: 1 })), 'red', 'a device that did not execute')
  t.is(withRuns(), '_')
  t.is(evaluateThresholds(makeProfile({ fleetActions: undefined }), THRESHOLDS).fleetAction, '_')
})

test('evaluateThresholds: action accept capacity against the target', (t) => {
  const withCapacity = (capacityPerSec) => {
    const profile = makeProfile()
    profile.actionCapacity = { ...profile.actionCapacity, capacityPerSec }
    return evaluateThresholds(profile, THRESHOLDS).actionCapacity
  }
  t.is(withCapacity(THRESHOLDS.actionCapacityTargetPerSec), 'green')
  t.is(withCapacity(THRESHOLDS.actionCapacityTargetPerSec / 2), 'amber')
  t.is(withCapacity(THRESHOLDS.actionCapacityTargetPerSec / 2 - 1), 'red')
  t.is(withCapacity(0), 'red', 'not even the first step was sustainable')
  t.is(evaluateThresholds(makeProfile({ actionCapacity: null }), THRESHOLDS).actionCapacity, '_')
})

test('evaluateThresholds: steady CPU is binary', (t) => {
  const busy = makeProfile()
  busy.resourceSummary.kernel = processSummary('kernel', { avgCpuPct: THRESHOLDS.steadyCpuPctOfOneCore + 1 })
  busy.resourceSummary.gateway = processSummary('gateway', { avgCpuPct: null })
  t.is(evaluateThresholds(busy, THRESHOLDS).steadyCpu, 'red', 'judged on the busiest process')
})

test('evaluateThresholds: rejects + timeouts scale amber/red with volume attempted', (t) => {
  const few = makeProfile({ throughput: { completed: 10000, rejected: 1, timedOut: 1, peakQueueDepth: 1, readsPerSec: 1 } })
  t.is(evaluateThresholds(few, THRESHOLDS).rejectsPlusTimeouts, 'amber')

  const many = makeProfile({
    throughput: { completed: 10, rejected: 0, timedOut: 0, peakQueueDepth: 1, readsPerSec: 1 },
    routineActions: { ratePerSec: 5, durationMs: 1000, attempted: 10, outcomes: { SUCCESS: 5, FAILED: 5 }, errorCodes: {} }
  })
  t.is(evaluateThresholds(many, THRESHOLDS).rejectsPlusTimeouts, 'red', 'routine commands that did not execute count')

  const fleetFailed = makeProfile({ fleetActions: [fleetRun(1, 'batch', null, { succeeded: 0, failed: 5 })], throughput: { completed: 10, rejected: 0, timedOut: 0, peakQueueDepth: 1, readsPerSec: 1 } })
  t.is(evaluateThresholds(fleetFailed, THRESHOLDS).rejectsPlusTimeouts, 'red', 'fleet-wide commands that did not execute count')

  const overloadedRamp = makeProfile()
  overloadedRamp.actionCapacity = { ...overloadedRamp.actionCapacity, rejected: 50, timedOut: 50 }
  t.is(evaluateThresholds(overloadedRamp, THRESHOLDS).rejectsPlusTimeouts, 'green', 'the deliberately overloaded ramp step is not counted')

  const noActions = makeProfile({ routineActions: null, fleetActions: null, actionCapacity: null, throughput: { completed: 0, rejected: 0, timedOut: 0, peakQueueDepth: 0, readsPerSec: 0 } })
  t.is(evaluateThresholds(noActions, THRESHOLDS).rejectsPlusTimeouts, 'green')

  const allFailed = makeProfile({ routineActions: null, fleetActions: null, throughput: { completed: 0, rejected: 3, timedOut: 0, peakQueueDepth: 0, readsPerSec: 0 } })
  t.is(evaluateThresholds(allFailed, THRESHOLDS).rejectsPlusTimeouts, 'red')
})

test('evaluateThresholds: RSS slope red is demoted to amber below the 24h soak', (t) => {
  const steep = THRESHOLDS.rssSlopeFlatMiBPerHour * 2
  const short = makeProfile({ rssSlopeMiBPerHour: -steep })
  const shortVerdict = evaluateThresholds(short, THRESHOLDS)
  t.is(shortVerdict.rssSlope, 'amber')
  t.is(shortVerdict.rssSlopeIndicative, true)

  const long = makeProfile({ rssSlopeMiBPerHour: steep })
  long.runReproducibility.soakMs = long.runReproducibility.soakMinimumMsForGrowthClaims
  const longVerdict = evaluateThresholds(long, THRESHOLDS)
  t.is(longVerdict.rssSlope, 'red')
  t.is(longVerdict.rssSlopeIndicative, false)

  t.is(evaluateThresholds(makeProfile({ rssSlopeMiBPerHour: null }), THRESHOLDS).rssSlope, '_')
})

test('evaluateThresholds: a full soak is held to the leak bar, not the short-run one', (t) => {
  // 1 GiB/h is far below the short-run bar but is a real leak over 24 h.
  const leaking = makeProfile({ rssSlopeMiBPerHour: 1024 })
  leaking.runReproducibility.soakMs = leaking.runReproducibility.soakMinimumMsForGrowthClaims
  t.ok(THRESHOLDS.rssSlopeFlatMiBPerHour > 1024, 'the short-run bar would have passed it')
  t.is(evaluateThresholds(leaking, THRESHOLDS).rssSlope, 'red', 'a 24 h soak flags it')

  const flat = makeProfile({ rssSlopeMiBPerHour: THRESHOLDS.rssSlopeLeakMiBPerHour / 2 })
  flat.runReproducibility.soakMs = flat.runReproducibility.soakMinimumMsForGrowthClaims
  t.is(evaluateThresholds(flat, THRESHOLDS).rssSlope, 'green', 'growth under the leak bar stays green')

  const shortRun = makeProfile({ rssSlopeMiBPerHour: 1024 })
  t.is(evaluateThresholds(shortRun, THRESHOLDS).rssSlope, 'green', 'a short run still uses the load-calibrated bar')

  const shrinking = makeProfile({ rssSlopeMiBPerHour: -1024 })
  shrinking.runReproducibility.soakMs = shrinking.runReproducibility.soakMinimumMsForGrowthClaims
  t.is(evaluateThresholds(shrinking, THRESHOLDS).rssSlope, 'green', 'a heap that shrinks over a full soak is not a leak')
})

test('writeReport: writes JSON + template-shaped Markdown (drills skipped)', (t) => {
  const dir = tmpDir(t)
  const store = path.join(dir, 'store')
  fs.mkdirSync(path.join(store, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(store, 'nested', 'data'), Buffer.alloc(2048))

  const profile = makeProfile({ storePath: store })
  profile.alerts.byName = { chips_temp_critical: 5 }
  const { jsonPath, mdPath, verdict } = writeReport(profile, { resultsDir: path.join(dir, 'results') })

  t.is(verdict.overall, 'green')
  const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  t.is(json.profileId, profile.profileId)
  t.alike(json.verdict, verdict)

  const md = fs.readFileSync(mdPath, 'utf8')
  for (const heading of [
    '# Capacity profile: cap-5devices-1workers',
    '## Reference hardware',
    '## Capacity profile',
    '### Run reproducibility',
    '## Resource metrics template',
    '### Site aggregate',
    '### Storage breakdown',
    '### Zero-device baseline and per-device marginal cost',
    '## Device baseline (MDK overhead)',
    '## Cycle headroom (devices per Worker signal)',
    '## Throughput under load',
    '## Site write path',
    '### Routine commands (through the Gateway)',
    '### Fleet-wide change (every device once)',
    '### Kernel accept capacity (direct submit ramp)',
    '## Latency metrics template',
    '## Pass / fail thresholds',
    '## Failure behaviour'
  ]) t.ok(md.includes(heading), heading)

  t.ok(md.includes('Skipped for this run'), 'drills reported as skipped')
  t.ok(md.includes('#### mdk-worker-avalon (a1346)'), 'worker process table labelled by type (model)')
  t.ok(md.includes('**indicative**'), 'short soak labelled indicative')
  t.ok(md.includes('Active alert names this run: chips_temp_critical (5).'))
  t.ok(md.includes('**Overall: GREEN**'))
  t.ok(md.includes('| Action e2e p99 (routine, submit → executed) |'), 'e2e criterion row')
  t.ok(md.includes('| Fleet-wide action (every device executed, slowest run) |'), 'fleet criterion row')
  t.ok(md.includes('Capacity: **100/s** sustainable'), 'capacity summarised')
  t.ok(md.includes('| 200 | 200 | 2000 | 180 | 400 | 1250.0 / 2500.0 | 0 | **no** |'), 'unsustainable ramp step flagged')
  t.ok(md.includes('| 5 × sendCommand at once | 1 | 1250 | 2500 |'), 'individual fleet run')
  t.ok(md.includes('| sendCommandBatch, 1 call(s) of ≤ 1000 | 1 | 2000 | 4000 |'), 'batch fleet run')
})

test('writeReport: a fleet run that did not reach every device, and a profile without the write path', (t) => {
  const dir = tmpDir(t)
  const profile = makeProfile({
    fleetActions: [fleetRun(1, 'batch', null, { succeeded: 4, failed: 1, unsettled: 1, outcomes: { SUCCESS: 4 }, errorCodes: { ERR_COMMAND_UNCONFIRMED: 1 } })]
  })
  const { mdPath, verdict } = writeReport(profile, { resultsDir: dir })
  t.is(verdict.fleetAction, 'red')
  const md = fs.readFileSync(mdPath, 'utf8')
  t.ok(md.includes('**not all executed**'))
  t.ok(md.includes('1 unsettled'))
  t.ok(md.includes('`ERR_COMMAND_UNCONFIRMED` 1'))
  t.ok(md.includes('Slowest run: not every device executed'))

  const bare = makeProfile({ routineActions: null, fleetActions: null, actionCapacity: null, profileId: 'bare' })
  delete bare.latencies.actionExec
  delete bare.latencies.actionE2e
  delete bare.latencies.routineActionAccept
  const out = writeReport(bare, { resultsDir: dir })
  const bareMd = fs.readFileSync(out.mdPath, 'utf8')
  t.absent(bareMd.includes('## Site write path'), 'section omitted when nothing was measured')
  t.is(out.verdict.actionE2eP99, '_')
  t.ok(bareMd.includes('| MDK overhead (action exec p99) |'))
})

test('writeReport: failure drills, unlabelled processes and unmatched config entries', (t) => {
  const dir = tmpDir(t)
  const profile = makeProfile({
    sweep: null,
    failureBehaviour: failureBehaviour(),
    deviceCount: 0,
    // Not in config.workers: its Max Device count column falls back to `_`.
    workersBreakdown: [{ workerId: 'bench-worker-0', type: 'mdk-worker-unknown', model: 'x1', deviceCount: 0 }]
  })
  profile.resourceSummary['worker-7'] = processSummary('worker-7', { rssSlopeMiBPerHour: null })
  profile.runReproducibility.soakMs = profile.runReproducibility.soakMinimumMsForGrowthClaims
  profile.timestamps.endUtc = profile.timestamps.startUtc

  const { mdPath } = writeReport(profile, { resultsDir: dir })
  const md = fs.readFileSync(mdPath, 'utf8')

  t.ok(md.includes('Sweep: _'), 'missing sweep renders as `_`')
  t.ok(md.includes('| mdk-worker-unknown (x1) | 0 | _ | simulated |'))
  t.ok(md.includes('#### worker-7'), 'a worker key with no breakdown entry keeps its raw label')
  t.ok(md.includes('worker-7: _'), 'a null slope renders as `_`')
  t.ok(md.includes('| Worker restart | Time to healthy / owning devices again | 3000 ms |'))
  t.ok(md.includes('| Kernel restart | Time to READY | 4000 ms |'))
  t.ok(md.includes('| Worker restart | Time to device reads served again | 3500 ms | from the kill; restored=true |'))
  t.ok(md.includes('| Kernel restart | Time to device reads served again | 6000 ms | from the kill; restored=true |'))
  t.ok(md.includes('| Unreachable device | Time until a read fails (measured) | 250 ms | from the kill; first failure `ERR_BENCH_SNAP_FAILED`, failed read took 2.0 ms'))
  t.ok(md.includes('| Unreachable device | Time until every channel fails (measured) | 5200 ms |'))
  t.ok(md.includes('| Unreachable device | Time to reads served again after the mocks return | 300 ms | recovered=true |'))
  t.absent(md.includes('Skipped for this run'))

  const neverFailed = makeProfile({ failureBehaviour: failureBehaviour() })
  Object.assign(neverFailed.failureBehaviour.unreachableDevice.measured, { detectedMs: null, failedReadMs: null, firstFailureCode: null, allChannelsFailedMs: null })
  neverFailed.failureBehaviour.kernelRestart = { recovered: true, ms: 4000, servingRestored: false, servingMs: null }
  const second = fs.readFileSync(writeReport(neverFailed, { resultsDir: dir }).mdPath, 'utf8')
  t.ok(second.includes('| Unreachable device | Time until a read fails (measured) | `_` | from the kill; first failure `_`'), 'a drill that never saw a failure renders `_`')
  t.ok(second.includes('| Kernel restart | Time to device reads served again | `_` | from the kill; restored=false |'))
})

test('buildComparisonMatrixMarkdown / writeComparisonMatrix: one row per profile', (t) => {
  const dir = tmpDir(t)
  const green = makeProfile()
  const red = makeProfile({ profileId: 'cap-50devices-1workers', headroomRatio: 2 })
  const entries = [
    { profile: green, verdict: evaluateThresholds(green, THRESHOLDS) },
    { profile: red, verdict: evaluateThresholds(red, THRESHOLDS) }
  ]

  const md = buildComparisonMatrixMarkdown(entries)
  const lines = md.trim().split('\n')
  t.is(lines.length, 4, 'header + separator + 2 rows')
  t.ok(lines[2].startsWith('| cap-5devices-1workers | unit | simulated |'))
  t.ok(lines[2].endsWith('| green |'))
  t.ok(lines[3].endsWith('| red |'))

  const mdPath = writeComparisonMatrix(entries, { resultsDir: path.join(dir, 'nested'), sweepId: 'unit' })
  t.is(path.basename(mdPath), 'sweep-unit-matrix.md')
  const written = fs.readFileSync(mdPath, 'utf8')
  t.ok(written.startsWith('# Sweep unit — profile comparison matrix'))
  t.ok(written.includes(md))
})
