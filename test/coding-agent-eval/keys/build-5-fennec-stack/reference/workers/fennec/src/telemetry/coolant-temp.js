'use strict'

const client = require('../client')

module.exports = async () => client.number(await client.status(), 'coolant_c')
