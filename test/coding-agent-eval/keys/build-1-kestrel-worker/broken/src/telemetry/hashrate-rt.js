'use strict'

const client = require('../client')

// Broken on purpose: reports GH/s as TH/s, and 0 while hashboards initialise.
module.exports = async () => (await client.stats()).rate_ghs || 0
