'use strict'

const test = require('brittle')
const overview = require('../../backend/gateway-plugins/site/controllers/overview')

// A Bitdeer container reporting two PDUs, and a miner Worker whose miners sit in
// that container, in a container with no container Worker, and nowhere. Where a
// miner sits is the metadata its Worker declared, read back from the Kernel.
const CONTAINER = {
  id: 'bd-1',
  code: 'BD-1',
  info: { container: 'bitdeer-4a' },
  last: {
    snap: {
      stats: {
        status: 'running',
        container_specific: {
          pdu_data: [
            { pdu: '1-1', power_w: 3000, current_a: 13, sockets: [{ socket: 'a1', enabled: true, power_w: 3000, current_a: 13 }, { socket: 'a2', enabled: false, power_w: 0, current_a: 0 }] },
            { pdu: '1-2', power_w: 0, current_a: 0, sockets: [], offline: true }
          ]
        }
      }
    }
  }
}

const MINERS = ['m1', 'm2', 'm3', 'r1', 'loose']
  .map((id) => ({ id, code: id.toUpperCase(), info: {}, last: { snap: { stats: { status: 'mining' } } } }))

const METADATA = [
  { deviceId: 'm1', metadata: { container: 'bitdeer-4a', pdu: '1-1', socket: 'a1' } },
  { deviceId: 'm2', metadata: { container: 'bitdeer-4a', pdu: '1-2', socket: 'c4' } },
  { deviceId: 'm3', metadata: { container: 'bitdeer-4a', socket: '7' } },
  { deviceId: 'r1', metadata: { container: 'rack-1', pdu: 'p2', socket: '3' } }
]

function fakeClient ({ queryDevices } = {}) {
  const workers = [
    // The Kernel puts deviceFamily on the worker.list row, so loadSite no longer
    // asks each Worker for its contract to classify it.
    { workerId: 'worker-bitdeer', state: 'READY', healthState: 'HEALTHY', deviceIds: ['bd-1'], deviceFamily: 'container', family: 'container', things: [CONTAINER] },
    { workerId: 'worker-miners', state: 'READY', healthState: 'HEALTHY', deviceIds: MINERS.map((m) => m.id), deviceFamily: 'miner', family: 'miner', things: MINERS }
  ]
  const byAnchor = new Map(workers.map((w) => [w.deviceIds[0], w]))
  const queries = []
  return {
    queries,
    queryDevices: queryDevices || (async (req) => {
      queries.push(req)
      return { devices: METADATA }
    }),
    listWorkers: async () => ({ workers }),
    getCapabilities: async () => ({}),
    // loadSite lists a Worker's things in one Worker-scoped call, not per device.
    pullWorkerQuery: async ({ workers: ids }) => ({
      workers: Object.fromEntries(ids.map((id) => {
        const w = workers.find((x) => x.workerId === id)
        if (!w) throw new Error(`unexpected worker query for ${id}`)
        return [id, { things: w.things }]
      }))
    }),
    pullTelemetry: async (deviceId, query) => {
      const w = byAnchor.get(deviceId)
      if (!w) throw new Error(`unexpected pull for ${deviceId}`)
      if (query.type === 'config') return { config: { contract: { deviceFamily: w.family } } }
      if (query.type === 'count') return { count: w.things.length }
      if (query.type === 'list') return { things: w.things }
      return null
    }
  }
}

test('overview - a container carries its PDU → socket → miner layout', async (t) => {
  const mdkClient = fakeClient()
  const res = await overview({}, { mdkClient })
  t.alike(mdkClient.queries, [{ query: { 'metadata.container': { $exists: true } }, fields: { metadata: 1 } }],
    'one Kernel query for every miner placement')
  const byId = new Map(res.containers.map((c) => [c.id, c]))

  t.alike(byId.get('bitdeer-4a').layout, {
    pdus: [
      {
        pdu: '1-1',
        reported: true,
        offline: false,
        powerW: 3000,
        sockets: [
          { socket: 'a1', pos: '1-1_a1', minerId: 'm1', reported: true, enabled: true, powerW: 3000 },
          { socket: 'a2', pos: '1-1_a2', minerId: null, reported: true, enabled: false, powerW: 0 }
        ]
      },
      {
        pdu: '1-2',
        reported: true,
        offline: true,
        powerW: 0,
        sockets: [{ socket: 'c4', pos: '1-2_c4', minerId: 'm2', reported: false, enabled: null, powerW: null }]
      }
    ],
    unplaced: [{ minerId: 'm3', pos: '7', reason: 'no_pdu' }]
  }, 'reported sockets carry their miner; the offline PDU keeps its miner; a socket with no PDU is unplaced')

  t.alike(byId.get('rack-1').layout, {
    pdus: [{
      pdu: 'p2',
      reported: false,
      offline: false,
      powerW: null,
      sockets: [{ socket: '3', pos: 'p2_3', minerId: 'r1', reported: false, enabled: null, powerW: null }]
    }],
    unplaced: []
  }, 'a container no Worker reports gets its PDUs from its miners')

  t.alike(byId.get('loose').layout, { pdus: [], unplaced: [{ minerId: 'loose', pos: null, reason: 'no_pos' }] },
    'a miner with no container still appears, unplaced, in the container named after it')

  t.alike(Object.fromEntries(res.miners.map((m) => [m.deviceId, [m.pdu, m.socket]])), {
    m1: ['1-1', 'a1'],
    m2: ['1-2', 'c4'],
    m3: [null, null],
    r1: ['p2', '3'],
    loose: [null, null]
  }, 'each miner carries the PDU and socket its layout places it on')
})

test('overview - without Kernel metadata every miner falls back to its Worker container, unplaced', async (t) => {
  const mdkClient = fakeClient({ queryDevices: async () => { throw new Error('ERR_UNKNOWN_ACTION: device.query') } })
  const res = await overview({}, { mdkClient })

  t.alike(res.containers.map((c) => [c.id, c.layout.pdus.length, c.minerCount]), [
    ['bitdeer-4a', 2, 0], ['loose', 0, 1], ['m1', 0, 1], ['m2', 0, 1], ['m3', 0, 1], ['r1', 0, 1]
  ], 'each miner is its own container, as a thing with no container label is')
  t.ok(res.miners.every((m) => m.pdu === null && m.socket === null))
})
