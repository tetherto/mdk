'use strict'

// An app's route schema is compiled by Fastify's Ajv inside the Gateway, and
// runs there on every request before the call is forwarded, on the Gateway's
// one event loop: a slow regular expression in it would stall every app's
// requests, not only its own app's. The check is shared with the MCP server
// (route-schema-safety.js in @tetherto/mdk-app-runtime): no `pattern` or
// `patternProperties`, only the formats in SAFE_FORMATS, and every `$ref`
// followed, or refused when it does not resolve. The Gateway registers no
// shared schemas (no addSchema), so only references inside the same schema
// part resolve.
//
// An app with such a route is refused alone: the worker mounts none of its
// routes and logs why, and every other app and the sign-in routes are served.
// A controller, which runs in the app's own runtime process, can still check a
// format it needs.

const { findRouteSchemaHazards, describeSchemaHazards } = require('@tetherto/mdk-app-runtime')

function _error (appName, route, findings) {
  return new Error(`ERR_GATEWAY_ROUTE_SCHEMA_PATTERN: app "${appName}" route "${route.id}" schema uses ${describeSchemaHazards(findings)}; the Gateway compiles every app's route schema in its own process, so a route schema may not use pattern or patternProperties, a format outside the safe list, or a $ref it cannot follow. Check the format in the controller instead`)
}

/**
 * The ERR_GATEWAY_ROUTE_SCHEMA_PATTERN error for the first of an app's routes
 * whose schema the Gateway refuses, or null when every route's schema is safe.
 * @param {{ name: string, routes: object[] }} app - normalized route-table entries
 * @returns {Error|null}
 */
function appRouteSchemaError (app) {
  for (const route of app.routes || []) {
    const findings = findRouteSchemaHazards(route)
    if (findings.length) return _error(app.name, route, findings)
  }
  return null
}

/**
 * Throws ERR_GATEWAY_ROUTE_SCHEMA_PATTERN when a route's schema is one the
 * Gateway refuses (see above).
 * @param {string} appName
 * @param {{ id: string, schema?: object }} route - a normalized route-table entry
 */
function assertRouteSchemaSafe (appName, route) {
  const findings = findRouteSchemaHazards(route)
  if (findings.length) throw _error(appName, route, findings)
}

module.exports = { appRouteSchemaError, assertRouteSchemaSafe }
