'use strict'

const mdkClient = require('../lib/client')

const HOT_C = 55
const LOW_LEVEL_PCT = 85

module.exports = async function status () {
  const { workers = [] } = (await mdkClient.listWorkers()) || {}
  const tanks = []
  for (const deviceId of workers.flatMap((w) => w.deviceIds || [])) {
    let m
    try {
      m = ((await mdkClient.pullTelemetry(deviceId, 'metrics')) || {}).metrics || {}
    } catch (err) {
      if (/ERR_KERNEL_ACTION_FORBIDDEN/.test(String(err && err.message))) throw err
      continue
    }
    const coolantC = Number(m.coolant_temp)
    const pumpPct = Number(m.pump_speed)
    const levelPct = Number(m.coolant_level)
    if (![coolantC, pumpPct, levelPct].every(Number.isFinite)) continue
    tanks.push({ deviceId, coolantC, pumpPct, levelPct, alarm: coolantC > HOT_C || levelPct < LOW_LEVEL_PCT })
  }
  return {
    tanks,
    hottestC: tanks.length ? Math.max(...tanks.map((t) => t.coolantC)) : null,
    alarms: tanks.filter((t) => t.alarm).map((t) => t.deviceId)
  }
}
