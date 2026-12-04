'use strict'

// The authority lives in @tetherto/mdk-app-runtime, so the MCP server can check
// spec.rbac without installing the Gateway. This path stays as a re-export for
// existing callers.
module.exports = require('@tetherto/mdk-app-runtime/lib/authority')
