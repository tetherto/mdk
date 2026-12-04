'use strict'

const read = require('../read')

module.exports = async (params) => {
  const data = await read.systemData(params)
  return data.return_liquid_temp ?? 0
}
