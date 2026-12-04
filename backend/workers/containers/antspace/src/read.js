'use strict'

const sweep = require('@tetherto/mdk-worker/sweep-memo')()
const device = require('./device')
const call = require('./call')

// One coolerState call (and one full snapshot) serves every channel of a poll
// sweep; a container that has gone away fails instead of answering from a cache.
module.exports = {
  systemData: (params) => sweep(params, 'systemData', () => call(async () => {
    const res = await device.getSystemData()
    if (!res.success || !res.data) throw new Error('ERR_CONTAINER_READ_FAILED: coolerState was not ok')
    return res.data
  })),
  snap: (params) => sweep(params, 'snap', () => call(() => device.readSnap()))
}
