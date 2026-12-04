'use strict'

const call = require('../call')

module.exports = async (params) => call(async (container) => {
  const status = await container.getExhaustFanStatus()
  if (!status) return 'unknown'
  return status.airExhaustEnabled ? 'enabled' : 'disabled'
})
