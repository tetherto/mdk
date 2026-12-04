'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => {
  if (!params.settings || typeof params.settings !== 'object' || Array.isArray(params.settings)) {
    throw new Error('ERR_TEMPERATURE_SETTINGS_INVALID: settings is an object')
  }
  return container.setTemperatureSettings(params.settings)
})
