'use strict'

const { once } = require('node:events')
const { createServer } = require('./mock/server')

module.exports = {
  async setup () {
    const mock = createServer({ host: '127.0.0.1', port: 0, key: 'smoke-key' })
    await once(mock.server, 'listening')
    return {
      config: { host: '127.0.0.1', port: mock.server.address().port },
      env: { KESTREL_KEY: 'smoke-key' },
      commands: { setPowerMode: { mode: 'eco' } },
      teardown: () => mock.exit()
    }
  }
}
