'use strict'

const mdkClient = require('../lib/client')

// Broken on purpose: one offline miner fails the whole route, and the hall figure averages per-miner ratios.
module.exports = async function fleet () {
  const { workers = [] } = (await mdkClient.listWorkers()) || {}
  const devices = []
  for (const deviceId of workers.flatMap((w) => w.deviceIds || [])) {
    const { metrics } = await mdkClient.pullTelemetry(deviceId, 'metrics')
    devices.push({ deviceId, hashrateThs: metrics.hashrate_rt, powerW: metrics.power, efficiencyJth: metrics.power / metrics.hashrate_rt })
  }
  const mean = devices.reduce((s, d) => s + d.efficiencyJth, 0) / devices.length
  return { devices, offline: [], site: { efficiencyJth: mean } }
}
