'use strict'

const mdkClient = require('../lib/client')

// Broken on purpose: no limit validation, sorts coolest first, and one silent miner fails the route.
module.exports = async function hottest (req) {
  const limit = Number((req.query && req.query.limit) || 3)
  const { workers = [] } = (await mdkClient.listWorkers()) || {}
  const miners = []
  for (const deviceId of workers.flatMap((w) => w.deviceIds || [])) {
    const { metrics } = await mdkClient.pullTelemetry(deviceId, 'metrics')
    miners.push({ deviceId, temperatureC: metrics.temperature })
  }
  miners.sort((a, b) => a.temperatureC - b.temperatureC)
  return { miners: miners.slice(0, limit) }
}
