'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => {
  container.validateWriteAction('switchCoolingSystem', params.enabled)
  return container.switchCoolingSystem(params.enabled)
})
