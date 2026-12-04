'use strict'

const client = require('../client')

module.exports = async () => {
  const fans = client.field(await client.stats(), 'fans_rpm')
  if (!Array.isArray(fans) || fans.length === 0) throw new Error('ERR_KESTREL_FIELD_MISSING: fans_rpm')
  return Math.min(...fans)
}
