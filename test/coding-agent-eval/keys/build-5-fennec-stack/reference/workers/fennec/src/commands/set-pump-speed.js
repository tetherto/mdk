'use strict'

const client = require('../client')

module.exports = async ({ pct }) => {
  // The Worker is reachable on its own RPC key, so it enforces the floor itself, not only the Kernel's gate.
  if (typeof pct !== 'number' || pct < 20 || pct > 100) throw new Error(`ERR_PARAM_RANGE: pct must be 20 to 100, got ${pct}`)
  return client.setPump(pct)
}
