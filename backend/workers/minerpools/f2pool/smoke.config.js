'use strict'

// Device spec for `mdk validate worker --path . --smoke`: setup() starts the
// F2Pool API simulator from mock/server.js on a free port and returns how to
// reach it; teardown() stops it so the smoke run can check every channel
// fails cleanly once the pool is gone.
const { createServer } = require('./mock/server')

module.exports = {
  async setup () {
    const mock = createServer({ host: '127.0.0.1', port: 0, usernames: 'smoke-account' })
    await mock.ready

    return {
      // host/port, not apiUrl: the plugin builds the URL from them, as it
      // does for the mock `mdk run` starts, so the CLI's example-opts check
      // does not ask catalog projects for an apiUrl they do not need.
      config: { accounts: ['smoke-account'], host: '127.0.0.1', port: mock.app.server.address().port },
      env: { F2POOL_API_SECRET: 'secret-key' },
      teardown: () => mock.exit()
    }
  }
}
