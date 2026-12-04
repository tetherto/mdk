'use strict'

const readSnap = require('../read-snap')

// The 850.0 fault sentinel (an open RTD circuit) is not a temperature: fail
// the channel so the runtime's health channel reports the fault. The snap
// channel still carries it as status 'error'.
module.exports = async (params) => {
  const { stats } = await readSnap(params)
  if (stats.status === 'error') throw new Error('ERR_SENSOR_FAULT')
  return stats.temp_c
}
