'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => {
  container.validateWriteAction('switchSocket', params.args)
  return container.switchSocket(params.args)
})
