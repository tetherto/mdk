'use strict'

// Device spec for `mdk validate worker --path . --smoke`: setup() starts the
// Seneca simulator from mock/server.js on a free port and returns how to reach
// it; teardown() stops it so the smoke run can check every channel fails
// cleanly once the sensor is gone.
const { once } = require('node:events')
const { createServer } = require('./mock/server')

module.exports = {
  async setup () {
    const mock = createServer({ host: '127.0.0.1', port: 0, type: 'seneca' })
    await once(mock.server, 'listening')

    return {
      // A short Modbus timeout so the device-stopped pass fails fast.
      config: { address: '127.0.0.1', port: mock.server.address().port, unitId: 0, register: 3, timeout: 2000 },
      teardown: () => mock.exit()
    }
  }
}
