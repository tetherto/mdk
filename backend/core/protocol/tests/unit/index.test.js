'use strict'

const test = require('brittle')
const protocol = require('../..')

test('index - the package root exposes every module', (t) => {
  t.is(protocol.actions, require('../../actions'))
  t.is(protocol.envelope, require('../../envelope'))
  t.is(protocol.schemas, require('../../schemas'))
  t.is(protocol.params, require('../../params'))
  t.is(protocol.commandStates, require('../../command-states'))
  t.is(protocol.deviceMetadata, require('../../device-metadata'))
})
