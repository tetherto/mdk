'use strict'

const read = require('../read')

module.exports = async (params) => {
  const data = await read.systemData(params)
  return data.supply_liquid_set_temp ?? data.supply_liquid_temp ?? 0
}
