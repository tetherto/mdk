'use strict'

const mdkClient = require('../lib/client')

const round = (n) => Math.round(n * 1000) / 1000

module.exports = async function fleet () {
  const { workers = [] } = (await mdkClient.listWorkers()) || {}
  const ids = workers.flatMap((w) => w.deviceIds || [])

  const devices = []
  const offline = []
  for (const deviceId of ids) {
    let metrics
    try {
      metrics = ((await mdkClient.pullTelemetry(deviceId, 'metrics')) || {}).metrics || {}
    } catch (err) {
      // A Kernel refusal is the app's own grant failing, not a miner being down.
      if (/ERR_KERNEL_ACTION_FORBIDDEN/.test(String(err && err.message))) throw err
      offline.push(deviceId)
      continue
    }
    const hashrateThs = Number(metrics.hashrate_rt)
    const powerW = Number(metrics.power)
    if (!(hashrateThs > 0) || !Number.isFinite(powerW)) {
      offline.push(deviceId)
      continue
    }
    devices.push({ deviceId, hashrateThs, powerW, efficiencyJth: round(powerW / hashrateThs) })
  }

  const hashrateThs = devices.reduce((s, d) => s + d.hashrateThs, 0)
  const powerW = devices.reduce((s, d) => s + d.powerW, 0)
  return {
    devices,
    offline,
    site: { hashrateThs: round(hashrateThs), powerW: round(powerW), efficiencyJth: hashrateThs > 0 ? round(powerW / hashrateThs) : null }
  }
}
