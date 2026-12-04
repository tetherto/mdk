'use strict'

// Device spec for `mdk validate worker --path . --smoke`: setup() starts the
// D40 simulator from mock/server.js — an MQTT client — pointed at a free port,
// and returns the same opts for the plugin, whose broker it then dials
// (the order `mdk run` uses). teardown() disconnects it, which the broker
// reports at once, so every channel and command then fails ERR_OFFLINE.
const net = require('node:net')
const { createServer } = require('./mock/server')

async function freePort () {
  const srv = net.createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

module.exports = {
  async setup () {
    const config = { host: '127.0.0.1', port: await freePort(), containerId: 'SMOKE_D40', model: 'm56', conf: { delay: 0 } }
    const mock = createServer(config)

    return {
      config,
      commands: {
        switchContainer: { enabled: true },
        switchSocket: { args: [['1-1', '1', true]] },
        switchCoolingSystem: { enabled: true },
        setTankEnabled: { tankIndex: 1, status: true },
        setAirExhaustEnabled: { status: true },
        resetAlarm: {},
        setTemperatureSettings: { settings: { coldOil: 25 } }
      },
      // The broker marks the container offline when it sees the socket close,
      // which lands a few event-loop turns after exit().
      teardown: async () => {
        mock.exit()
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
  }
}
