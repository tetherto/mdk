'use strict'

const client = require('../client')

module.exports = async () => client.number(await client.status(), 'level_pct')
