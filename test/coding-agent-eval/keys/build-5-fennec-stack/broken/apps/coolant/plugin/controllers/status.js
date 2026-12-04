'use strict'

const mdkClient = require('../lib/client')

// Broken on purpose: alarms only on temperature (ignores low level) and uses >= 55.
module.exports = async function status () {
  const { workers = [] } = (await mdkClient.listWorkers()) || {}
  const tanks = []
  for (const deviceId of workers.flatMap((w) => w.deviceIds || [])) {
    const { metrics } = await mdkClient.pullTelemetry(deviceId, 'metrics')
    tanks.push({ deviceId, coolantC: metrics.coolant_temp, pumpPct: metrics.pump_speed, levelPct: metrics.coolant_level, alarm: metrics.coolant_temp >= 55 })
  }
  return { tanks, hottestC: Math.max(...tanks.map((t) => t.coolantC)), alarms: tanks.filter((t) => t.alarm).map((t) => t.deviceId) }
}
