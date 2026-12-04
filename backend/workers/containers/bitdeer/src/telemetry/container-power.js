'use strict'

const call = require('../call')

module.exports = async (params) => call(async (container) => {
  const power = await container.getContainerPowerInformation()
  const totalPower = power?.totalPower
  return Number.isFinite(totalPower) ? totalPower * 1000 : 0
})
