'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => {
  container.validateWriteAction('switchContainer', params.enabled)
  return container.switchContainer(params.enabled)
})
