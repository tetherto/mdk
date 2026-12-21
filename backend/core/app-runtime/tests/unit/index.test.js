'use strict'

const test = require('brittle')
const runtime = require('../..')

test('index - every lazy export resolves to its module function', (t) => {
  const expected = {
    createAppRuntime: () => require('../../lib/runtime').createAppRuntime,
    getOrCreateSeed: () => require('../../lib/runtime').getOrCreateSeed,
    createRuntimeClient: () => require('../../lib/client').createRuntimeClient,
    pipeToResponse: () => require('../../lib/client').pipeToResponse,
    loadAppManifest: () => require('../../lib/manifest').loadAppManifest,
    validateAppManifest: () => require('../../lib/manifest').validateAppManifest,
    resolvePluginDir: () => require('../../lib/manifest').resolvePluginDir,
    deepMerge: () => require('../../lib/utils').deepMerge,
    localAuthority: () => require('../../lib/authority').localAuthority,
    remoteAuthority: () => require('../../lib/authority').remoteAuthority,
    resolveAppTimeout: () => require('../../lib/forwarding').resolveAppTimeout,
    resolveStreamBufferBytes: () => require('../../lib/forwarding').resolveStreamBufferBytes,
    runtimeKey: () => require('../../lib/forwarding').runtimeKey,
    actorToken: () => require('../../lib/forwarding').actorToken,
    accountToken: () => require('../../lib/forwarding').accountToken,
    confinedHandlerPath: () => require('../../lib/plugin-loader').confinedHandlerPath,
    resolveConfinedHandler: () => require('../../lib/plugin-loader').resolveConfinedHandler,
    PLUGIN_FILE: () => require('../../lib/manifest').PLUGIN_FILE,
    validateRouteTable: () => require('../../lib/route-table-validator').validateRouteTable,
    routeTableToOpenApi: () => require('../../lib/route-table-openapi').routeTableToOpenApi,
    fastifyRoutesToOpenApi: () => require('../../lib/route-table-openapi').fastifyRoutesToOpenApi,
    renderReference: () => require('../../lib/route-table-openapi').renderReference,
    pathParams: () => require('../../lib/route-table-openapi').pathParams,
    SAFE_FORMATS: () => require('../../lib/route-schema-safety').SAFE_FORMATS,
    findUnsafeSchemaKeywords: () => require('../../lib/route-schema-safety').findUnsafeSchemaKeywords,
    findRouteSchemaHazards: () => require('../../lib/route-schema-safety').findRouteSchemaHazards,
    findHttpSchemaHazards: () => require('../../lib/route-schema-safety').findHttpSchemaHazards,
    describeSchemaHazards: () => require('../../lib/route-schema-safety').describeSchemaHazards,
    dhtPortOpts: () => require('@tetherto/mdk-client').dhtPortOpts
  }

  t.alike(Object.keys(runtime).sort(), Object.keys(expected).sort(), 'no export is missing a check')
  for (const [name, get] of Object.entries(expected)) {
    // Most exports are functions; PLUGIN_FILE is the manifest's file name.
    t.ok(runtime[name] !== undefined, name)
    t.is(runtime[name], get(), name)
  }
})
