'use strict'

const client = require('../client')

// rate_ghs is GH/s; the contract unit is TH/s.
module.exports = async () => client.field(await client.stats(), 'rate_ghs') / 1000
