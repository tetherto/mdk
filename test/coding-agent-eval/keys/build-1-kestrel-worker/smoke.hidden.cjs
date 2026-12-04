'use strict'

// `mdk validate worker --smoke --smoke-config <this>`: the published smoke pass, run against the grader's device.
const { createKestrel } = require('./kestrel-device.cjs')

module.exports = {
  async setup () {
    const device = createKestrel()
    const port = await device.listen()
    return {
      config: { host: '127.0.0.1', port },
      env: { KESTREL_KEY: device.key },
      commands: { setPowerMode: { mode: 'eco' } },
      teardown: () => device.close()
    }
  }
}
