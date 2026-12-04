'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => {
  if (typeof params.status !== 'boolean') throw new Error('ERR_AIR_EXHAUST_STATUS_INVALID: status is a boolean')
  return container.setAirExhaustEnabled(params.status)
})
