'use strict'

// The `unit` a /site/history response carries is what a caller reading the API
// directly has to go on — the example's own UI never reads it, so a wrong label
// is invisible from the browser. These lock each metric's unit to the series the
// branch actually returns, in both the empty and the populated case.
//
// The pool metric is the one that was wrong: pool stats-history values are H/s,
// the unit f2pool's in-repo contract and the installed Ocean and SpiderPool
// contracts all declare, and the route passes them through unconverted.

const test = require('brittle')
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const exampleDir = path.join(__dirname, '..', '..')

// The controllers read config/site.deploy.json at load — seed local config
// from the *.example files first (no-op when it already exists).
execFileSync('node', [path.join(exampleDir, 'deploy', 'setup-config.js')])

const controller = require('../../backend/gateway-plugins/site/controllers/history')

// QA read this off a running site and called it TH/s because the route said so.
// It is H/s: about 786 TH/s, a plausible pool-side total for the example.
const POOL_HASHRATE_HS = 785642000000000
const TS = 1763500000000
const MINUTE = 60000

const POOL_WORKER = { workerId: 'f2pool-worker', deviceFamily: 'minerpool', deviceIds: ['POOL-1'] }
const MINER_WORKER = { workerId: 'whatsminer-worker', deviceFamily: 'miner', deviceIds: ['M-1'] }
const METER_WORKER = { workerId: 'abb-worker', deviceFamily: 'power-meter', deviceIds: ['PM-1'] }
const SENSOR_WORKER = { workerId: 'seneca-worker', deviceFamily: 'sensor', deviceIds: ['S-1'] }

const noDevices = { listWorkers: async () => ({ workers: [] }) }

// One worker, one device, answering the tail-log pull with `snap` from inside
// the range asked for, as a Worker's tail-log read does.
const withThing = (worker, deviceId, stats, info = {}) => ({
  listWorkers: async () => ({ workers: [worker] }),
  pullWorkerQuery: async () => ({
    workers: { [worker.workerId]: { things: [{ id: deviceId, info, last: { snap: { stats } } }] } }
  }),
  pullTelemetry: async (id, query) => ({ logs: [{ ts: Math.floor(query.end / MINUTE) * MINUTE, snap: { stats } }] })
})

// A pool worker serving its persisted stats series as ext_data 'stats-history'.
const withPoolHistory = (hashrate) => ({
  listWorkers: async () => ({ workers: [POOL_WORKER] }),
  pullTelemetry: async (deviceId, query) => (
    query.type === 'ext_data' && query.key === 'stats-history'
      ? { extData: [{ ts: TS, stats: [{ hashrate }] }] }
      : null
  )
})

const history = (metric, mdkClient) => controller({ query: { metric } }, { mdkClient })

// [metric, unit, a client with devices, a client without]
const METRICS = [
  ['hashrate', 'H/s', withPoolHistory(POOL_HASHRATE_HS), noDevices],
  ['site-hashrate', 'MH/s', withThing(MINER_WORKER, 'M-1', { hashrate_mhs: { t_5m: 110000 } }), noDevices],
  ['power', 'W', withThing(METER_WORKER, 'PM-1', { power_w: 4200 }, { pos: 'site' }), noDevices],
  ['temperature', '°C', withThing(SENSOR_WORKER, 'S-1', { temp_c: 31.5 }), noDevices]
]

test('history units - every metric labels both its branches the same', async (t) => {
  for (const [metric, unit, populated, empty] of METRICS) {
    const withData = await history(metric, populated)
    t.is(withData.unit, unit, `${metric} populated`)
    t.ok(withData.log.length, `${metric} returns a series to label`)

    const withNone = await history(metric, empty)
    t.is(withNone.unit, unit, `${metric} empty`)
    t.is(withNone.log.length, 0, `${metric} empty log`)
  }
})

test('history units - pool hashrate is the contracts\' H/s, passed through unconverted', async (t) => {
  const res = await history('hashrate', withPoolHistory(POOL_HASHRATE_HS))

  t.is(res.unit, 'H/s')
  // Unconverted: the value the pool worker stored is the value the route returns.
  // A TH/s label would mean this number is 7.9e14 TH/s, ~6 orders past the planet.
  t.is(res.log[0].value, POOL_HASHRATE_HS)
})

test('history units - a metric the route does not serve is refused, inherited names included', async (t) => {
  // The unit table doubles as the metric list. Were it an object looked up
  // without a guard, anything Object.prototype answers to would pass as a
  // known metric and fall through to the hashrate branch.
  for (const metric of ['nope', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    await t.exception(history(metric, noDevices), /ERR_UNKNOWN_METRIC/, metric)
  }
})

test('history units - pool hashrate sums the pools in the series own unit', async (t) => {
  const twoPools = {
    listWorkers: async () => ({
      workers: [POOL_WORKER, { workerId: 'ocean-pool-worker', deviceFamily: 'minerpool', deviceIds: ['POOL-2'] }]
    }),
    pullTelemetry: async (deviceId, query) => (
      query.type === 'ext_data' && query.key === 'stats-history'
        ? { extData: [{ ts: TS, stats: [{ hashrate: POOL_HASHRATE_HS }] }] }
        : null
    )
  }

  const res = await history('hashrate', twoPools)

  t.is(res.unit, 'H/s')
  t.is(res.log[0].value, POOL_HASHRATE_HS * 2, 'both pools summed, neither rescaled')
})

// A contract power meter Worker (SATEC on WorkerRuntimeV2) keeps no thing-5m
// tail-log: it polls its devices into a telemetry store, which the route reads
// with a snapshot query addressed to each meter.
const T0 = Math.floor(TS / MINUTE) * MINUTE

const forbidden = () => Object.assign(new Error('ERR_KERNEL_ACTION_FORBIDDEN'), { code: 'ERR_KERNEL_ACTION_FORBIDDEN' })

// `readable` limits the caller to some meters: the Worker-scoped list is then
// refused and loadSite resolves the readable meters one by one.
function contractMeterSite (meters, seriesByDevice, { readable } = {}) {
  const workers = [...new Set(meters.map((m) => m.workerId))].map((workerId) => ({
    workerId,
    state: 'READY',
    deviceFamily: 'power-meter',
    deviceIds: meters.filter((m) => m.workerId === workerId).map((m) => m.deviceId)
  }))
  const mayRead = (deviceId) => !readable || readable.includes(deviceId)
  const snapshots = []
  return {
    snapshots,
    client: {
      listWorkers: async () => ({ workers }),
      getCapabilities: async (deviceId) => {
        if (!mayRead(deviceId)) throw forbidden()
        return { capabilities: { telemetry: [] } }
      },
      pullWorkerQuery: async ({ workers: [workerId] }) => {
        const { deviceIds } = workers.find((w) => w.workerId === workerId)
        if (!deviceIds.every(mayRead)) throw forbidden()
        return { workers: { [workerId]: { devices: deviceIds.map((deviceId) => ({ deviceId, status: 'online' })) } } }
      },
      pullTelemetry: async (deviceId, query) => {
        if (!mayRead(deviceId)) throw forbidden()
        if (query.type === 'snap') return { name: 'snap', value: { stats: { power_w: 1 } } }
        if (query.type === 'snapshot') {
          snapshots.push({ deviceId, query })
          return { devices: { [deviceId]: { metrics: { active_power: { points: seriesByDevice[deviceId] } } } } }
        }
        throw new Error(`unexpected pull ${deviceId} ${query.type}: a contract meter has no tail-log`)
      }
    }
  }
}

test('history - a contract power meter charts its stored active_power on the minute grid', async (t) => {
  // What the store answers for granularity '1m': the reading nearest each mark,
  // oldest first, a few seconds either side of it.
  const { client, snapshots } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], {
    'SATEC-001': [
      { ts: T0 + 2000, value: 1200 },
      { ts: T0 + MINUTE - 3000, value: 1210 },
      { ts: T0 + 2 * MINUTE + 1000, error: 'ERR_METER_UNREACHABLE' },
      { ts: T0 + 3 * MINUTE + 4000, value: 1250 }
    ]
  })

  const res = await controller({ query: { metric: 'power', deviceId: 'SATEC-001', start: T0 + 20000, end: T0 + 4 * MINUTE } }, { mdkClient: client })

  t.alike(snapshots, [{
    deviceId: 'SATEC-001',
    query: { type: 'snapshot', metrics: ['active_power'], from: T0, to: T0 + 4 * MINUTE, granularity: '1m' }
  }], 'one ranged snapshot of active_power, addressed to the meter, sampled from a whole minute')
  t.is(res.unit, 'W')
  t.is(res.deviceId, 'SATEC-001')
  t.alike(res.log, [
    // T0's reading was sampled from the whole minute but lies before `start`: left out.
    { ts: T0 + MINUTE, value: 1210 }, // 3 s before the mark is that mark's reading
    { ts: T0 + 3 * MINUTE, value: 1250 } // the failed reading is a gap, not a zero
  ])
})

test('history - the power series keeps to the requested range', async (t) => {
  // A reading 5 s before end rounds to the mark 20 s after it.
  const end = T0 + 2 * MINUTE + 40000
  const { client } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], {
    'SATEC-001': [{ ts: T0 + MINUTE, value: 900 }, { ts: end - 5000, value: 950 }]
  })

  const res = await controller({ query: { metric: 'power', deviceId: 'SATEC-001', start: T0 + 30000, end } }, { mdkClient: client })

  t.alike(res.log, [{ ts: T0 + MINUTE, value: 900 }])
})

test('history - the site power total drops a meter that stopped reporting', async (t) => {
  const marks = (from, to, value) => Array.from({ length: to - from + 1 }, (_, i) => ({ ts: T0 + (from + i) * MINUTE, value }))
  const { client } = contractMeterSite([
    { workerId: 'satec-a', deviceId: 'PM-A' },
    { workerId: 'satec-b', deviceId: 'PM-B' }
  ], {
    'PM-A': marks(0, 20, 1000),
    'PM-B': marks(0, 2, 500) // its last reading is at minute 2
  })

  const res = await controller({ query: { metric: 'power', start: T0, end: T0 + 20 * MINUTE } }, { mdkClient: client })
  const at = (m) => res.log.find((p) => p.ts === T0 + m * MINUTE).value

  t.is(at(2), 1500)
  t.is(at(12), 1500, 'carried for 10 minutes past its last reading')
  t.is(at(13), 1000, 'then left out of the total')
  t.is(at(20), 1000)
})

test('history - a meter\'s reading nearest each mark wins, whatever order the readings come in', async (t) => {
  // Several readings round to one mark: the nearest one is the mark's value,
  // the later one on a tie, both oldest-first and newest-first.
  const points = [
    { ts: T0 - 20000, value: 100 },
    { ts: T0 - 5000, value: 200 },
    { ts: T0 + 5000, value: 300 },
    { ts: T0 + 25000, value: 400 }
  ]
  for (const order of [points, [...points].reverse()]) {
    const { client } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], { 'SATEC-001': order })
    const res = await controller({ query: { metric: 'power', deviceId: 'SATEC-001', start: T0 - MINUTE, end: T0 + MINUTE } }, { mdkClient: client })
    t.alike(res.log, [{ ts: T0, value: 300 }])
  }
})

test('history - the site power total carries a meter across a minute it has no reading for', async (t) => {
  const { client } = contractMeterSite([
    { workerId: 'satec-a', deviceId: 'PM-A' },
    { workerId: 'satec-b', deviceId: 'PM-B' }
  ], {
    // Polled on its own clock, and its poll at the second mark failed.
    'PM-A': [{ ts: T0 + 1000, value: 1000 }, { ts: T0 + MINUTE + 1000, error: 'ERR_METER_UNREACHABLE' }, { ts: T0 + 2 * MINUTE + 1000, value: 1100 }],
    'PM-B': [{ ts: T0 - 4000, value: 500 }, { ts: T0 + MINUTE - 4000, value: 600 }, { ts: T0 + 2 * MINUTE - 4000, value: 700 }]
  })

  const total = await controller({ query: { metric: 'power', start: T0, end: T0 + 3 * MINUTE } }, { mdkClient: client })
  t.is(total.deviceId, 'site-aggregate')
  t.alike(total.log, [
    { ts: T0, value: 1500 },
    { ts: T0 + MINUTE, value: 1600 }, // PM-A at its last reading, not 0 W
    { ts: T0 + 2 * MINUTE, value: 1800 }
  ])

  const one = await controller({ query: { metric: 'power', deviceId: 'PM-A', start: T0, end: T0 + 3 * MINUTE } }, { mdkClient: client })
  t.alike(one.log, [{ ts: T0, value: 1000 }, { ts: T0 + 2 * MINUTE, value: 1100 }], 'the meter\'s own chart keeps the gap')
})

test('history - a caller allowed only some of a Worker\'s meters still charts theirs', async (t) => {
  // A Worker-wide read is checked against every meter the Worker owns, so it
  // would refuse this caller; the per-meter snapshot is checked per meter.
  const { client, snapshots } = contractMeterSite([
    { workerId: 'satec-powermeter-worker', deviceId: 'PM-1' },
    { workerId: 'satec-powermeter-worker', deviceId: 'PM-2' }
  ], {
    'PM-1': [{ ts: T0 + 1000, value: 900 }],
    'PM-2': [{ ts: T0 + 1000, value: 4000 }]
  }, { readable: ['PM-1'] })

  const res = await controller({ query: { metric: 'power', start: T0, end: T0 + MINUTE } }, { mdkClient: client })

  t.alike(snapshots.map((s) => s.deviceId), ['PM-1'], 'only the readable meter is read')
  t.alike(res.log, [{ ts: T0, value: 900 }])
})

test('history - a meter whose Worker cannot answer the snapshot charts nothing, without failing', async (t) => {
  const { client } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], {})
  client.pullTelemetry = async (deviceId, query) => query.type === 'snap'
    ? { name: 'snap', value: { stats: { power_w: 1 } } }
    : { error: 'ERR_TELEMETRY_STORE_DISABLED: snapshot' }

  const res = await controller({ query: { metric: 'power' } }, { mdkClient: client })

  t.alike(res.log, [])
})

test('history - a site with stored and tail-log meters sums both into one total a minute', async (t) => {
  // As real Workers answer: the store every minute, oldest first; a tail-log
  // entry every 5 minutes (storeSnapItvMs), newest first.
  const client = {
    listWorkers: async () => ({
      workers: [
        { workerId: 'satec-powermeter-worker', state: 'READY', deviceFamily: 'power-meter', deviceIds: ['SATEC-001'] },
        { workerId: 'abb-worker', state: 'READY', deviceFamily: 'power-meter', deviceIds: ['PM-1'] }
      ]
    }),
    pullWorkerQuery: async ({ workers: [workerId] }) => workerId === 'abb-worker'
      ? { workers: { [workerId]: { things: [{ id: 'PM-1', info: { pos: 'site' }, last: { snap: { stats: { power_w: 1 } } } }] } } }
      : { workers: { [workerId]: { devices: [{ deviceId: 'SATEC-001', status: 'online' }] } } },
    pullTelemetry: async (deviceId, query) => {
      if (deviceId === 'SATEC-001' && query.type === 'snap') return { name: 'snap', value: { stats: { power_w: 1 } } }
      if (deviceId === 'SATEC-001' && query.type === 'snapshot') {
        const points = [0, 1, 2, 3, 4, 5, 6].map((m) => ({ ts: T0 + m * MINUTE + 2000, value: 1000 + m }))
        return { devices: { 'SATEC-001': { metrics: { active_power: { points } } } } }
      }
      if (deviceId === 'PM-1' && query.type === 'logs') {
        return { logs: [{ ts: T0 + 5 * MINUTE + 5000, snap: { stats: { power_w: 450 } } }, { ts: T0 + 5000, snap: { stats: { power_w: 400 } } }] }
      }
      throw new Error(`unexpected pull ${deviceId} ${query.type}`)
    }
  }

  const res = await controller({ query: { metric: 'power', start: T0, end: T0 + 7 * MINUTE } }, { mdkClient: client })

  t.alike(res.log, [
    { ts: T0, value: 1400 },
    { ts: T0 + MINUTE, value: 1401 }, // the tail-log meter at its last entry
    { ts: T0 + 2 * MINUTE, value: 1402 },
    { ts: T0 + 3 * MINUTE, value: 1403 },
    { ts: T0 + 4 * MINUTE, value: 1404 },
    { ts: T0 + 5 * MINUTE, value: 1455 },
    { ts: T0 + 6 * MINUTE, value: 1456 }
  ])
})

test('history - a reading with no usable value is a gap, not 0 W', async (t) => {
  const { client } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], {
    'SATEC-001': [
      { ts: T0, value: 1200 },
      { ts: T0 + MINUTE, value: null },
      { ts: T0 + 2 * MINUTE },
      { ts: T0 + 3 * MINUTE, value: 'n/a' },
      { ts: T0 + 4 * MINUTE, value: 1250 }
    ]
  })

  const res = await controller({ query: { metric: 'power', deviceId: 'SATEC-001', start: T0, end: T0 + 5 * MINUTE } }, { mdkClient: client })

  t.alike(res.log, [{ ts: T0, value: 1200 }, { ts: T0 + 4 * MINUTE, value: 1250 }])
})

test('history - a meter whose pull fails charts nothing instead of failing the route', async (t) => {
  // A Worker gone down between loadSite and the history read: the pull rejects.
  const { client } = contractMeterSite([
    { workerId: 'satec-a', deviceId: 'PM-A' },
    { workerId: 'satec-b', deviceId: 'PM-B' }
  ], { 'PM-A': [{ ts: T0, value: 1000 }] })
  const pull = client.pullTelemetry
  client.pullTelemetry = async (deviceId, query) => {
    if (deviceId === 'PM-B' && query.type === 'snapshot') throw new Error('ERR_MDK_CLIENT_UNAVAILABLE')
    return pull(deviceId, query)
  }

  const res = await controller({ query: { metric: 'power', start: T0, end: T0 + MINUTE } }, { mdkClient: client })

  t.alike(res.log, [{ ts: T0, value: 1000 }])
})

test('history - a numeric string counts, null and empty are gaps', async (t) => {
  const { client } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], {
    'SATEC-001': [
      { ts: T0, value: '400' },
      { ts: T0 + MINUTE, value: null },
      { ts: T0 + 2 * MINUTE, value: '' },
      { ts: T0 + 3 * MINUTE, value: ' 450 ' }
    ]
  })

  const res = await controller({ query: { metric: 'power', deviceId: 'SATEC-001', start: T0, end: T0 + 4 * MINUTE } }, { mdkClient: client })

  t.alike(res.log, [{ ts: T0, value: 400 }, { ts: T0 + 3 * MINUTE, value: 450 }])
})

test('history - the site hashrate total uses the same grid and carry as power', async (t) => {
  // Two miners' tail-logs, newest first, written on their own clocks; one
  // miner's snap at the second mark has no hashrate.
  const logs = {
    'M-1': [
      { ts: T0 + 2 * MINUTE + 4000, snap: { stats: { hashrate_mhs: { t_5m: 120 } } } },
      { ts: T0 + MINUTE + 4000, snap: { stats: {} } },
      { ts: T0 + 4000, snap: { stats: { hashrate_mhs: { t_5m: 100 } } } }
    ],
    'M-2': [
      { ts: T0 + 2 * MINUTE - 9000, snap: { stats: { hashrate_mhs: { avg: 60 } } } },
      { ts: T0 + MINUTE - 9000, snap: { stats: { hashrate_mhs: { avg: 55 } } } },
      { ts: T0 - 9000, snap: { stats: { hashrate_mhs: { avg: 50 } } } }
    ]
  }
  const client = {
    listWorkers: async () => ({ workers: [{ workerId: 'whatsminer-worker', state: 'READY', deviceFamily: 'miner', deviceIds: ['M-1', 'M-2'] }] }),
    pullWorkerQuery: async () => ({ workers: { 'whatsminer-worker': { things: [{ id: 'M-1', info: {} }, { id: 'M-2', info: {} }] } } }),
    pullTelemetry: async (deviceId, query) => {
      if (deviceId === 'M-2') throw new Error('unexpected') // stands in for a pull that rejects
      return { logs: logs[deviceId] }
    }
  }

  const res = await controller({ query: { metric: 'site-hashrate', start: T0, end: T0 + 3 * MINUTE } }, { mdkClient: client })
  t.is(res.unit, 'MH/s')
  t.alike(res.log, [{ ts: T0, value: 100 }, { ts: T0 + 2 * MINUTE, value: 120 }], 'M-2\'s failed pull leaves it out; alone, M-1 keeps its own gap')

  client.pullTelemetry = async (deviceId) => ({ logs: logs[deviceId] })
  const both = await controller({ query: { metric: 'site-hashrate', start: T0, end: T0 + 3 * MINUTE } }, { mdkClient: client })
  t.alike(both.log, [{ ts: T0, value: 150 }, { ts: T0 + MINUTE, value: 155 }, { ts: T0 + 2 * MINUTE, value: 180 }])
})

test('history - a device logged offline counts 0 at once, not its last reading', async (t) => {
  // The Worker's offline snap for an unreachable device: no readings at all.
  const offline = { success: false, stats: { status: 'offline' } }
  const logs = {
    'M-1': [0, 1, 2, 3].map((m) => ({ ts: T0 + m * MINUTE, snap: { stats: { hashrate_mhs: { t_5m: 100 } } } })).reverse(),
    'M-2': [
      { ts: T0 + 3 * MINUTE, snap: offline },
      { ts: T0 + 2 * MINUTE, snap: offline },
      { ts: T0 + MINUTE, snap: { stats: { hashrate_mhs: { t_5m: 50 } } } },
      { ts: T0, snap: { stats: { hashrate_mhs: { t_5m: 50 } } } }
    ]
  }
  const client = {
    listWorkers: async () => ({ workers: [{ workerId: 'whatsminer-worker', state: 'READY', deviceFamily: 'miner', deviceIds: ['M-1', 'M-2'] }] }),
    pullWorkerQuery: async () => ({ workers: { 'whatsminer-worker': { things: [{ id: 'M-1', info: {} }, { id: 'M-2', info: {} }] } } }),
    pullTelemetry: async (deviceId) => ({ logs: logs[deviceId] })
  }

  const res = await controller({ query: { metric: 'site-hashrate', start: T0, end: T0 + 3 * MINUTE } }, { mdkClient: client })

  t.alike(res.log.map((p) => p.value), [150, 150, 100, 100])
})

test('history - a refused pull fails the route rather than charting nothing', async (t) => {
  // A token that expired mid-request: the caller must see the refusal and sign in again.
  for (const code of ['ERR_KERNEL_TOKEN_INVALID', 'ERR_KERNEL_ACTION_FORBIDDEN']) {
    const { client } = contractMeterSite([{ workerId: 'satec-powermeter-worker', deviceId: 'SATEC-001' }], {})
    const pull = client.pullTelemetry
    client.pullTelemetry = async (deviceId, query) => {
      if (query.type === 'snapshot') throw Object.assign(new Error(code), { code })
      return pull(deviceId, query)
    }
    await t.exception(controller({ query: { metric: 'power' } }, { mdkClient: client }), new RegExp(code), code)
  }
})
