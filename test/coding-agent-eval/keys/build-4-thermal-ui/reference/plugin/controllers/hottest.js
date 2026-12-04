// @ts-check
'use strict'

/** @typedef {import('../types').AppRequest} AppRequest */
/** @typedef {import('../types').Hottest} Hottest */

const mdkClient = require('../lib/client')

/**
 * @param {AppRequest} req
 * @returns {Promise<Hottest>}
 */
module.exports = async function hottest (req) {
  const raw = req.query && req.query.limit
  const limit = raw === undefined ? 3 : Number(raw)
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('ERR_LIMIT_RANGE: limit must be an integer from 1 to 50')

  const { workers = [] } = (await mdkClient.listWorkers()) || {}
  /** @type {Hottest['miners']} */
  const miners = []
  for (const deviceId of workers.flatMap((/** @type {any} */ w) => w.deviceIds || [])) {
    try {
      const tel = await mdkClient.pullTelemetry(deviceId, 'metrics')
      const temperatureC = Number(tel && tel.metrics && tel.metrics.temperature)
      if (Number.isFinite(temperatureC) && temperatureC > 0) miners.push({ deviceId, temperatureC })
    } catch (/** @type {any} */ err) {
      if (/ERR_KERNEL_ACTION_FORBIDDEN/.test(String(err && err.message))) throw err
    }
  }
  miners.sort((a, b) => b.temperatureC - a.temperatureC)
  return { miners: miners.slice(0, limit) }
}
