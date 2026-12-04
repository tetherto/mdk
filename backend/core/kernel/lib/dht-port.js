'use strict'

// Moved to @tetherto/mdk-protocol/dht, which the Client and the Worker Runtime
// also reach for: they need the port rule without taking a runtime dependency
// on the Kernel. Re-exported here so `@tetherto/mdk-kernel/dht` keeps working.
module.exports = require('@tetherto/mdk-protocol/dht')
