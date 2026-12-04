'use strict'

const client = require('../client')
const { FROM_DEVICE } = require('../modes')

module.exports = async () => {
  const profile = client.field(await client.stats(), 'profile')
  const mode = FROM_DEVICE[profile]
  if (!mode) throw new Error(`ERR_DEVICE_CALL_FAILED: unknown profile ${profile}`)
  return mode
}
