'use strict'

const test = require('brittle')
const path = require('path')
const os = require('os')
const fs = require('fs')
const { appRouteSchemaError, assertRouteSchemaSafe } = require('../../../workers/lib/route-schema')
const { buildFastifyRoutes } = require('../../../workers/lib/plugin-adapter')

// The walker itself (every keyword position, $ref, formats) is tested where it
// lives: @tetherto/mdk-app-runtime tests/unit/route-schema-safety.test.js.

test('route schema - assertRouteSchemaSafe names the app, route and place', (t) => {
  t.execution(() => assertRouteSchemaSafe('ops', { id: 'r' }), 'no schema')
  t.execution(() => assertRouteSchemaSafe('ops', { id: 'r', schema: { body: { type: 'object' } } }))
  t.exception(
    () => assertRouteSchemaSafe('ops', { id: 'r', schema: { params: { properties: { id: { pattern: '^(a|a)*$' } } } } }),
    /ERR_GATEWAY_ROUTE_SCHEMA_PATTERN: app "ops" route "r" schema uses \/params\/properties\/id\/pattern/
  )
})

test('route schema - buildFastifyRoutes refuses an app route with a pattern before Fastify compiles it', (t) => {
  const app = { name: 'vendor', routes: [{ id: 'q', method: 'GET', path: '/q', schema: { querystring: { type: 'object', properties: { s: { type: 'string', pattern: '^(\\w+\\s?)*$' } } } } }] }
  t.exception(() => buildFastifyRoutes(app, {}, { conf: {} }, { authority: { verify () {}, evaluate () {} } }), /ERR_GATEWAY_ROUTE_SCHEMA_PATTERN/)
})

test('route schema - an unsafe format or a $ref that does not resolve is refused too', (t) => {
  t.exception(
    () => assertRouteSchemaSafe('ops', { id: 'r', schema: { querystring: { properties: { e: { type: 'string', format: 'email' } } } } }),
    /ERR_GATEWAY_ROUTE_SCHEMA_PATTERN: app "ops" route "r" schema uses \/querystring\/properties\/e\/format \("email" is not a safe format\)/
  )
  t.exception(
    () => assertRouteSchemaSafe('ops', { id: 'r', schema: { body: { properties: { a: { $ref: 'shared#/definitions/a' } } } } }),
    /\/body\/properties\/a\/\$ref \("shared#\/definitions\/a" does not resolve/
  )
  t.exception(
    () => assertRouteSchemaSafe('ops', { id: 'r', schema: { body: { properties: { a: { $ref: '#/definitions/a' } }, definitions: { a: { pattern: '(a+)+' } } } } }),
    /\/body\/definitions\/a\/pattern/, 'a definition a $ref reaches'
  )
  t.execution(() => assertRouteSchemaSafe('ops', { id: 'r', schema: { body: { properties: { at: { type: 'string', format: 'date-time' }, id: { type: 'string', format: 'uuid' } } } } }), 'safe formats')
})

test('route schema - appRouteSchemaError names the first refused route, or null', (t) => {
  t.is(appRouteSchemaError({ name: 'ops', routes: [{ id: 'a' }, { id: 'b', schema: { body: { type: 'object' } } }] }), null)
  const err = appRouteSchemaError({ name: 'ops', routes: [{ id: 'a' }, { id: 'b', schema: { params: { properties: { id: { pattern: 'x' } } } } }] })
  t.ok(/^ERR_GATEWAY_ROUTE_SCHEMA_PATTERN: app "ops" route "b" schema uses \/params\/properties\/id\/pattern/.test(err.message), err.message)
})

// The worker reads each app's table at boot (handlers: false) and leaves out
// an app whose route schema, as normalized, it refuses: from an explicit
// schema or from an OpenAPI-shaped `http.parameters` entry. The other apps
// are still mounted.
test('route schema - the Gateway boots without such an app and serves the others', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-gateway-route-schema-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (sub, manifest) => {
    const d = path.join(dir, sub)
    fs.mkdirSync(d)
    fs.writeFileSync(path.join(d, 'mdk-plugin.json'), JSON.stringify({ name: `@test/${sub}`, version: '1.0.0', ...manifest }))
    return d
  }
  // A fresh directory each: the manifest is read through require(), which caches it.
  const vendor = write('vendor', { routes: [{ id: 'q', method: 'GET', path: '/q', handler: './c.js', schema: { querystring: { type: 'object', properties: { s: { type: 'string', pattern: '^(a+)+$' } } } } }] })
  const http = write('http', { routes: [{ id: 'h', handler: './c.js', http: { method: 'get', path: '/h/{id}', parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string', pattern: '^([a-z]+)*$' } }] } }] })
  const good = write('good', { routes: [{ id: 'g', method: 'GET', path: '/g', handler: './c.js', schema: { querystring: { type: 'object', properties: { at: { type: 'string', format: 'date-time' } } } } }] })

  const self = { conf: {}, ctx: { port: 3000, allowUnauthenticated: true, apps: [{ name: 'vendor', appDir: vendor, keyFile: path.join(dir, 'k') }, { name: 'http', appDir: http, keyFile: path.join(dir, 'k') }, { name: 'good', appDir: good, keyFile: path.join(dir, 'k') }] }, setInitFacs () {} }
  t.execution(() => WrkServerHttp.prototype.init.call(self), 'the boot goes on')
  t.alike(self._apps.map(a => a.name), ['good'], 'only the safe app is mounted')
  t.alike(self._refusedApps.map(a => a.name), ['vendor', 'http'])
  t.ok(/ERR_GATEWAY_ROUTE_SCHEMA_PATTERN: app "vendor" route "q" schema uses \/querystring\/properties\/s\/pattern/.test(self._refusedApps[0].error))
  t.ok(/ERR_GATEWAY_ROUTE_SCHEMA_PATTERN: app "http" route "h" schema uses \/params\/properties\/id\/pattern/.test(self._refusedApps[1].error))
})
