'use strict'

const test = require('brittle')
const net = require('net')

const { LatencyRecorder } = require('../lib/latency')
const {
  assertTelemetry, assertCommand, mapWithConcurrency, measureCycleHeadroom, runReadLoad, runActionLoad,
  waitForCommands, runRoutineActions, interleaveByWorker, runFleetAction, runCapacityRamp,
  measureDeviceBaseline, tcpConnectLatencyMs, pollAlerts, pollAlertsViaGateway
} = require('../lib/load')
const { THRESHOLDS } = require('../lib/constants')

const CAPACITY_BARS = { offeredMinRatio: THRESHOLDS.capacityOfferedMinRatio, acceptedMinRatio: THRESHOLDS.capacityAcceptedMinRatio }

// pullTelemetry / sendCommand stand-ins: device ids starting with `timeout`
// fail with a timeout, `reject` with any other error, `offline` answer with an
// error payload (as a Worker does for a device it holds offline), everything
// else answers.
function fakeClient ({ things = () => [] } = {}) {
  const fail = (id) => {
    if (id.startsWith('timeout')) throw new Error('ERR_TIMEOUT: device timeout')
    if (id.startsWith('reject')) throw new Error('ERR_REFUSED')
  }
  return {
    async pullTelemetry (id, query) {
      await new Promise((resolve) => setImmediate(resolve))
      if (query && query.type === 'list') {
        if (id.startsWith('down')) throw new Error('ERR_UNREACHABLE')
        return { things: things(id) }
      }
      fail(id)
      if (id.startsWith('offline')) return { deviceId: id, error: `ERR_DEVICE_UNAVAILABLE: ${id}` }
      return { metrics: {} }
    },
    async sendCommand (id) {
      await new Promise((resolve) => setImmediate(resolve))
      fail(id)
      if (id.startsWith('offline')) return { status: 'FAILED', error: `ERR_DEVICE_UNAVAILABLE: ${id}` }
      return { ok: true }
    }
  }
}

function listen (t) {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => socket.destroy())
    server.listen(0, '127.0.0.1', () => {
      t.teardown(() => new Promise((resolve) => server.close(resolve)))
      resolve(server.address().port)
    })
  })
}

test('mapWithConcurrency: preserves order and caps in-flight work', async (t) => {
  const { results, peakInFlight } = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (x, i) => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    return x * 10 + i
  })
  t.alike(results, [10, 21, 32, 43, 54])
  t.is(peakInFlight, 2)

  const empty = await mapWithConcurrency([], 4, async () => 1)
  t.alike(empty.results, [])
  t.is(empty.peakInFlight, 0)
})

test('measureCycleHeadroom: per-worker cycle times and failure tallies', async (t) => {
  const recorder = new LatencyRecorder('cycle')
  const byWorker = await measureCycleHeadroom({
    client: fakeClient(),
    workerDeviceMap: { w0: ['ok-1', 'ok-2'], w1: ['ok-3', 'timeout-1', 'reject-1'] },
    concurrency: 2,
    rounds: 2,
    recorder
  })
  t.is(byWorker.w0.deviceCount, 2)
  t.is(byWorker.w0.cycleMsSamples.length, 2)
  t.is(byWorker.w0.rejected, 0)
  t.is(byWorker.w1.timedOut, 2)
  t.is(byWorker.w1.rejected, 2)
  t.ok(byWorker.w1.maxCycleMs >= byWorker.w1.avgCycleMs)
  t.is(recorder.summary().n, 6)
  t.is(recorder.summary().errors, 4)
})

test('runReadLoad: sustained reads tally completed / rejected / timed out', async (t) => {
  const recorder = new LatencyRecorder('read')
  const res = await runReadLoad({ client: fakeClient(), deviceIds: ['ok-1', 'timeout-1', 'reject-1'], durationMs: 60, concurrency: 3, recorder })
  t.ok(res.completed > 0)
  t.ok(res.timedOut > 0)
  t.ok(res.rejected > 0)
  t.ok(res.peakQueueDepth <= 3)
  t.ok(res.readsPerSec > 0)
  t.is(recorder.summary().errors, res.rejected + res.timedOut)
})

test('assertTelemetry: error payloads and empty or all-failed metrics throw', (t) => {
  const ok = { metrics: { stats: { hashrate: 1 } } }
  t.is(assertTelemetry(ok), ok)
  t.is(assertTelemetry({ metrics: {} }).metrics.constructor, Object, 'no channels is not a failure')
  t.exception(() => assertTelemetry({ error: 'ERR_DEVICE_UNAVAILABLE: d1' }), /ERR_DEVICE_UNAVAILABLE/)
  t.exception(() => assertTelemetry({ deviceId: 'd1', metrics: null }), /ERR_BENCH_TELEMETRY_EMPTY/, 'Gateway route shape')
  t.exception(() => assertTelemetry({}), /ERR_BENCH_TELEMETRY_EMPTY/)
  t.exception(() => assertTelemetry({ metrics: { stats: { error: 'ERR_TELEMETRY_FAILED' } } }), /ERR_TELEMETRY_FAILED/)
  t.is(assertTelemetry({ metrics: { stats: { error: 'ERR_X' }, info: {} } }).metrics.info.constructor, Object, 'one answering channel is enough')
})

test('assertTelemetry: a failed live snap throws even while cached channels still answer', (t) => {
  const cached = { temperature: 36, status: 'mining' }
  t.ok(assertTelemetry({ metrics: { ...cached, snap: { success: true, stats: { status: 'mining' } } } }))
  t.exception(
    () => assertTelemetry({ metrics: { ...cached, snap: { success: false, stats: { status: 'error', errors: [{ msg: 'connect ECONNREFUSED 127.0.0.1:4999' }] } } } }),
    /ERR_BENCH_SNAP_FAILED: connect ECONNREFUSED/
  )
  t.exception(() => assertTelemetry({ metrics: { ...cached, snap: { success: false, stats: { status: 'offline' } } } }), /ERR_BENCH_SNAP_FAILED: offline/)
})

test('assertCommand: FAILED results throw, queued and successful ones pass', (t) => {
  t.ok(assertCommand({ commandId: 'c1', status: 'QUEUED' }))
  t.ok(assertCommand({ deviceId: 'd1', action: 'reboot', result: { status: 'SUCCESS' } }), 'Gateway route shape')
  t.exception(() => assertCommand({ status: 'FAILED', error: 'ERR_DEVICE_UNAVAILABLE: d1' }), /ERR_DEVICE_UNAVAILABLE/)
  t.exception(() => assertCommand({ result: { status: 'FAILED' } }), /ERR_BENCH_COMMAND_FAILED/)
})

test('runReadLoad / runActionLoad: an error payload counts as rejected, not completed', async (t) => {
  const readRecorder = new LatencyRecorder('read')
  const reads = await runReadLoad({ client: fakeClient(), deviceIds: ['offline-1'], durationMs: 40, concurrency: 2, recorder: readRecorder })
  t.is(reads.completed, 0)
  t.ok(reads.rejected > 0)
  t.is(readRecorder.summary().n, 0)

  const actionRecorder = new LatencyRecorder('action')
  const actions = await runActionLoad({ client: fakeClient(), deviceIds: ['offline-1'], durationMs: 40, ratePerSec: 200, recorder: actionRecorder, actionType: 'reboot' })
  t.is(actions.completed, 0)
  t.ok(actions.rejected > 0)
})

test('runActionLoad: open-loop submits tally outcomes', async (t) => {
  const recorder = new LatencyRecorder('action')
  const res = await runActionLoad({ client: fakeClient(), deviceIds: ['ok-1', 'timeout-1', 'reject-1'], durationMs: 80, ratePerSec: 200, recorder, actionType: 'reboot' })
  t.ok(res.completed > 0)
  t.ok(res.timedOut > 0)
  t.ok(res.rejected > 0)
  t.ok(res.peakInFlight >= 1)
  t.ok(res.actionsPerSec > 0)
  t.is(recorder.summary().n, res.completed)
})

test('tcpConnectLatencyMs: resolves against a listener, rejects on refusal and timeout', async (t) => {
  const port = await listen(t)
  t.ok(await tcpConnectLatencyMs('127.0.0.1', port) >= 0)

  const closedPort = await new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
  })
  await t.exception(tcpConnectLatencyMs('127.0.0.1', closedPort), /ECONNREFUSED/)

  // TEST-NET-1 (RFC 5737) is never routed, so the connect hangs until the timeout.
  await t.exception(tcpConnectLatencyMs('192.0.2.1', 9, 20), /ERR_TIMEOUT|EHOSTUNREACH|ENETUNREACH/)
})

test('measureDeviceBaseline: samples devices and counts unreachable ones', async (t) => {
  const port = await listen(t)
  const closedPort = await new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
  })
  const devices = [
    { opts: { address: '127.0.0.1', port } },
    { opts: { address: '127.0.0.1', port: closedPort } },
    { opts: { address: '127.0.0.1', port } }
  ]
  const summary = await measureDeviceBaseline({ devices, recorder: new LatencyRecorder('db'), sampleSize: 2 })
  t.is(summary.n, 1, 'sampleSize caps the devices probed')
  t.is(summary.errors, 1)
})

test('pollAlerts: records each device once, the first time it shows an alert', async (t) => {
  let round = 0
  const client = fakeClient({
    things: () => {
      round++
      if (round === 1) return [{ id: 'd1', last: { alerts: [] } }, { id: 'd2' }]
      return [
        { id: 'd1', last: { alerts: [{ name: 'temp' }, { name: 'fan' }] } },
        { id: 'd2', last: { alerts: [{ name: 'temp' }] } }
      ]
    }
  })
  const poll = pollAlerts({ client, workerDeviceMap: { w0: ['d1', 'd2'], w1: [], w2: ['down-1'] }, intervalMs: 5 })
  await new Promise((resolve) => setTimeout(resolve, 60))
  await poll.stop()

  t.alike([...poll.seenDeviceIds].sort(), ['d1', 'd2'])
  t.alike(poll.byName, { temp: 2, fan: 1 })
  t.is(poll.recorder.summary().n, 2)
})

test('pollAlertsViaGateway: per-device alerts through a caller-supplied fetch', async (t) => {
  let calls = 0
  const fetchDeviceAlerts = async (deviceId) => {
    calls++
    if (deviceId === 'broken') throw new Error('ERR_GATEWAY')
    if (deviceId === 'quiet') return []
    if (deviceId === 'odd') return null
    return [{ name: 'temp' }]
  }
  const poll = pollAlertsViaGateway({ fetchDeviceAlerts, allDeviceIds: ['d1', 'broken', 'quiet', 'odd'], intervalMs: 5 })
  await new Promise((resolve) => setTimeout(resolve, 40))
  await poll.stop()

  t.alike([...poll.seenDeviceIds], ['d1'])
  t.alike(poll.byName, { temp: 1 })
  t.ok(calls > 4, 'devices without alerts are polled again; seen ones are skipped')
})

// A Kernel command surface: sendCommand / sendCommandBatch hand out command ids
// that settle after `execMs`. Device ids starting with `fail` settle FAILED,
// `stuck` never settle, `refuse` are refused at submit; `slowKernel` makes
// every submit take `acceptMs` (to drive the capacity ramp past its bar).
function commandClient ({ execMs = 5, acceptMs = 0, batchMax = 1000 } = {}) {
  const commands = new Map()
  let seq = 0
  const statusOf = (id) => {
    const c = commands.get(id)
    if (!c) return { commandId: id, status: 'REJECTED', error: 'ERR_COMMAND_NOT_FOUND' }
    const done = !c.deviceId.startsWith('stuck') && Date.now() - c.createdAt >= execMs
    const status = done ? (c.deviceId.startsWith('fail') ? 'FAILED' : 'SUCCESS') : 'EXECUTING'
    return { commandId: id, status, error: status === 'FAILED' ? 'ERR_DEVICE_SAID_NO' : null, createdAt: c.createdAt, updatedAt: done ? c.createdAt + execMs : c.createdAt }
  }
  const queue = (deviceId) => {
    const commandId = `cmd-${++seq}`
    commands.set(commandId, { deviceId, createdAt: Date.now() })
    return commandId
  }
  return {
    commands,
    async sendCommand (deviceId) {
      if (acceptMs) await new Promise((resolve) => setTimeout(resolve, acceptMs))
      else await new Promise((resolve) => setImmediate(resolve))
      if (deviceId.startsWith('refuse')) return { status: 'REJECTED', error: 'ERR_RBAC_DENIED' }
      return { commandId: queue(deviceId), status: 'QUEUED' }
    },
    async sendCommandBatch (deviceIds) {
      if (deviceIds.length > batchMax) return { error: `ERR_PAYLOAD_DEVICE_IDS_TOO_MANY: max ${batchMax}` }
      const results = deviceIds.map((deviceId) => deviceId.startsWith('refuse')
        ? { deviceId, status: 'REJECTED', error: 'ERR_RBAC_DENIED' }
        : { deviceId, commandId: queue(deviceId), status: 'QUEUED' })
      return { status: 'QUEUED', results }
    },
    async getCommandStatus (commandId) {
      return statusOf(commandId)
    },
    async getCommandStatusBatch (commandIds) {
      return { commands: commandIds.map(statusOf) }
    }
  }
}

test('waitForCommands: settles terminal commands, leaves the rest unsettled', async (t) => {
  const client = commandClient({ execMs: 10 })
  const ok = (await client.sendCommand('d-1')).commandId
  const stuck = (await client.sendCommand('stuck-1')).commandId
  const { settled, unsettled } = await waitForCommands({ client, ids: [ok, stuck, 'unknown'], pollMs: 5, timeoutMs: 80, chunk: 2 })
  t.is(settled.get(ok).status, 'SUCCESS')
  t.is(settled.get(ok).execMs, 10)
  t.is(settled.get('unknown').status, 'REJECTED', 'an unknown id is settled as REJECTED')
  t.alike(unsettled, [stuck])
})

test('waitForCommands: a failed status poll is counted and retried, not thrown', async (t) => {
  const base = commandClient({ execMs: 1 })
  const ok = (await base.sendCommand('d-1')).commandId
  let calls = 0
  const flaky = { ...base, getCommandStatusBatch: async (ids) => { if (++calls === 1) throw new Error('ERR_TIMEOUT: status'); return base.getCommandStatusBatch(ids) } }
  const once = await waitForCommands({ client: flaky, ids: [ok], pollMs: 2, timeoutMs: 200 })
  t.is(once.settled.get(ok).status, 'SUCCESS', 'retried on the next poll')
  t.is(once.pollErrors, 1)
  t.is(once.pollErrorCodes.ERR_TIMEOUT, 1)

  const down = { ...base, getCommandStatusBatch: async () => { throw new Error('ERR_MDK_CLIENT_UNAVAILABLE') } }
  const never = await waitForCommands({ client: down, ids: [ok], pollMs: 2, timeoutMs: 20 })
  t.alike(never.unsettled, [ok], 'still pending at the deadline: unsettled')
  t.ok(never.pollErrors > 0)
})

test('runRoutineActions: accept, execution and end to end per command', async (t) => {
  const client = commandClient({ execMs: 5 })
  const accept = new LatencyRecorder('accept')
  const exec = new LatencyRecorder('exec')
  const e2e = new LatencyRecorder('e2e')
  const res = await runRoutineActions({
    client,
    deviceIds: ['d-1', 'd-2'],
    submit: (id) => client.sendCommand(id),
    ratePerSec: 100,
    durationMs: 60,
    pollMs: 2,
    acceptRecorder: accept,
    execRecorder: exec,
    e2eRecorder: e2e
  })
  t.ok(res.attempted >= 1 && res.attempted <= 6, 'never more than rate x duration (6)')
  t.is(res.outcomes.SUCCESS, res.attempted)
  t.is(accept.summary().n, res.attempted)
  t.is(exec.summary().p99Ms, 5, 'execution is the Kernel accept -> terminal time')
  t.ok(e2e.summary().p50Ms >= 5, 'end to end includes execution')
  t.alike(res.errorCodes, {})
})

test('interleaveByWorker: alternates Workers, uneven lists run out in turn', (t) => {
  t.alike(interleaveByWorker([['a1', 'a2', 'a3'], ['b1'], [], ['c1', 'c2']]), ['a1', 'b1', 'c1', 'a2', 'c2', 'a3'])
  t.alike(interleaveByWorker([]), [])
  t.alike(interleaveByWorker(undefined), [])
})

test('runRoutineActions: a short sample over an interleaved list reaches every Worker', async (t) => {
  // 4 Workers x 320 devices, grouped by Worker as status.workers lists them.
  const groups = [0, 1, 2, 3].map((w) => Array.from({ length: 320 }, (_, i) => `w${w}-d${i}`))
  const client = commandClient({ execMs: 1 })
  const submitted = []
  const recorders = { acceptRecorder: new LatencyRecorder('a'), execRecorder: new LatencyRecorder('x'), e2eRecorder: new LatencyRecorder('e') }
  const submit = (id) => { submitted.push(id); return client.sendCommand(id) }
  await runRoutineActions({ client, deviceIds: interleaveByWorker(groups), submit, ratePerSec: 2000, durationMs: 40, pollMs: 2, ...recorders })
  t.ok(submitted.length >= 8, `enough commands to judge spread (${submitted.length})`)
  const perWorker = [0, 1, 2, 3].map((w) => submitted.filter((id) => id.startsWith(`w${w}-`)).length)
  t.ok(perWorker.every((n) => n > 0), `every Worker sampled: ${perWorker.join(', ')}`)
  t.ok(Math.max(...perWorker) - Math.min(...perWorker) <= 1, 'evenly, to within one command')

  const grouped = []
  await runRoutineActions({ client, deviceIds: groups.flat(), submit: (id) => { grouped.push(id); return client.sendCommand(id) }, ratePerSec: 2000, durationMs: 40, pollMs: 2, ...recorders })
  t.ok(grouped.every((id) => id.startsWith('w0-')), 'the grouped list (the bug) samples only the first Worker')
})

test('runRoutineActions: refused, failed and unsettled commands are errors', async (t) => {
  const client = commandClient({ execMs: 1 })
  const recorders = () => ({ acceptRecorder: new LatencyRecorder('a'), execRecorder: new LatencyRecorder('x'), e2eRecorder: new LatencyRecorder('e') })
  const run = (deviceIds, extra = {}) => {
    const r = recorders()
    return runRoutineActions({ client, deviceIds, submit: (id) => client.sendCommand(id), ratePerSec: 100, durationMs: 30, pollMs: 2, timeoutMs: 40, ...r, ...extra }).then((res) => ({ res, ...r }))
  }

  const refused = await run(['refuse-1'])
  t.is(refused.acceptRecorder.summary().errors, refused.res.attempted)
  t.ok(refused.res.errorCodes.ERR_RBAC_DENIED > 0)

  const failed = await run(['fail-1'])
  t.is(failed.res.outcomes.FAILED, failed.res.attempted)
  t.is(failed.e2eRecorder.summary().errors, failed.res.attempted)
  t.ok(failed.res.errorCodes.ERR_DEVICE_SAID_NO > 0)

  const stuck = await run(['stuck-1'])
  t.is(stuck.res.outcomes.UNSETTLED, stuck.res.attempted)

  const noId = await run(['d-1'], { submit: async () => ({ ok: true }) })
  t.ok(noId.res.errorCodes.ERR_BENCH_NO_COMMAND_ID > 0)
})

test('runRoutineActions: a failed status poll is retried, and a status that never answers is unsettled', async (t) => {
  const base = commandClient({ execMs: 1 })
  const recorders = () => ({ acceptRecorder: new LatencyRecorder('a'), execRecorder: new LatencyRecorder('x'), e2eRecorder: new LatencyRecorder('e') })
  let calls = 0
  const flaky = { ...base, getCommandStatusBatch: async (ids) => { if (++calls === 1) throw new Error('ERR_TIMEOUT: status'); return base.getCommandStatusBatch(ids) } }
  const once = await runRoutineActions({ client: flaky, deviceIds: ['d-1'], submit: (id) => base.sendCommand(id), ratePerSec: 100, durationMs: 30, pollMs: 2, timeoutMs: 200, ...recorders() })
  t.is(once.outcomes.SUCCESS, once.attempted, 'every command still settles')
  t.is(once.pollErrors, 1)
  t.is(once.errorCodes.ERR_TIMEOUT, 1)

  const down = { ...base, getCommandStatusBatch: async () => { throw new Error('ERR_MDK_CLIENT_UNAVAILABLE') } }
  const r = recorders()
  const never = await runRoutineActions({ client: down, deviceIds: ['d-1'], submit: (id) => base.sendCommand(id), ratePerSec: 100, durationMs: 30, pollMs: 2, timeoutMs: 20, ...r })
  t.is(never.outcomes.UNSETTLED, never.attempted, 'the run completes; the commands count as unsettled')
  t.is(r.e2eRecorder.summary().errors, never.attempted)
})

test('runRoutineActions: in-flight commands share batched status polls', async (t) => {
  // Slow execution keeps many commands in flight at once. Per-command polling
  // would make about (in flight) calls per poll; the shared poller makes one
  // per chunk of statusBatchMax, and never calls getCommandStatus.
  const base = commandClient({ execMs: 40 })
  let batchCalls = 0
  let maxIds = 0
  const client = {
    ...base,
    getCommandStatus: async () => { throw new Error('per-command poll') },
    getCommandStatusBatch: async (ids) => { batchCalls++; maxIds = Math.max(maxIds, ids.length); return base.getCommandStatusBatch(ids) }
  }
  const recorders = { acceptRecorder: new LatencyRecorder('a'), execRecorder: new LatencyRecorder('x'), e2eRecorder: new LatencyRecorder('e') }
  const res = await runRoutineActions({ client, deviceIds: ['d-1', 'd-2'], submit: (id) => base.sendCommand(id), ratePerSec: 1000, durationMs: 30, pollMs: 5, statusBatchMax: 4, ...recorders })
  t.is(res.outcomes.SUCCESS, res.attempted)
  t.ok(res.peakAwaiting > 4, `several commands in flight at once (${res.peakAwaiting})`)
  t.ok(maxIds <= 4, 'each call is split to statusBatchMax')
  t.is(res.statusCalls, batchCalls)
  t.ok(res.statusCallsPerSec > 0)
  t.ok(recorders.e2eRecorder.summary().p50Ms >= 40, 'end to end still includes execution')
})

test('runFleetAction: status poll failures are reported, not thrown', async (t) => {
  const base = commandClient({ execMs: 1 })
  const down = { ...base, getCommandStatusBatch: async () => { throw new Error('ERR_MDK_CLIENT_UNAVAILABLE') } }
  const res = await runFleetAction({ client: down, deviceIds: ['d-1', 'd-2'], mode: 'individual', actionType: 'reboot', pollMs: 2, timeoutMs: 20 })
  t.is(res.accepted, 2)
  t.is(res.unsettled, 2)
  t.is(res.allExecutedMs, null)
  t.ok(res.pollErrors > 0)
  t.ok(res.errorCodes.ERR_MDK_CLIENT_UNAVAILABLE > 0)
})

test('runFleetAction: individual and batch reach every device; batches split at batchMax', async (t) => {
  const client = commandClient({ execMs: 5, batchMax: 2 })
  const deviceIds = ['d-1', 'd-2', 'd-3', 'd-4', 'd-5']

  const individual = await runFleetAction({ client, deviceIds, mode: 'individual', actionType: 'setPowerMode', pollMs: 2, timeoutMs: 500 })
  t.is(individual.calls, 5)
  t.is(individual.succeeded, 5)
  t.is(individual.failed, 0)
  t.ok(individual.allExecutedMs >= 5)
  t.is(individual.execMs.p99Ms, 5)

  const batch = await runFleetAction({ client, deviceIds, groups: [['d-1', 'd-2', 'd-3'], ['d-4', 'd-5']], mode: 'batch', actionType: 'setPowerMode', batchMax: 2, pollMs: 2, timeoutMs: 500 })
  t.is(batch.calls, 3, '3 ids split into 2 + 1, plus one call of 2')
  t.is(batch.succeeded, 5)
  t.ok(batch.allExecutedMs != null)

  const tooBig = await runFleetAction({ client, deviceIds, mode: 'batch', actionType: 'setPowerMode', batchMax: 10, pollMs: 2, timeoutMs: 100 })
  t.is(tooBig.accepted, 0, 'the Kernel refuses a batch over its cap')
  t.ok(tooBig.errorCodes.ERR_PAYLOAD_DEVICE_IDS_TOO_MANY > 0)
  t.is(tooBig.allExecutedMs, null)
})

test('runFleetAction: refused, failed and unsettled devices mean not all executed', async (t) => {
  const client = commandClient({ execMs: 1 })
  const res = await runFleetAction({ client, deviceIds: ['d-1', 'refuse-1', 'fail-1', 'stuck-1'], mode: 'individual', actionType: 'reboot', pollMs: 2, timeoutMs: 60 })
  t.is(res.accepted, 3)
  t.is(res.succeeded, 1)
  t.is(res.failed, 3)
  t.is(res.unsettled, 1)
  t.is(res.allExecutedMs, null)
  t.ok(res.errorCodes.ERR_RBAC_DENIED)
  t.ok(res.errorCodes.ERR_DEVICE_SAID_NO)

  const batch = await runFleetAction({ client, deviceIds: ['d-1', 'refuse-1'], mode: 'batch', actionType: 'reboot', pollMs: 2, timeoutMs: 60 })
  t.is(batch.accepted, 1)
  t.ok(batch.errorCodes.ERR_RBAC_DENIED)

  const thrown = await runFleetAction({ client: { ...client, sendCommandBatch: async () => { throw new Error('ERR_MDK_CLIENT_UNAVAILABLE') } }, deviceIds: ['d-1'], mode: 'batch', actionType: 'reboot', pollMs: 2, timeoutMs: 20 })
  t.ok(thrown.errorCodes.ERR_MDK_CLIENT_UNAVAILABLE)
})

test('runCapacityRamp: highest sustainable rate, stops after the first step over the bar', async (t) => {
  // A step absorbs an end-of-step stall of 5% of its length (the offered-rate
  // tolerance), whatever the rate: 1 s steps absorb a shared test run's stalls.
  const fast = await runCapacityRamp({ client: commandClient(), deviceIds: ['d-1'], rates: [50, 100], stepMs: 1000, p99BarMs: 1000, ...CAPACITY_BARS, actionType: 'reboot' })
  t.is(fast.steps.length, 2)
  t.ok(fast.steps.every((s) => s.sustainable))
  t.is(fast.capacityPerSec, 100)
  t.ok(fast.ceilingPerSec > 0)
  t.is(fast.capacityLatency.label, 'capacity-100')

  const slow = await runCapacityRamp({ client: commandClient({ acceptMs: 30 }), deviceIds: ['d-1'], rates: [50, 100, 200], stepMs: 60, cooldownMs: 1, p99BarMs: 10, ...CAPACITY_BARS, actionType: 'reboot' })
  t.is(slow.steps.length, 1, 'stopped after the first unsustainable step')
  t.is(slow.capacityPerSec, 0)
  t.is(slow.capacityLatency.label, 'capacity-50', 'falls back to the first step')

  const refused = await runCapacityRamp({ client: commandClient(), deviceIds: ['refuse-1'], rates: [50], stepMs: 40, p99BarMs: 1000, ...CAPACITY_BARS, actionType: 'reboot' })
  t.absent(refused.steps[0].sustainable, 'rejects make a step unsustainable')
  t.ok(refused.rejected > 0)
  t.ok(refused.errorCodes.ERR_RBAC_DENIED > 0)

  const empty = await runCapacityRamp({ client: commandClient(), deviceIds: ['d-1'], rates: [], stepMs: 10, p99BarMs: 1, ...CAPACITY_BARS, actionType: 'reboot' })
  t.is(empty.capacityLatency, null)
})

test('runCapacityRamp: a step that could not send its commands is not credited with its rate', async (t) => {
  // The first submit blocks the event loop past the end of the step, so the
  // scheduler exits having sent 1 of 5 commands. That one is accepted fast,
  // which used to pass the accepted >= 90% of offered check.
  const base = commandClient()
  let first = true
  const stalls = {
    ...base,
    async sendCommand (id) {
      if (first) { first = false; const until = Date.now() + 80; while (Date.now() < until) { /* block the event loop on purpose */ } }
      return base.sendCommand(id)
    }
  }
  const res = await runCapacityRamp({ client: stalls, deviceIds: ['d-1'], rates: [100], stepMs: 50, p99BarMs: 1000, ...CAPACITY_BARS, actionType: 'reboot' })
  t.is(res.steps[0].targetCount, 5)
  t.ok(res.steps[0].sent < 5)
  t.absent(res.steps[0].offeredReached)
  t.absent(res.steps[0].sustainable)
  t.is(res.capacityPerSec, 0, 'capacity is never a rate the harness did not offer')
})

test('runCapacityRamp: the sustainability bars must be passed in', async (t) => {
  await t.exception(runCapacityRamp({ client: commandClient(), deviceIds: ['d-1'], rates: [50], stepMs: 10, p99BarMs: 1000, actionType: 'reboot' }), /ERR_BENCH_CAPACITY_BARS_REQUIRED/)
})

test('runCapacityRamp: a Kernel that falls behind and drains afterwards is not sustainable', async (t) => {
  // Accepts one command at a time, 15 ms each (about 66/s), against 100/s
  // offered. The backlog stays small enough for p99 to pass the bar and
  // drains after the step, so every command is accepted without error; only
  // the accepts that landed within the send window show the Kernel fell behind.
  const base = commandClient()
  let queue = Promise.resolve()
  const slowKernel = {
    ...base,
    sendCommand (id) {
      const turn = queue.then(() => new Promise((resolve) => setTimeout(resolve, 15))).then(() => base.sendCommand(id))
      queue = turn.catch(() => {})
      return turn
    }
  }
  const res = await runCapacityRamp({ client: slowKernel, deviceIds: ['d-1'], rates: [100], stepMs: 300, p99BarMs: 2000, ...CAPACITY_BARS, actionType: 'reboot' })
  const step = res.steps[0]
  t.is(step.rejected + step.timedOut, 0)
  t.is(step.completed, step.sent, 'every command accepted once the backlog drained')
  t.ok(step.latency.p99Ms <= 2000, 'p99 alone would pass')
  t.ok(step.completedInWindow < step.completed, 'the drain is not counted as in-window accepts')
  t.ok(step.actionsPerSec < CAPACITY_BARS.acceptedMinRatio * step.offeredPerSec, `accepted ${step.actionsPerSec.toFixed(0)}/s against ${step.offeredPerSec.toFixed(0)}/s offered`)
  t.absent(step.sustainable)
  t.is(res.capacityPerSec, 0)
})
