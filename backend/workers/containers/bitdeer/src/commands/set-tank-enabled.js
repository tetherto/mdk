'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => {
  if (params.tankIndex !== 1 && params.tankIndex !== 2) throw new Error('ERR_TANK_INDEX_INVALID: tankIndex is 1 or 2')
  if (typeof params.status !== 'boolean') throw new Error('ERR_TANK_STATUS_INVALID: status is a boolean')
  return container.setTankEnabled(params.tankIndex, params.status)
})
