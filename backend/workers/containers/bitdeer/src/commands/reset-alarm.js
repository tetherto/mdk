'use strict'

const call = require('../call')

module.exports = async (params) => call((container) => container.resetAlarm())
