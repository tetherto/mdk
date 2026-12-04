'use strict'

const { once } = require('node:events')
const { createServer } = require('./mock/server')

module.exports = {
  async setup () {
    const mock = createServer({ host: '127.0.0.1', port: 0 })
    await once(mock.server, 'listening')
    return {
      config: { host: '127.0.0.1', port: mock.server.address().port },
      commands: { setPumpSpeed: { pct: 60 } },
      teardown: () => mock.exit()
    }
  }
}
