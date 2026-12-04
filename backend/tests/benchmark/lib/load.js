'use strict'

// Load generators and the cycle-headroom / device-baseline measurements from
// capacity-metrics-template.md. Everything here goes through the same
// createMdkClient surface the Gateway and MCP plugins use (pullTelemetry,
// sendCommand, getStatus).
//
// Scope note: this harness measures read-path latency (single + aggregate),
// cycle headroom, sustained read throughput, the site write path (routine
// commands followed to execution, a fleet-wide change to every device, and the
// Kernel's accept capacity: runRoutineActions / runFleetAction /
// runCapacityRamp below), and, via pollAlerts, how long after boot an induced
// alert first becomes visible through the Kernel. It does NOT measure the
// approval-gated push/vote/execute workflow, nor alert generation latency in
// isolation (synchronous inside the Worker process, needs in-process
// instrumentation this harness doesn't have), nor alert fan-out/history
// delivery. Reports leave those template rows blank with a note, per the
// template's "partial fills are fine" guidance.

const net = require('net')
const { LatencyRecorder } = require('./latency')

async function mapWithConcurrency (items, limit, fn) {
  const results = new Array(items.length)
  let idx = 0
  let inFlight = 0
  let peakInFlight = 0
  async function worker () {
    while (idx < items.length) {
      const i = idx++
      inFlight++
      peakInFlight = Math.max(peakInFlight, inFlight)
      try {
        results[i] = await fn(items[i], i)
      } finally {
        inFlight--
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return { results, peakInFlight }
}

// A Worker answers an offline or failing device with a normal response that
// carries the failure in its payload (`{ error: 'ERR_DEVICE_UNAVAILABLE: …' }`,
// a `FAILED` command result, or per-channel `{ error }` metrics) rather than
// rejecting the call. Every timed call goes through one of these so a fast
// error reply counts as an error, never as a successful round trip.
//
// `snap` is checked on its own: it is the one channel that always reads the
// device live, and it reports a failed read as `{ success: false }` rather
// than `{ error }`. The other channels read through the miner's 5s
// fetchDeviceData cache (backend/core/mdk-worker/lib/kit/things/miner.js), so for up to
// 5s after a device stops answering they still return its last values.
function assertTelemetry (res) {
  if (res && res.error) throw new Error(String(res.error))
  const metrics = res && res.metrics
  if (!metrics || typeof metrics !== 'object') throw new Error('ERR_BENCH_TELEMETRY_EMPTY')
  const channels = Object.values(metrics)
  if (channels.length && channels.every((v) => v && v.error)) throw new Error(String(channels[0].error))
  const snap = metrics.snap
  if (snap && snap.success === false) {
    const detail = (snap.stats && snap.stats.errors && snap.stats.errors[0] && snap.stats.errors[0].msg) || (snap.stats && snap.stats.status)
    throw new Error(`ERR_BENCH_SNAP_FAILED: ${detail}`)
  }
  return res
}

function assertCommand (res) {
  const result = res && res.result && res.result.status ? res.result : res
  if (result && result.error) throw new Error(String(result.error))
  if (result && result.status === 'FAILED') throw new Error('ERR_BENCH_COMMAND_FAILED')
  return res
}

// First ERR_* code in an error's message (or a short prefix of a code-less
// message), tallied per load phase so a report says why calls failed, not
// only how many did.
function errorCode (err) {
  const msg = err && err.message ? err.message : String(err)
  const m = msg.match(/ERR_[A-Z0-9_]+/)
  return m ? m[0] : msg.slice(0, 60)
}

function tally (counts, err) {
  const code = errorCode(err)
  counts[code] = (counts[code] || 0) + 1
}

function classifyError (err) {
  return /timeout/i.test(err && err.message ? err.message : String(err)) ? 'timedOut' : 'rejected'
}

// One full sweep of `deviceIds` per worker, at `concurrency` in flight,
// repeated `rounds` times. Returns per-worker cycle time samples (ms) —
// compare against the configured telemetry interval for headroom.
async function measureCycleHeadroom ({ client, workerDeviceMap, concurrency, rounds = 3, recorder }) {
  const byWorker = {}
  for (const [workerId, deviceIds] of Object.entries(workerDeviceMap)) {
    const cycleMsSamples = []
    let rejected = 0
    let timedOut = 0
    for (let r = 0; r < rounds; r++) {
      const start = process.hrtime.bigint()
      await mapWithConcurrency(deviceIds, concurrency, async (id) => {
        const t0 = process.hrtime.bigint()
        try {
          assertTelemetry(await client.pullTelemetry(id, 'metrics'))
          recorder.record(Number(process.hrtime.bigint() - t0) / 1e6)
        } catch (err) {
          recorder.recordError()
          if (classifyError(err) === 'timedOut') timedOut++
          else rejected++
        }
      })
      cycleMsSamples.push(Number(process.hrtime.bigint() - start) / 1e6)
    }
    byWorker[workerId] = {
      deviceCount: deviceIds.length,
      cycleMsSamples,
      avgCycleMs: cycleMsSamples.reduce((a, b) => a + b, 0) / cycleMsSamples.length,
      maxCycleMs: Math.max(...cycleMsSamples),
      rejected,
      timedOut
    }
  }
  return byWorker
}

// Sustained read load at fixed concurrency for durationMs. Records per-call
// latency into `recorder` and tallies throughput/backpressure.
async function runReadLoad ({ client, deviceIds, durationMs, concurrency, recorder }) {
  const end = Date.now() + durationMs
  let completed = 0
  let rejected = 0
  let timedOut = 0
  let peakInFlight = 0
  let inFlight = 0
  const errorCodes = {}

  async function worker () {
    while (Date.now() < end) {
      const id = deviceIds[Math.floor(Math.random() * deviceIds.length)]
      inFlight++
      peakInFlight = Math.max(peakInFlight, inFlight)
      const t0 = process.hrtime.bigint()
      try {
        assertTelemetry(await client.pullTelemetry(id, 'metrics'))
        recorder.record(Number(process.hrtime.bigint() - t0) / 1e6)
        completed++
      } catch (err) {
        recorder.recordError()
        tally(errorCodes, err)
        if (classifyError(err) === 'timedOut') timedOut++
        else rejected++
      } finally {
        inFlight--
      }
    }
  }

  const workers = Array.from({ length: Math.max(1, concurrency) }, worker)
  const wallStart = Date.now()
  await Promise.all(workers)
  const wallMs = Date.now() - wallStart

  return {
    completed,
    rejected,
    timedOut,
    peakQueueDepth: peakInFlight,
    errorCodes,
    readsPerSec: wallMs > 0 ? completed / (wallMs / 1000) : 0
  }
}

// Fixed-rate command submissions (Client -> Kernel dispatch accept). Open-loop:
// a new submission is fired every intervalMs regardless of whether earlier
// ones have resolved, so the achieved rate is actually ratePerSec (bounded
// by real backpressure/rejects) instead of collapsing to 1/latency — awaiting
// each submit before scheduling the next would just measure single-stream
// latency, not throughput capacity. Not a full approve/execute/e2e
// measurement — see module header.
async function runActionLoad ({ client, deviceIds, durationMs, ratePerSec, recorder, actionType, actionParams }) {
  const end = Date.now() + durationMs
  const intervalMs = 1000 / Math.max(ratePerSec, 0.001)
  let completed = 0
  let rejected = 0
  let timedOut = 0
  let inFlight = 0
  let peakInFlight = 0
  const pending = new Set()
  const errorCodes = {}

  function submit () {
    const id = deviceIds[Math.floor(Math.random() * deviceIds.length)]
    const t0 = process.hrtime.bigint()
    inFlight++
    peakInFlight = Math.max(peakInFlight, inFlight)
    const p = client.sendCommand(id, actionType, actionParams || {})
      .then((res) => {
        assertCommand(res)
        recorder.record(Number(process.hrtime.bigint() - t0) / 1e6)
        completed++
      })
      .catch((err) => {
        recorder.recordError()
        tally(errorCodes, err)
        if (classifyError(err) === 'timedOut') timedOut++
        else rejected++
      })
      .finally(() => {
        inFlight--
        pending.delete(p)
      })
    pending.add(p)
  }

  // Schedule by elapsed time (submit however many are due, then yield) rather
  // than one setTimeout per submit: timer granularity alone caps a per-submit
  // sleep well below the asked-for rate (1000/s offered came out ~860/s).
  const wallStart = Date.now()
  let sent = 0
  while (Date.now() < end) {
    const due = Math.min(Math.floor(((Date.now() - wallStart) / 1000) * ratePerSec) + 1, Math.ceil((durationMs / 1000) * ratePerSec))
    while (sent < due) { sent++; submit() }
    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, 2)))
  }
  const sendWindowMs = Date.now() - wallStart
  // Accepts that landed while sending: the ones after it are the drain of a
  // backlog, and counting them would make accepted/s equal offered/s whenever
  // nothing errors, however far behind the Kernel fell.
  const completedInWindow = completed
  await Promise.all(pending)
  const wallMs = Date.now() - wallStart

  return {
    completed,
    completedInWindow,
    rejected,
    timedOut,
    peakInFlight,
    errorCodes,
    sent,
    targetCount: Math.ceil((durationMs / 1000) * ratePerSec),
    offeredPerSec: sendWindowMs > 0 ? sent / (sendWindowMs / 1000) : 0,
    // Accepts completed within the send window over that window, like
    // offeredPerSec. A Kernel that keeps up trails the offered rate only by
    // the submits still in flight at the end (rate x accept latency), a few
    // ms against a 10 s step; one that falls behind trails it by its backlog.
    actionsPerSec: sendWindowMs > 0 ? completedInWindow / (sendWindowMs / 1000) : 0,
    wallMs
  }
}

// --- Site write path: execution, fleet-wide change, accept capacity ---------
//
// The Kernel tracks every command QUEUED -> DISPATCHED -> EXECUTING ->
// SUCCESS | FAILED | TIMEOUT (@tetherto/mdk-protocol command-states), readable
// with getCommandStatus / getCommandStatusBatch. A command's `updatedAt` is
// NOT its completion time: every WAL write restamps it, and a command whose
// contract declares `verify` (setPowerMode does) is written again when the
// Kernel's read-back runs ~5 s after SUCCESS. So completion is taken from the
// first poll that sees a terminal state, and Kernel-side execution time
// (updatedAt - createdAt) is read from that same first sighting, polled often
// enough to land well before the verification write.

const TERMINAL_COMMAND_STATES = new Set(['SUCCESS', 'FAILED', 'TIMEOUT', 'REJECTED'])

// The Kernel refuses a command.request-batch naming more than this many device
// ids, and a command.status-batch naming more than this many command ids
// (LIMITS.commandBatch in backend/core/protocol/schemas.js:
// ERR_PAYLOAD_DEVICE_IDS_TOO_MANY / ERR_PAYLOAD_COMMAND_IDS_TOO_MANY). Only the
// fallback here: a run passes RUN_REPRODUCIBILITY.batchMaxDeviceIds and
// .statusBatchMaxCommandIds (lib/constants.js).
const KERNEL_BATCH_MAX_IDS = 1000

function commandIdOf (res) {
  const r = res && res.result && res.result.commandId ? res.result : res
  return r && r.commandId ? r.commandId : null
}

// Polls `ids` with getCommandStatusBatch (in chunks of `chunk`) every `pollMs`
// until each is terminal or `timeoutMs` passes. Returns Map(commandId ->
// { status, error, execMs, seenAt }) for the settled ones, plus the unsettled.
// A failed status call is counted (pollErrors / pollErrorCodes) and retried on
// the next poll; commands still pending at the deadline come back unsettled,
// so a flaky status read is a measured failure, not a lost run.
async function waitForCommands ({ client, ids, pollMs = 100, timeoutMs = 120000, chunk = KERNEL_BATCH_MAX_IDS }) {
  const settled = new Map()
  const pollErrorCodes = {}
  let pollErrors = 0
  const start = Date.now()
  let pending = [...ids]
  while (pending.length && Date.now() - start < timeoutMs) {
    for (let i = 0; i < pending.length; i += chunk) {
      let res
      try {
        res = await client.getCommandStatusBatch(pending.slice(i, i + chunk))
      } catch (err) {
        pollErrors++
        tally(pollErrorCodes, err)
        continue
      }
      const seenAt = Date.now()
      for (const c of (res && res.commands) || []) {
        if (!TERMINAL_COMMAND_STATES.has(c.status) || settled.has(c.commandId)) continue
        settled.set(c.commandId, {
          status: c.status,
          error: c.error || null,
          execMs: c.createdAt && c.updatedAt ? c.updatedAt - c.createdAt : null,
          seenAt
        })
      }
    }
    pending = pending.filter((id) => !settled.has(id))
    if (pending.length) await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  return { settled, unsettled: pending, pollErrors, pollErrorCodes }
}

// Interleave per-Worker device lists: first device of each Worker, then the
// second of each, and so on, so a round-robin over the result alternates
// Workers on every pick. Uneven lists run out in turn. A short sample over a
// list grouped by Worker would otherwise land on the first Worker only.
function interleaveByWorker (groups) {
  const lists = (groups || []).filter((g) => Array.isArray(g) && g.length)
  const out = []
  const longest = lists.reduce((m, g) => Math.max(m, g.length), 0)
  for (let i = 0; i < longest; i++) {
    for (const g of lists) if (i < g.length) out.push(g[i])
  }
  return out
}

// Routine commands at a realistic rate, each submitted through `submit(deviceId)`
// (the Gateway's action route in the checklist). Records accept (submit ->
// QUEUED), Kernel-side execution, and end to end (submit -> terminal state seen
// by the client). Every in-flight command is polled by one shared loop with
// getCommandStatusBatch (chunks of `statusBatchMax`) every `pollMs`, rather than
// a getCommandStatus loop per command: per-command polling grows with the
// in-flight count, so it would add the most load to the Kernel in exactly the
// slow runs where the e2e number matters. The status calls made, and their
// rate, are returned so a red run can be read with the harness's own load in mind.
async function runRoutineActions ({ client, deviceIds, submit, ratePerSec, durationMs, pollMs = 20, timeoutMs = 30000, statusBatchMax = KERNEL_BATCH_MAX_IDS, acceptRecorder, execRecorder, e2eRecorder }) {
  const outcomes = {}
  const errorCodes = {}
  const submits = []
  // commandId -> submittedAt, for every accepted command not yet settled.
  const awaiting = new Map()
  const start = Date.now()
  let sent = 0
  let pollErrors = 0
  let statusCalls = 0
  let peakAwaiting = 0
  // Read by the poller; an object so it sees the flip made after the submits settle.
  const phase = { submitting: true }

  function unsettled () {
    outcomes.UNSETTLED = (outcomes.UNSETTLED || 0) + 1
    execRecorder.recordError()
    e2eRecorder.recordError()
  }

  async function one (deviceId) {
    const t0 = process.hrtime.bigint()
    const submittedAt = Date.now()
    let commandId
    try {
      commandId = commandIdOf(assertCommand(await submit(deviceId)))
      if (!commandId) throw new Error('ERR_BENCH_NO_COMMAND_ID')
      acceptRecorder.record(Number(process.hrtime.bigint() - t0) / 1e6)
    } catch (err) {
      acceptRecorder.recordError()
      tally(errorCodes, err)
      return
    }
    awaiting.set(commandId, submittedAt)
    peakAwaiting = Math.max(peakAwaiting, awaiting.size)
  }

  async function poll () {
    while (phase.submitting || awaiting.size) {
      const ids = [...awaiting.keys()]
      for (let i = 0; i < ids.length; i += statusBatchMax) {
        let res
        statusCalls++
        try {
          res = await client.getCommandStatusBatch(ids.slice(i, i + statusBatchMax))
        } catch (err) {
          // Counted and retried on the next poll; still pending at the deadline = UNSETTLED.
          pollErrors++
          tally(errorCodes, err)
          continue
        }
        const seenAt = Date.now()
        for (const st of (res && res.commands) || []) {
          if (!TERMINAL_COMMAND_STATES.has(st.status) || !awaiting.has(st.commandId)) continue
          const submittedAt = awaiting.get(st.commandId)
          awaiting.delete(st.commandId)
          outcomes[st.status] = (outcomes[st.status] || 0) + 1
          if (st.status === 'SUCCESS') {
            if (st.createdAt && st.updatedAt) execRecorder.record(st.updatedAt - st.createdAt)
            e2eRecorder.record(seenAt - submittedAt)
          } else {
            execRecorder.recordError()
            e2eRecorder.recordError()
            tally(errorCodes, new Error(st.error || `ERR_BENCH_COMMAND_${st.status}`))
          }
        }
      }
      const now = Date.now()
      for (const [commandId, submittedAt] of awaiting) {
        if (now - submittedAt < timeoutMs) continue
        awaiting.delete(commandId)
        unsettled()
      }
      if (phase.submitting || awaiting.size) await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
  }

  const poller = poll()
  while (Date.now() - start < durationMs) {
    const due = Math.min(Math.floor(((Date.now() - start) / 1000) * ratePerSec) + 1, Math.ceil((durationMs / 1000) * ratePerSec))
    while (sent < due) {
      sent++
      // Round-robin in list order. Pass a list interleaved by Worker (interleaveByWorker)
      // so a short sample reaches every Worker, not just the first group.
      // The catch is a backstop: one() handles its own errors, and nothing may reject
      // before Promise.all below is attached.
      submits.push(one(deviceIds[(sent - 1) % deviceIds.length]).catch((err) => {
        tally(errorCodes, err)
        unsettled()
      }))
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await Promise.all(submits)
  phase.submitting = false
  await poller
  const elapsedMs = Date.now() - start
  return {
    ratePerSec,
    durationMs,
    attempted: sent,
    outcomes,
    errorCodes,
    pollErrors,
    statusCalls,
    statusCallsPerSec: elapsedMs > 0 ? statusCalls / (elapsedMs / 1000) : 0,
    peakAwaiting
  }
}

// One command to every device at once — a fleet-wide change (curtailment,
// power mode). `mode: 'individual'` fires one sendCommand per device;
// `mode: 'batch'` sends sendCommandBatch per group (`groups`, e.g. one per
// Worker), each split to at most `batchMax` ids (see KERNEL_BATCH_MAX_IDS).
// Times until every command is accepted and until every device has executed it
// (terminal state seen), polling status in chunks of `statusBatchMax`.
async function runFleetAction ({ client, deviceIds, groups, mode = 'individual', actionType, actionParams, batchMax = KERNEL_BATCH_MAX_IDS, statusBatchMax = KERNEL_BATCH_MAX_IDS, pollMs = 100, timeoutMs = 120000 }) {
  const errorCodes = {}
  const start = Date.now()
  const t0 = process.hrtime.bigint()
  let ids = []
  let calls = 0

  if (mode === 'batch') {
    const chunks = []
    for (const g of groups || [deviceIds]) {
      for (let i = 0; i < g.length; i += batchMax) chunks.push(g.slice(i, i + batchMax))
    }
    calls = chunks.length
    const replies = await Promise.all(chunks.map((c) => client.sendCommandBatch(c, actionType, actionParams || {}).catch((err) => ({ error: err.message }))))
    for (const r of replies) {
      if (r && r.error) tally(errorCodes, new Error(String(r.error)))
      for (const x of (r && r.results) || []) {
        if (x.commandId && x.status !== 'REJECTED') ids.push(x.commandId)
        else tally(errorCodes, new Error(String(x.error || 'ERR_BENCH_BATCH_ITEM_REJECTED')))
      }
    }
  } else {
    calls = deviceIds.length
    const replies = await Promise.all(deviceIds.map((id) => client.sendCommand(id, actionType, actionParams || {})
      .then((res) => commandIdOf(assertCommand(res)) || Promise.reject(new Error('ERR_BENCH_NO_COMMAND_ID')))
      .catch((err) => { tally(errorCodes, err); return null })))
    ids = replies.filter(Boolean)
  }
  const acceptAllMs = Number(process.hrtime.bigint() - t0) / 1e6

  const { settled, unsettled, pollErrors, pollErrorCodes } = await waitForCommands({ client, ids, pollMs, timeoutMs, chunk: statusBatchMax })
  for (const [code, n] of Object.entries(pollErrorCodes)) errorCodes[code] = (errorCodes[code] || 0) + n
  const outcomes = {}
  const execMs = []
  let lastSeen = 0
  for (const s of settled.values()) {
    outcomes[s.status] = (outcomes[s.status] || 0) + 1
    if (s.status === 'SUCCESS' && s.execMs != null) execMs.push(s.execMs)
    if (s.status !== 'SUCCESS') tally(errorCodes, new Error(s.error || `ERR_BENCH_COMMAND_${s.status}`))
    lastSeen = Math.max(lastSeen, s.seenAt)
  }
  const succeeded = outcomes.SUCCESS || 0
  return {
    mode,
    devices: deviceIds.length,
    calls,
    accepted: ids.length,
    succeeded,
    failed: deviceIds.length - succeeded,
    unsettled: unsettled.length,
    pollErrors,
    acceptAllMs,
    // Bounded by pollMs; null unless every device executed it successfully.
    allExecutedMs: succeeded === deviceIds.length && lastSeen ? lastSeen - start : null,
    execMs: latencySummaryOf(execMs),
    outcomes,
    errorCodes
  }
}

function latencySummaryOf (samples) {
  const r = new LatencyRecorder('fleetExec')
  for (const s of samples) r.record(s)
  return r.summary()
}

// Kernel accept capacity: open-loop direct sendCommand at each rate in
// `rates`, `stepMs` per step, `cooldownMs` between steps so queued commands
// execute first. A step is sustainable when its accept p99 is <= p99BarMs,
// nothing was rejected or timed out, and the Kernel kept up: accepted/s over
// the send window >= acceptedMinRatio of the offered rate over that same
// window. The step must also have offered its rate: an event-loop stall across
// the end of the step leaves commands unsent, and a lighter load accepted
// quickly says nothing about `rate`. So at least offeredMinRatio of the step's
// commands (rate x stepMs) must have been sent, or the step is unsustainable.
// Counted rather than divided by the send window, which always overruns the
// step by a few ms and would fail short steps on noise. All three bars live in
// THRESHOLDS (lib/constants.js: capacityP99Ms, capacityOfferedMinRatio,
// capacityAcceptedMinRatio).
// Stops after the first unsustainable step: past it every extra command only
// waits in a queue. capacityPerSec is the highest sustainable rate, only ever a
// rate the harness actually offered; ceilingPerSec the most accepts/s any step reached.
async function runCapacityRamp ({ client, deviceIds, rates, stepMs, cooldownMs = 0, p99BarMs, offeredMinRatio, acceptedMinRatio, actionType, actionParams }) {
  if (typeof offeredMinRatio !== 'number' || typeof acceptedMinRatio !== 'number') throw new Error('ERR_BENCH_CAPACITY_BARS_REQUIRED')
  const steps = []
  let capacityPerSec = 0
  let capacityLatency = null
  for (const rate of rates) {
    const recorder = new LatencyRecorder(`capacity-${rate}`)
    const res = await runActionLoad({ client, deviceIds, durationMs: stepMs, ratePerSec: rate, recorder, actionType, actionParams })
    const latency = recorder.summary()
    const offeredReached = res.sent >= offeredMinRatio * res.targetCount
    const sustainable = offeredReached && latency.p99Ms != null && latency.p99Ms <= p99BarMs &&
      res.rejected + res.timedOut === 0 && res.actionsPerSec >= acceptedMinRatio * res.offeredPerSec
    steps.push({ ratePerSec: rate, ...res, latency, offeredReached, sustainable })
    if (!sustainable) break
    capacityPerSec = rate
    capacityLatency = latency
    if (cooldownMs) await new Promise((resolve) => setTimeout(resolve, cooldownMs))
  }
  const totals = steps.reduce((acc, s) => ({
    completed: acc.completed + s.completed,
    rejected: acc.rejected + s.rejected,
    timedOut: acc.timedOut + s.timedOut
  }), { completed: 0, rejected: 0, timedOut: 0 })
  const errorCodes = {}
  for (const s of steps) for (const [k, n] of Object.entries(s.errorCodes)) errorCodes[k] = (errorCodes[k] || 0) + n
  return {
    steps,
    capacityPerSec,
    ceilingPerSec: steps.reduce((m, s) => Math.max(m, s.actionsPerSec), 0),
    capacityLatency: capacityLatency || (steps[0] && steps[0].latency) || null,
    peakInFlight: steps.reduce((m, s) => Math.max(m, s.peakInFlight), 0),
    ...totals,
    errorCodes
  }
}

// Best-effort "device-only" baseline: a raw TCP connect against the mock's
// listening port, bypassing MDK and the vendor protocol entirely. This is a
// FLOOR, not the real device round trip (it excludes protocol parse/auth
// time) — label it "approximate: TCP connect only" wherever it's reported.
// A protocol-accurate probe would need to speak the vendor's wire format
// directly, which is out of scope for a
// device-family-agnostic harness.
function tcpConnectLatencyMs (host, port, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const t0 = process.hrtime.bigint()
    const socket = net.createConnection({ host, port, timeout: timeoutMs })
    socket.once('connect', () => {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6
      socket.destroy()
      resolve(ms)
    })
    socket.once('timeout', () => { socket.destroy(); reject(new Error('ERR_TIMEOUT')) })
    socket.once('error', reject)
  })
}

async function measureDeviceBaseline ({ devices, recorder, sampleSize = 20 }) {
  const sample = devices.slice(0, Math.min(sampleSize, devices.length))
  for (const d of sample) {
    try {
      const ms = await tcpConnectLatencyMs(d.opts.address, d.opts.port)
      recorder.record(ms)
    } catch {
      recorder.recordError()
    }
  }
  return recorder.summary()
}

// Polls the fleet for induced alerts (see ALERT_INDUCTION in
// lib/constants.js — every device's temperature-warning threshold is
// forced far below any real reading) from the moment the caller starts this
// poller until stop() is called, recording one "time since poll start"
// latency sample the first time each device shows a non-empty alerts list.
// This is the only externally observable half of the alerts path: the
// Worker computes alerts synchronously right after each snap (see
// SnapsService), so what this actually measures is "how long since we
// started watching did the Kernel-visible alert show up" — bounded below by
// intervalMs, and by the Worker's own (never-overridden) snap cadence
// above: if that cadence is longer than the caller's observation window,
// n stays 0 and that's an honest result, not a bug.
//
// `type: 'list', status: true` is the only telemetry query that surfaces
// `last.alerts` (see service-builtins.js) — it answers per-Worker (one
// query per worker, via any one of its device ids), not per-device.
// Shared "run pollOnce every intervalMs until stop()" driver for the two
// alerts pollers below — they differ only in how one poll round actually
// fetches alerts (Kernel client vs Gateway HTTP), not in the timing loop.
function runPoller (pollOnce, intervalMs) {
  let stopped = false
  const loop = (async () => {
    for (;;) {
      await pollOnce()
      if (stopped) break
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
      if (stopped) break
    }
  })()
  return { stop: async () => { stopped = true; await loop } }
}

function pollAlerts ({ client, workerDeviceMap, intervalMs = 1000 }) {
  const recorder = new LatencyRecorder('alertVisibleViaKernel')
  const seenDeviceIds = new Set()
  const byName = {}
  const startedAt = Date.now()

  async function pollOnce () {
    for (const deviceIds of Object.values(workerDeviceMap)) {
      if (!deviceIds.length) continue
      let res
      try {
        // `list` pages at 100 devices by default; ask for the Worker's whole set.
        res = await client.pullTelemetry(deviceIds[0], { type: 'list', status: true, limit: deviceIds.length })
      } catch {
        continue
      }
      for (const thg of (res && res.things) || []) {
        const alerts = thg.last && thg.last.alerts
        if (!Array.isArray(alerts) || !alerts.length || seenDeviceIds.has(thg.id)) continue
        seenDeviceIds.add(thg.id)
        recorder.record(Date.now() - startedAt)
        for (const a of alerts) byName[a.name] = (byName[a.name] || 0) + 1
      }
    }
  }

  const poller = runPoller(pollOnce, intervalMs)
  return { recorder, byName, seenDeviceIds, stop: poller.stop }
}

// Same idea as pollAlerts, but through the Gateway's own per-device alerts
// route instead of the Kernel client directly — the "Alert visible via
// Gateway" half of the alerts path pollAlerts can't reach on its own.
// fetchDeviceAlerts is caller-supplied (processes/run-process.js builds it
// with fetch() against GATEWAY_DEFAULTS.deviceAlertsPath) so this module
// stays HTTP-client agnostic, matching the rest of lib/load.js.
function pollAlertsViaGateway ({ fetchDeviceAlerts, allDeviceIds, intervalMs = 1000 }) {
  const recorder = new LatencyRecorder('alertVisibleViaGateway')
  const seenDeviceIds = new Set()
  const byName = {}
  const startedAt = Date.now()

  async function pollOnce () {
    for (const deviceId of allDeviceIds) {
      if (seenDeviceIds.has(deviceId)) continue
      let alerts
      try {
        alerts = await fetchDeviceAlerts(deviceId)
      } catch {
        continue
      }
      if (!Array.isArray(alerts) || !alerts.length) continue
      seenDeviceIds.add(deviceId)
      recorder.record(Date.now() - startedAt)
      for (const a of alerts) byName[a.name] = (byName[a.name] || 0) + 1
    }
  }

  const poller = runPoller(pollOnce, intervalMs)
  return { recorder, byName, seenDeviceIds, stop: poller.stop }
}

module.exports = {
  assertTelemetry,
  assertCommand,
  errorCode,
  mapWithConcurrency,
  measureCycleHeadroom,
  runReadLoad,
  runActionLoad,
  waitForCommands,
  runRoutineActions,
  interleaveByWorker,
  runFleetAction,
  runCapacityRamp,
  measureDeviceBaseline,
  tcpConnectLatencyMs,
  pollAlerts,
  pollAlertsViaGateway
}
