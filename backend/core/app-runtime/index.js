'use strict'

// Modules are required lazily so a consumer that only needs the manifest
// helpers does not pull hyperswarm into its process.

module.exports = {
  get createAppRuntime () { return require('./lib/runtime').createAppRuntime },
  get getOrCreateSeed () { return require('./lib/runtime').getOrCreateSeed },
  get createRuntimeClient () { return require('./lib/client').createRuntimeClient },
  get pipeToResponse () { return require('./lib/client').pipeToResponse },
  get loadAppManifest () { return require('./lib/manifest').loadAppManifest },
  get validateAppManifest () { return require('./lib/manifest').validateAppManifest },
  get resolvePluginDir () { return require('./lib/manifest').resolvePluginDir },
  get deepMerge () { return require('./lib/utils').deepMerge },
  get localAuthority () { return require('./lib/authority').localAuthority },
  get remoteAuthority () { return require('./lib/authority').remoteAuthority },
  get resolveAppTimeout () { return require('./lib/forwarding').resolveAppTimeout },
  get resolveStreamBufferBytes () { return require('./lib/forwarding').resolveStreamBufferBytes },
  get runtimeKey () { return require('./lib/forwarding').runtimeKey },
  get actorToken () { return require('./lib/forwarding').actorToken },
  get accountToken () { return require('./lib/forwarding').accountToken },
  get confinedHandlerPath () { return require('./lib/plugin-loader').confinedHandlerPath },
  get resolveConfinedHandler () { return require('./lib/plugin-loader').resolveConfinedHandler },
  get PLUGIN_FILE () { return require('./lib/manifest').PLUGIN_FILE },
  get validateRouteTable () { return require('./lib/route-table-validator').validateRouteTable },
  get routeTableToOpenApi () { return require('./lib/route-table-openapi').routeTableToOpenApi },
  get fastifyRoutesToOpenApi () { return require('./lib/route-table-openapi').fastifyRoutesToOpenApi },
  get renderReference () { return require('./lib/route-table-openapi').renderReference },
  get pathParams () { return require('./lib/route-table-openapi').pathParams },
  get SAFE_FORMATS () { return require('./lib/route-schema-safety').SAFE_FORMATS },
  get findUnsafeSchemaKeywords () { return require('./lib/route-schema-safety').findUnsafeSchemaKeywords },
  get findRouteSchemaHazards () { return require('./lib/route-schema-safety').findRouteSchemaHazards },
  get findHttpSchemaHazards () { return require('./lib/route-schema-safety').findHttpSchemaHazards },
  get describeSchemaHazards () { return require('./lib/route-schema-safety').describeSchemaHazards },
  get dhtPortOpts () { return require('@tetherto/mdk-client').dhtPortOpts }
}
