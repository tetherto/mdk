'use strict'

const test = require('brittle')

test('the ambient stub throws ERR_NO_PLUGIN_CONTEXT outside a plugin load', (t) => {
  t.exception(
    () => require('../../../plugin'),
    /ERR_NO_PLUGIN_CONTEXT/,
    'requiring @tetherto/mdk-gateway/plugin directly names the missing context'
  )
})
