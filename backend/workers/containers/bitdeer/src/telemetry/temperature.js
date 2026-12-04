'use strict'

const call = require('../call')

module.exports = async (params) => call(async (container) => {
  const temps = await container.getTemperatureInformation()
  const temp = temps?.containerTemperature
  return Number.isFinite(temp) ? temp : 0
})
