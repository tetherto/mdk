'use strict'

const client = require('../client')
const { TO_DEVICE } = require('../modes')

module.exports = async (params) => {
  const profile = TO_DEVICE[params.mode]
  if (!profile) throw new Error(`ERR_BAD_POWER_MODE: ${params.mode}`)
  return client.setProfile(profile)
}
