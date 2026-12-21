'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { WorkerRuntime } = require('../..')
const { ACTIONS, MESSAGE_TYPES, PROTOCOL_VERSION } = require('@tetherto/mdk-protocol/actions')

// Each device's config says how it behaves: `mode` 'ok' answers at once,
// 'slow' after `delayMs`, 'hang' never, 'throw' fails; `offline` refuses
// connect so the runtime holds it offline. `calls` counts handler calls in
// the order they start; `load.max` is the most answering devices read at
// once (a hung call never ends, so it is not counted).
const calls = []
const signals = new Map()
const load = { now: 0, max: 0 }
const never = new Promise(() => {})
const behave = (name) => async (ctx, params, { signal }) => {
  calls.push([ctx.deviceId, name])
  signals.set(`${ctx.deviceId}/${name}`, signal)
  if (ctx.device.mode === 'hang') return never
  load.now++
  load.max = Math.max(load.max, load.now)
  try {
    return await read(name, ctx.device)
  } finally {
    load.now--
  }
}
async function read (name, device) {
  const { mode = 'ok', delayMs = 0, hashrate = 100 } = device
  // Each read fails after delayMs, the way a queued request fails behind one
  // that did not get through: no single call times out.
  if (mode === 'failslow') {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    throw new Error('ERR_MINER_UNREACHABLE')
  }
  if (mode === 'throw') throw new Error('ERR_READ_FAILED')
  if (mode === 'thrownull') throw null // eslint-disable-line no-throw-literal
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, delayMs))
  return name === 'stats' ? { hashrate, power: 3000 } : 'mining'
}
const HANDLERS = {
  'telemetry/stats': behave('stats'),
  'telemetry/status': behave('status'),
  'commands/upgrade': async (ctx, params) => {
    await new Promise((resolve) => setTimeout(resolve, params.ms))
    return { upgraded: ctx.deviceId }
  }
}
const plugin = {
  dir: __dirname,
  contract: {
    metadata: { provider: 'tether', deviceFamily: 'miner', brand: 'Sim', modelsSupported: ['SIM'], overview: 'deadline tests' },
    capabilities: {
      telemetry: [
        { name: 'hashrate', type: 'number', handler: 'stats', path: 'hashrate' },
        { name: 'power', type: 'number', handler: 'stats', path: 'power' },
        { name: 'status', type: 'string', handler: 'status' }
      ],
      commands: [{ name: 'upgrade', handler: 'upgrade', params: [{ name: 'ms', type: 'number' }] }]
    }
  },
  loadHandler: (file, { section }) => HANDLERS[`${section}/${path.basename(file)}`],
  connect: async (config) => {
    if (config.offline) throw new Error('ERR_CONNECT_REFUSED')
    return { ...config }
  }
}

function tmpDir (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-deadline-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }), { order: 1 })
  return dir
}

function req (action, payload, deviceId = null) {
  return { id: 'req-1', version: PROTOCOL_VERSION, type: MESSAGE_TYPES.REQUEST, action, sender: 'kernel:kernel:test', target: null, deviceId, timestamp: Date.now(), payload }
}

const pull = (runtime, query, deviceId) => runtime.handleRequest(req(ACTIONS.TELEMETRY_PULL, { query }, deviceId))

async function create (t, devices, opts = {}) {
  calls.length = 0
  load.max = 0
  const runtime = new WorkerRuntime(plugin, { workerId: 'w', devices, config: { telemetryTimeoutMs: 100 }, ...opts })
  await runtime._openContexts()
  t.teardown(() => runtime.stop())
  return runtime
}

async function polling (t, devices, config = {}) {
  const runtime = await create(t, devices, { telemetryStoreDir: tmpDir(t), config: { telemetryTimeoutMs: 100, telemetryPollIntervalMs: 60000, ...config } })
  await runtime._startTelemetry()
  return runtime
}

// Waits out the sweep start() runs, so a test can run its own with
// _pollTelemetry() while the poller (60 s interval) stays armed: a stopped
// poller ends a sweep early.
async function settled (runtime, devices) {
  await until(async () => {
    for (const { deviceId } of devices) if (!(await runtime._telemetry.store.latest(deviceId))) return false
    return true
  }, 'first sweep')
}

async function until (check, label) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`ERR_TEST_TIMEOUT: ${label}`)
}

const dev = (deviceId, config = {}) => ({ deviceId, config })
const TIMEOUT = (id) => ({ error: `ERR_DEVICE_TIMEOUT: ${id}` })

test('telemetryTimeoutMs: default, contract, mdk.yaml override, validation', (t) => {
  t.is(new WorkerRuntime(plugin, { workerId: 'w', devices: [dev('A')] })._telemetryTimeoutMs, 8000)
  const fromContract = { ...plugin, contract: { ...plugin.contract, telemetryTimeoutMs: 20000 } }
  t.is(new WorkerRuntime(fromContract, { workerId: 'w', devices: [dev('A')] })._telemetryTimeoutMs, 20000)
  t.is(new WorkerRuntime(fromContract, { workerId: 'w', devices: [dev('A')], config: { telemetryTimeoutMs: 500 } })._telemetryTimeoutMs, 500)
  for (const bad of [0, -1, 1.5, '8s', null]) {
    t.exception(() => new WorkerRuntime(plugin, { workerId: 'w', devices: [dev('A')], config: { telemetryTimeoutMs: bad } }), /ERR_TELEMETRY_TIMEOUT_INVALID/, String(bad))
  }
})

test('telemetryConcurrency: default 1, contract, mdk.yaml override, validation', (t) => {
  t.is(new WorkerRuntime(plugin, { workerId: 'w', devices: [dev('A')] })._telemetryConcurrency, 1)
  const fromContract = { ...plugin, contract: { ...plugin.contract, telemetryConcurrency: 16 } }
  t.is(new WorkerRuntime(fromContract, { workerId: 'w', devices: [dev('A')] })._telemetryConcurrency, 16)
  t.is(new WorkerRuntime(fromContract, { workerId: 'w', devices: [dev('A')], config: { telemetryConcurrency: 1 } })._telemetryConcurrency, 1)
  t.is(new WorkerRuntime(plugin, { workerId: 'w', devices: [dev('A')], config: { telemetryConcurrency: 64 } })._telemetryConcurrency, 64)
  for (const bad of [0, -1, 1.5, '4', null, 65]) {
    t.exception(() => new WorkerRuntime(plugin, { workerId: 'w', devices: [dev('A')], config: { telemetryConcurrency: bad } }), /ERR_TELEMETRY_CONCURRENCY_INVALID/, String(bad))
  }
})

test('by default a sweep and an all-devices metrics read go device by device, in order', async (t) => {
  const devices = []
  for (let i = 0; i < 6; i++) devices.push(dev(`D-${i}`, { mode: 'slow', delayMs: 10 }))
  const order = devices.map((d) => d.deviceId)
  const runtime = await polling(t, devices)
  await settled(runtime, devices)

  calls.length = 0
  load.max = 0
  await runtime._pollTelemetry()
  t.is(load.max, 1, 'one device read at a time in the sweep')
  t.alike(calls.filter(([, name]) => name === 'stats').map(([id]) => id), order, 'in the configured order')

  calls.length = 0
  load.max = 0
  const res = await pull(runtime, { type: 'metrics' })
  t.is(load.max, 1, 'one device read at a time in the live read')
  t.alike(calls.filter(([, name]) => name === 'stats').map(([id]) => id), order)
  t.alike(res.payload.devices.map((d) => d.deviceId), order)
})

test('with telemetryConcurrency N, N devices are read at once', async (t) => {
  const devices = []
  for (let i = 0; i < 9; i++) devices.push(dev(`D-${i}`, { mode: 'slow', delayMs: 30 }))
  const runtime = await polling(t, devices, { telemetryConcurrency: 3 })
  await settled(runtime, devices)

  load.max = 0
  await runtime._pollTelemetry()
  t.is(load.max, 3, 'sweep')
  load.max = 0
  const res = await pull(runtime, { type: 'metrics' })
  t.is(load.max, 3, 'live read')
  t.alike(res.payload.devices.map((d) => d.deviceId), devices.map((d) => d.deviceId), 'answers keep the configured order')
})

test('by default an all-devices metrics read costs one deadline per dead device', async (t) => {
  const runtime = await create(t, [dev('DEAD-1', { mode: 'hang' }), dev('DEAD-2', { mode: 'hang' }), dev('OK')])
  const started = Date.now()
  const res = await pull(runtime, { type: 'metrics' })
  const elapsed = Date.now() - started
  t.ok(elapsed >= 190 && elapsed < 450, `answered in ${elapsed} ms, two deadlines of 100 ms`)
  t.is(res.payload.devices[2].metrics.hashrate, 100)
})

test('a live metrics read of a device that never answers ends at the deadline with the error and health updated', async (t) => {
  const runtime = await create(t, [dev('DEAD', { mode: 'hang' })])
  const started = Date.now()
  const res = await pull(runtime, { type: 'metrics' }, 'DEAD')
  const elapsed = Date.now() - started

  t.ok(elapsed >= 90 && elapsed < 400, `answered in ${elapsed} ms`)
  t.alike(res.payload.metrics, { hashrate: TIMEOUT('DEAD'), power: TIMEOUT('DEAD'), status: TIMEOUT('DEAD') })
  t.alike(calls, [['DEAD', 'stats']], 'the handlers after the timed-out one are not called')

  const health = await pull(runtime, { type: 'health' }, 'DEAD')
  t.is(health.payload.value.reachable, false)
  t.is(health.payload.value.lastError, 'ERR_DEVICE_TIMEOUT: DEAD')
})

test('the deadline bounds a device read in total, not per handler', async (t) => {
  const runtime = await create(t, [dev('FLAKY', { mode: 'failslow', delayMs: 70 })])
  const started = Date.now()
  const res = await pull(runtime, { type: 'metrics' }, 'FLAKY')
  const elapsed = Date.now() - started

  t.ok(elapsed < 200, `answered in ${elapsed} ms, two handlers of 70 ms against 100 ms`)
  t.alike(res.payload.metrics, { hashrate: { error: 'ERR_MINER_UNREACHABLE' }, power: { error: 'ERR_MINER_UNREACHABLE' }, status: TIMEOUT('FLAKY') })
})

test('a channel read that times out answers the error and marks the device unreachable', async (t) => {
  const runtime = await create(t, [dev('DEAD', { mode: 'hang' }), dev('BAD', { mode: 'throw' })])
  const res = await pull(runtime, { type: 'status' }, 'DEAD')
  t.is(res.payload.error, 'ERR_DEVICE_TIMEOUT: DEAD')
  t.is((await pull(runtime, { type: 'health' }, 'DEAD')).payload.value.reachable, false)

  const failed = await pull(runtime, { type: 'status' }, 'BAD')
  t.is(failed.payload.error, 'ERR_READ_FAILED')
  t.is((await pull(runtime, { type: 'health' }, 'BAD')).payload.value.reachable, null, 'a device that answered with an error is not a timeout')
})

test('a device that answers one handler and runs out of time on the next stays reachable, with the timeout as its last error', async (t) => {
  const runtime = await create(t, [dev('SLOW', { mode: 'slow', delayMs: 70 })])
  const res = await pull(runtime, { type: 'metrics' }, 'SLOW')
  t.alike(res.payload.metrics, { hashrate: 100, power: 3000, status: TIMEOUT('SLOW') }, 'the values it gave are kept')
  const health = (await pull(runtime, { type: 'health' }, 'SLOW')).payload.value
  t.is(health.reachable, true, 'it answered a channel')
  t.ok(health.lastSuccessAt)
  t.is(health.lastError, 'ERR_DEVICE_TIMEOUT: SLOW')
})

test('a handler is told when the runtime stops waiting for it', async (t) => {
  const runtime = await create(t, [dev('SLOW', { mode: 'slow', delayMs: 70 }), dev('DEAD', { mode: 'hang' })])
  await pull(runtime, { type: 'metrics' }, 'SLOW')
  t.is(signals.get('SLOW/stats').aborted, false, 'a result that was taken')
  t.is(signals.get('SLOW/status').aborted, true, 'a result that will be dropped')
  t.is(signals.get('SLOW/status').reason.code, 'ERR_DEVICE_TIMEOUT')

  await pull(runtime, { type: 'status' }, 'DEAD')
  t.is(signals.get('DEAD/status').aborted, true, 'a channel read too')

  const pending = pull(runtime, { type: 'hashrate' }, 'DEAD')
  await until(() => signals.get('DEAD/stats'), 'the read to start')
  const stopped = signals.get('DEAD/stats')
  await runtime.stop()
  await pending
  t.is(stopped.reason.code, 'ERR_WORKER_STOPPING', 'and on stop()')
})

test('a point that cannot be stored fails the sweep only after the devices being read have finished', async (t) => {
  const devices = [dev('A', { mode: 'slow', delayMs: 10 }), dev('B', { mode: 'slow', delayMs: 120 }), dev('C'), dev('D')]
  const runtime = await polling(t, devices, { telemetryTimeoutMs: 1000, telemetryConcurrency: 2 })
  await settled(runtime, devices)
  const put = runtime._telemetry.store.put.bind(runtime._telemetry.store)
  runtime._telemetry.store.put = async (deviceId, ...rest) => {
    if (deviceId === 'A') throw new Error('ERR_STORE_WRITE')
    return put(deviceId, ...rest)
  }
  calls.length = 0
  const before = (await runtime._telemetry.store.latest('B')).ts
  const err = await runtime._pollTelemetry().catch((err) => err)
  t.is(err.message, 'ERR_STORE_WRITE', 'the sweep reports the write error')
  t.ok((await runtime._telemetry.store.latest('B')).ts > before, 'and only once the device read beside it was stored')
  t.alike([...new Set(calls.map(([id]) => id))].sort(), ['A', 'B'], 'no further device was started')
})

test('a handler that throws a non-object fails its own metrics, not the read', async (t) => {
  const runtime = await create(t, [dev('NULL', { mode: 'thrownull' })])
  const res = await pull(runtime, { type: 'metrics' }, 'NULL')
  t.alike(Object.keys(res.payload.metrics).sort(), ['hashrate', 'power', 'status'])
  t.ok(res.payload.metrics.status.error)
  t.ok((await pull(runtime, { type: 'stats' }, 'NULL')).payload.error, 'nor one channel read')
})

test('a slow device that answers inside the deadline is read normally', async (t) => {
  const runtime = await create(t, [dev('SLOW', { mode: 'slow', delayMs: 100 })], { config: { telemetryTimeoutMs: 400 } })
  const res = await pull(runtime, { type: 'metrics' }, 'SLOW')
  t.alike(res.payload.metrics, { hashrate: 100, power: 3000, status: 'mining' })
  t.is((await pull(runtime, { type: 'health' }, 'SLOW')).payload.value.reachable, true)
})

test('with telemetryConcurrency set, an all-devices metrics read with dead devices stays within one deadline', async (t) => {
  const devices = [dev('DEAD-1', { mode: 'hang' }), dev('DEAD-2', { mode: 'hang' }), dev('DEAD-3', { mode: 'hang' })]
  for (let i = 0; i < 20; i++) devices.push(dev(`OK-${i}`, { mode: 'slow', delayMs: 20 }))
  const runtime = await create(t, devices, { config: { telemetryTimeoutMs: 100, telemetryConcurrency: 16 } })

  const started = Date.now()
  const res = await pull(runtime, { type: 'metrics' })
  const elapsed = Date.now() - started

  t.ok(elapsed < 300, `answered in ${elapsed} ms (one deadline is 100 ms)`)
  t.alike(res.payload.devices.map((d) => d.deviceId), devices.map((d) => d.deviceId), 'devices keep their order')
  t.alike(res.payload.devices[0].metrics.hashrate, TIMEOUT('DEAD-1'))
  t.is(res.payload.devices[3].metrics.hashrate, 100)
  t.ok(res.payload.devices.slice(3).every((d) => d.metrics.status === 'mining'))
})

test('every sweep stores a point for every device: timed out, failed and offline ones get error markers', async (t) => {
  const runtime = await polling(t, [dev('OK'), dev('DEAD', { mode: 'hang' }), dev('BAD', { mode: 'throw' }), dev('OFF', { offline: true })], { telemetryPollIntervalMs: 150 })
  // Wait for every device's point, not just DEAD's: the sweep stores each as it
  // finishes, so stopping the poller as soon as DEAD's lands can cut off the
  // devices after it (BAD, OFF) on a slow machine.
  const ids = ['OK', 'DEAD', 'BAD', 'OFF']
  await until(async () => (await Promise.all(ids.map((id) => runtime._telemetry.store.latest(id)))).every((p) => p !== null), 'first sweep')
  await runtime._telemetry.poller.stop()

  const snap = (await pull(runtime, { type: 'snapshot' })).payload
  t.alike(snap.devices.OK.metrics, { hashrate: { value: 100 }, power: { value: 3000 }, status: { value: 'mining' } })
  t.alike(snap.devices.DEAD.metrics, { hashrate: TIMEOUT('DEAD'), power: TIMEOUT('DEAD'), status: TIMEOUT('DEAD') })
  t.alike(snap.devices.BAD.metrics, { hashrate: { error: 'ERR_READ_FAILED' }, power: { error: 'ERR_READ_FAILED' }, status: { error: 'ERR_READ_FAILED' } })
  const unavailable = { error: 'ERR_DEVICE_UNAVAILABLE: OFF' }
  t.alike(snap.devices.OFF.metrics, { hashrate: unavailable, power: unavailable, status: unavailable })
  for (const id of ['DEAD', 'BAD', 'OFF']) t.ok(Number.isInteger(snap.devices[id].ts), `${id} has a timestamped point`)

  const health = async (id) => (await pull(runtime, { type: 'health' }, id)).payload.value
  t.is((await health('DEAD')).lastError, 'ERR_DEVICE_TIMEOUT: DEAD')
  t.is((await health('OFF')).reachable, false)
  t.is((await health('OFF')).lastError, 'ERR_DEVICE_UNAVAILABLE: OFF')

  const agg = (await pull(runtime, { type: 'aggregate', ops: { total: { op: 'sum', src: 'metrics.hashrate' }, n: { op: 'cnt' } } })).payload
  t.alike(agg.ops, { total: 100, n: 1 }, 'only the device with a reading counts')
  t.is(agg.deviceCount, 1)
})

test('a device that stops answering: its error point replaces the last reading in snapshot and aggregate', async (t) => {
  const runtime = await polling(t, [dev('A', { hashrate: 90 }), dev('B', { hashrate: 110 })], { telemetryPollIntervalMs: 150 })
  await until(async () => (await runtime._telemetry.store.latest('B')) !== null, 'first sweep')
  const ops = { total: { op: 'sum', src: 'metrics.hashrate' } }
  t.alike((await pull(runtime, { type: 'aggregate', ops })).payload.ops, { total: 200 })

  runtime._devices.get('B').device.mode = 'hang'
  const before = (await runtime._telemetry.store.latest('B')).ts
  await runtime._pollTelemetry()

  const snap = (await pull(runtime, { type: 'snapshot' }, 'B')).payload.devices.B
  t.ok(snap.ts > before, 'a newer point')
  t.alike(snap.metrics.hashrate, TIMEOUT('B'), 'the error, not the old reading')
  const agg = (await pull(runtime, { type: 'aggregate', ops })).payload
  t.alike(agg.ops, { total: 90 })
  t.is(agg.deviceCount, 1)
})

test('one dead device costs the sweep one poll interval, at the default and with telemetryConcurrency', async (t) => {
  for (const config of [{ telemetryPollIntervalMs: 150 }, { telemetryPollIntervalMs: 150, telemetryConcurrency: 4 }]) {
    const devices = [dev('DEAD', { mode: 'hang' })]
    for (let i = 0; i < 5; i++) devices.push(dev(`OK-${i}`))
    // Timed over the first sweep: later ones skip the dead device, whose read
    // is still running, so only the first pays its deadline.
    const started = Date.now()
    const runtime = await polling(t, devices, config)
    await settled(runtime, devices)
    const took = Date.now() - started
    t.ok(took >= 140 && took < 400, `${JSON.stringify(config)}: first sweep took ${took} ms`)

    const before = (await runtime._telemetry.store.latest('OK-4')).ts
    await runtime._pollTelemetry()
    t.ok((await runtime._telemetry.store.latest('OK-4')).ts > before, 'the devices after the dead one got a new point')
    for (let i = 0; i < 5; i++) t.is((await runtime._telemetry.store.latest(`OK-${i}`)).data.hashrate, 100)
  }
})

test('a sweep stores the readings of a device slower than telemetryTimeoutMs that a live read cuts off', async (t) => {
  const devices = [dev('SLOW', { mode: 'slow', delayMs: 80 })]
  const runtime = await polling(t, devices, { telemetryPollIntervalMs: 60000 })
  await settled(runtime, devices)

  const point = await runtime._telemetry.store.latest('SLOW')
  t.alike(point.data, { hashrate: 100, power: 3000, status: 'mining' }, 'two handlers of 80 ms, inside the poll interval')
  const live = await pull(runtime, { type: 'metrics' }, 'SLOW')
  t.alike(live.payload.metrics.status, TIMEOUT('SLOW'), 'the same 160 ms is past the 100 ms live limit')
})

test('a sweep cuts a hung device at the poll interval', async (t) => {
  const devices = [dev('DEAD', { mode: 'hang' })]
  const started = Date.now()
  const runtime = await polling(t, devices, { telemetryPollIntervalMs: 300 })
  await settled(runtime, devices)
  const took = Date.now() - started
  t.ok(took >= 290 && took < 700, `first sweep stored its point after ${took} ms against a 300 ms interval`)
  t.alike((await runtime._telemetry.store.latest('DEAD')).data.status, TIMEOUT('DEAD'))
})

test('a device whose read never settles is read once, not once per sweep', async (t) => {
  // 'hang' ignores the abort signal, so the read the deadline gave up on is
  // still running when the next sweep comes round. Starting another would
  // stack them for as long as the device stays stuck.
  const devices = [dev('DEAD', { mode: 'hang' }), dev('LIVE')]
  const runtime = await polling(t, devices, { telemetryPollIntervalMs: 200, telemetryConcurrency: 2 })
  await settled(runtime, devices)

  const swept = () => calls.filter(([id, name]) => id === 'LIVE' && name === 'stats').length
  const started = () => calls.filter(([id]) => id === 'DEAD').length
  await until(() => swept() >= 3, 'three sweeps of the answering device')

  t.is(started(), 1, `the hung device was read once over ${swept()} sweeps`)
  t.alike((await runtime._telemetry.store.latest('DEAD')).data.status, TIMEOUT('DEAD'), 'and still gets a timeout point each sweep')
  t.ok(runtime._telemetry.pending.has('DEAD'), 'its abandoned read is still tracked')
  t.absent(runtime._telemetry.pending.has('LIVE'), 'the answering device holds nothing')
})

test('a device read again once its abandoned read settles', async (t) => {
  const devices = [dev('SLOW', { mode: 'slow', delayMs: 400 })]
  const runtime = await polling(t, devices, { telemetryPollIntervalMs: 200, telemetryConcurrency: 2 })
  await settled(runtime, devices)
  await until(() => !runtime._telemetry.pending.has('SLOW'), 'the slow read settled')

  const before = calls.filter(([id]) => id === 'SLOW').length
  await until(() => calls.filter(([id]) => id === 'SLOW').length > before, 'and the device is read again')
  t.pass('a device that comes back is polled again rather than skipped for good')
})

test('a telemetryTimeoutMs longer than the poll interval applies to sweeps and live reads alike', async (t) => {
  const devices = [dev('DEAD', { mode: 'hang' })]
  // The first sweep is the one that pays the deadline; later ones skip a
  // device whose read has not come back. A live read is never skipped.
  let started = Date.now()
  const runtime = await polling(t, devices, { telemetryTimeoutMs: 300, telemetryPollIntervalMs: 100 })
  await settled(runtime, devices)
  t.ok(Date.now() - started >= 290, `sweep took ${Date.now() - started} ms`)
  started = Date.now()
  await pull(runtime, { type: 'metrics' }, 'DEAD')
  const took = Date.now() - started
  t.ok(took >= 290 && took < 600, `live read took ${took} ms`)
})

test('stop() abandons a sweep waiting on a device instead of waiting for it', async (t) => {
  const runtime = await polling(t, [dev('DEAD', { mode: 'hang' })], { telemetryTimeoutMs: 60000 })
  await until(() => calls.length > 0, 'sweep started')

  const started = Date.now()
  await runtime.stop()
  t.ok(Date.now() - started < 1000, `stopped in ${Date.now() - started} ms`)
})

test('a read that arrives after stop() began is refused at once, not left to the deadline', async (t) => {
  const runtime = await create(t, [dev('DEAD', { mode: 'hang' })], { config: { telemetryTimeoutMs: 60000 } })
  await runtime.stop()
  const started = Date.now()
  const res = await pull(runtime, { type: 'metrics' }, 'DEAD')
  t.ok(Date.now() - started < 100, `answered in ${Date.now() - started} ms`)
  t.is(res.payload.metrics.hashrate.error, 'ERR_WORKER_STOPPING')
})

test('an abandoned call leaves no unhandled rejection and no timer behind', async (t) => {
  const rejections = []
  const onRejection = (err) => rejections.push(err)
  process.on('unhandledRejection', onRejection)
  t.teardown(() => process.off('unhandledRejection', onRejection))

  let fail
  HANDLERS['telemetry/late'] = () => new Promise((resolve, reject) => { fail = reject })
  t.teardown(() => { delete HANDLERS['telemetry/late'] })
  const late = { ...plugin, contract: { ...plugin.contract, capabilities: { telemetry: [{ name: 'late', type: 'number', handler: 'late' }] } } }
  const runtime = new WorkerRuntime(late, { workerId: 'w', devices: [dev('A')], config: { telemetryTimeoutMs: 50 } })
  await runtime._openContexts()

  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
  const before = timers()
  const res = await pull(runtime, { type: 'late' }, 'A')
  t.is(res.payload.error, 'ERR_DEVICE_TIMEOUT: A')
  fail(new Error('ERR_TOO_LATE'))
  await new Promise((resolve) => setImmediate(resolve))
  t.is(rejections.length, 0)
  t.ok(timers() <= before, 'the deadline timer is cleared')
})

test('commands are not cut off by the telemetry deadline', async (t) => {
  const runtime = await create(t, [dev('A')])
  const res = await runtime.handleRequest(req(ACTIONS.COMMAND_REQUEST, { commandId: 'c1', command: 'upgrade', params: { ms: 250 } }, 'A'))
  t.is(res.payload.status, 'SUCCESS')
  t.alike(res.payload.result, { upgraded: 'A' })
})
