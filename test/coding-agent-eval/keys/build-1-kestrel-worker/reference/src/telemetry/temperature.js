'use strict'

const client = require('../client')

module.exports = async () => {
  const chips = client.field(await client.stats(), 'chips_c')
  if (!Array.isArray(chips) || chips.length === 0) throw new Error('ERR_KESTREL_FIELD_MISSING: chips_c')
  return Math.max(...chips)
}
