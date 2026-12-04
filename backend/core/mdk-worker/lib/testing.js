'use strict'

// Helpers for tests outside this package that need to predict what a Worker
// publishes. Not part of the runtime API.
module.exports = {
  // The contract a Worker publishes once the service built-ins are merged in.
  mergeBuiltinCommands: require('./service-builtins').mergeBuiltinCommands
}
