'use strict'

const device = require('@tetherto/mdk-worker/device')

module.exports = async () => ({ rebooted: device.id })
