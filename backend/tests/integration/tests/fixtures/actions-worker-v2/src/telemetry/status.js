'use strict'

const device = require('@tetherto/mdk-worker/device')

module.exports = async () => ({ id: device.id })
