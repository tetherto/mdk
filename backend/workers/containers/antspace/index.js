'use strict'

// The Worker Plugin itself is mdk-contract.json + src/, loaded by directory
// (WorkerRuntimeV2). This module only exports the device classes for hosts
// that drive a container without the runtime.
module.exports = {
  Antspace: require('./lib/antspace'),
  AntspaceHydro: require('./lib/antspace.hydro'),
  AntspaceImmersion: require('./lib/antspace.immersion')
}
