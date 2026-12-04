'use strict'

const { templates } = require('@tetherto/mdk-worker/kit')

const { conf, specs } = templates.stats

module.exports = { conf, specs: { ...specs } }
