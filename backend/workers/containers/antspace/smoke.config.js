'use strict'

// Device spec for `mdk validate worker --path . --smoke`: setup() starts the
// Antspace HK3 simulator from mock/server.js on a free port and returns how to
// reach it, one sample param set per command, and teardown() to stop it so the
// smoke run can check every channel fails cleanly once the container is gone.
// switchContainer and switchSocket are left out of `commands` on purpose: the
// Antspace controller has no endpoint for them (ERR_NO_IMPL).
const { createServer } = require('./mock/server')

module.exports = {
  async setup () {
    const mock = createServer({ host: '127.0.0.1', port: 0, type: 'hk3' })
    await mock.ready

    return {
      // A short HTTP timeout so the device-stopped pass fails fast.
      config: { address: '127.0.0.1', port: mock.app.server.address().port, model: 'hk3', timeout: 2000 },
      commands: {
        switchCoolingSystem: { enabled: true },
        resetCoolingSystem: {},
        setLiquidSupplyTemperature: { temperature: 36 }
      },
      teardown: () => mock.exit()
    }
  }
}
