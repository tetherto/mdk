'use strict'

const call = require('../call')

module.exports = async (params) => call(async (container) => {
  const status = await container.getTankStatus()
  if (!status) return 'unknown'
  return `tank1:${status.tank1Enabled ? 'enabled' : 'disabled'},tank2:${status.tank2Enabled ? 'enabled' : 'disabled'}`
})
