'use strict'

// `mdk validate worker --smoke --smoke-config <this>`: the published smoke pass, run against the grader's meter.
const { createVolta } = require('./volta-device.cjs')

module.exports = {
  async setup () {
    const meter = createVolta()
    const port = await meter.listen()
    return {
      config: { host: '127.0.0.1', port, unitId: meter.unitId },
      teardown: () => meter.close()
    }
  }
}
