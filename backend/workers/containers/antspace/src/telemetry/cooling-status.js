'use strict'

const { RUNNING_STATUS } = require('@tetherto/mdk-worker/kit').constants
const read = require('../read')

module.exports = async (params) => {
  const data = await read.systemData(params)
  const running = data.circulating_pump || data.second_pump1 || data.second_pump2
  return running ? RUNNING_STATUS.RUNNING : RUNNING_STATUS.STOPPED
}
