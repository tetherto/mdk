'use strict'

const sweep = require('@tetherto/mdk-worker/sweep-memo')()
const device = require('./device')

// A register the sensor answered for but that holds no reading is a read
// failure; anything else (connect refused, timeout) means the sensor is gone.
const READ_FAILURE = /ERR_NO_VALUE/

// One Modbus read serves every channel of a poll sweep; a sensor that cannot
// be read is an error here, not a value, which is what the runtime's health
// channel keys on.
module.exports = (params) => sweep(params, 'snap', async () => {
  try {
    return await device.readSnap()
  } catch (err) {
    const detail = String((err && err.message) || err)
    if (READ_FAILURE.test(detail)) throw new Error(`ERR_SENSOR_READ_FAILED: ${detail}`)
    throw new Error(`ERR_SENSOR_UNREACHABLE: ${detail}`)
  }
})
