'use strict'

// The Kernel checks a Worker-scoped read against every device the Worker owns,
// so a hosting client holding `devices: read` on one miner of a shared Worker
// is refused the whole `pullWorkerQuery`. The overview must still show the
// miner they may read, rather than dropping the Worker and its devices.

const test = require('brittle')
const overview = require('../../backend/gateway-plugins/site/controllers/overview')

const MINE = 'miner-mine'
const THEIRS = 'miner-theirs'

// The code loadSite's isForbidden recognises: the Kernel refusing the caller.
const forbidden = () => Object.assign(new Error('ERR_KERNEL_ACTION_FORBIDDEN: devices read'), { code: 'ERR_KERNEL_ACTION_FORBIDDEN' })

function fakeClient ({ refuseWorkerQuery = true } = {}) {
  const workers = [{
    workerId: 'shared-miners',
    state: 'READY',
    healthState: 'HEALTHY',
    deviceIds: [MINE, THEIRS],
    deviceFamily: 'miner'
  }]
  return {
    listWorkers: async () => ({ workers }),
    queryDevices: async () => ({ devices: [] }),
    // Only one of the Worker's two devices is readable by this caller.
    getCapabilities: async (deviceId) => {
      if (deviceId === THEIRS) throw forbidden()
      return { capabilities: { telemetry: [{ name: 'hashrate_rt' }] } }
    },
    pullWorkerQuery: async () => {
      if (refuseWorkerQuery) throw forbidden()
      return { workers: { 'shared-miners': { things: [{ id: MINE }, { id: THEIRS }] } } }
    },
    pullTelemetry: async (deviceId) => {
      if (deviceId === THEIRS) throw forbidden()
      return { metrics: { hashrate_rt: 100 } }
    }
  }
}

test('overview - a caller permitted on part of a Worker still sees that part', async (t) => {
  const res = await overview({}, { mdkClient: fakeClient() })
  const seen = JSON.stringify(res)
  t.ok(seen.includes(MINE), 'the device this caller may read is in the overview')
  t.absent(seen.includes(THEIRS), 'the one they may not read is not')
  t.is(res.containers.reduce((n, c) => n + (c.minerCount || 0), 0), 1, 'counted once')
  t.absent((res.unavailable || []).some((u) => u.workerId === 'shared-miners'),
    'a permission boundary is not reported as an outage')
})

test('overview - a caller permitted on nothing sees no devices and no outage', async (t) => {
  const client = fakeClient()
  client.getCapabilities = async () => { throw forbidden() }
  client.pullTelemetry = async () => { throw forbidden() }
  const res = await overview({}, { mdkClient: client })
  const seen = JSON.stringify(res)
  t.absent(seen.includes(MINE), 'no device is shown')
  t.absent(seen.includes(THEIRS), 'neither one')
  t.absent((res.unavailable || []).some((u) => u.workerId === 'shared-miners'), 'and still no outage')
})
