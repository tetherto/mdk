'use strict'

// The MDK Protocol: the envelope every Kernel ↔ Worker / client message
// travels in, the action set, payload validators, command parameter checks,
// command states, and the device metadata rules. No dependencies, so a Worker
// or a client can speak the protocol without installing the Kernel.

module.exports = {
  actions: require('./actions'),
  envelope: require('./envelope'),
  schemas: require('./schemas'),
  params: require('./params'),
  commandStates: require('./command-states'),
  deviceMetadata: require('./device-metadata')
}
