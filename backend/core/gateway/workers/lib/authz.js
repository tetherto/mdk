'use strict'

const { routeAccess, routeRequest, routeAccessError, METHOD_VERBS, IDENTITY_KIND, isKernelResource, KERNEL_RESOURCES } = require('@tetherto/mdk-rbac')

// Per-route access control at the Gateway, against the spec.rbac in force:
//
//   preParsing  the bearer token is verified, or the request answers 401
//               (after the Host check and rate limit, both onRequest hooks, so
//               failed attempts are throttled too; before the body is read).
//               A user's token is kept as req._actorToken; the forward sends it delegated to the app
//               (plugin-adapter.js), a service account's as req._accountToken (also sent delegated)
//   preValidation  the identity is evaluated as the route's resource and verb,
//               with its instance name from the declared param, query or body
//               field, or the request answers 403. The body is parsed by now,
//               but not yet validated: a caller with no rule gets 403, never
//               the 400 that would describe the route's body schema
//
// Every request is logged with the caller, app, route and decision. No route
// is open: a route nobody's rule covers answers 403 to everyone.

function _bearer (header) {
  const m = typeof header === 'string' ? /^Bearer\s+(\S+)\s*$/i.exec(header) : null
  return m ? m[1] : null
}

function _error (statusCode, message) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

/**
 * @param {object} app - `{ name }`, the app the route belongs to
 * @param {object} route - the route table entry
 * @param {object} authority - see authority.js
 * @returns {{ preParsing: Function, preValidation: Function, access: object }}
 */
function createRouteAuthz (app, route, authority) {
  const access = routeAccess(app.name, route)
  const base = { app: app.name, route: route.id, method: route.method, path: route.path, resource: access.resource, verb: access.verb }

  function log (req, entry) {
    req.log.info({ authz: { ...base, ...entry } }, 'authz')
  }

  async function preParsing (req, rep) {
    const token = await _authenticate(authority, req, rep, (entry) => log(req, entry))
    // An operator's token is kept so the forward can hand the app runtime that
    // token delegated to the app (plugin-adapter.js _forward), and the Kernel
    // can verify and authorize the operator too (envelope.actor). A service
    // account's is kept the same way and goes, delegated to the app, as
    // `account` instead: the Kernel takes no actor but a user, and records the
    // account without authorizing it. Neither token itself ever leaves the
    // Gateway, so app code never holds one it could replay here.
    if (req._identity.kind === IDENTITY_KIND.USER) req._actorToken = token
    else if (req._identity.kind === IDENTITY_KIND.SERVICEACCOUNT) req._accountToken = token
  }

  async function preValidation (req) {
    _authorize(authority, req, routeRequest(access, req), (entry) => log(req, entry))
  }

  return { preParsing, preValidation, access }
}

// The bearer token is verified, or the request answers 401. Sets req._identity,
// req._info (what a handler sees: who asked, never their token) and
// req._authenticated; returns the token.
async function _authenticate (authority, req, rep, log) {
  const token = _bearer(req.headers.authorization)
  if (!token) {
    log({ decision: 'unauthenticated', reason: 'no-token' })
    rep.header('www-authenticate', 'Bearer')
    throw _error(401, 'ERR_AUTH_UNAUTHORIZED')
  }
  try {
    req._identity = await authority.verify(token)
  } catch (err) {
    log({ decision: 'unauthenticated', reason: err.code || 'bad-token' })
    rep.header('www-authenticate', 'Bearer error="invalid_token"')
    throw _error(401, 'ERR_AUTH_UNAUTHORIZED')
  }
  req._info = req._identity
  req._authenticated = true
  return token
}

// The identity is evaluated against `request` ({ resource, verb, resourceName? }),
// or the request answers 403.
function _authorize (authority, req, request, log) {
  const d = authority.evaluate(req._identity, request)
  log({
    kind: req._identity.kind,
    sub: req._identity.sub,
    ...(request.resourceName ? { resourceName: request.resourceName } : {}),
    decision: d.allowed ? 'allow' : 'deny',
    reason: d.reason,
    ...(d.role ? { role: d.role } : {}),
    policyVersion: d.policyVersion
  })
  if (!d.allowed) {
    const target = request.resourceName ? `${request.resource} ${request.resourceName}` : request.resource
    throw _error(403, `ERR_AUTH_FORBIDDEN: ${req._identity.sub} may not ${request.verb} ${target}`)
  }
}

function _invalidRoute (url, why) {
  return new Error(`ERR_GATEWAY_ROUTE_INVALID: additional route ${url}: ${why}`)
}

// The prefix of the resource an additional route is governed as by default.
// An app route's resource is `<app>/<path>`, and an app's name has no `:`
// (`^[a-z][a-z0-9-]*$`), nor has a Kernel resource (devices, policy, ...), so
// `route:custom/report` can be neither: a rule written for the Kernel's own
// resources or for an app's routes never reaches an additional route.
const ADDITIONAL_ROUTE_PREFIX = 'route:'

/**
 * The resource an additional route at `url` is governed as without
 * `config.rbac.resource`: `route:` and the URL without its leading slash
 * (`/custom/report` is `route:custom/report`, `/custom/:id` is
 * `route:custom/:id`, `/` is `route:`).
 * @param {string} url
 * @returns {string}
 */
function additionalRouteResource (url) {
  return ADDITIONAL_ROUTE_PREFIX + url.split('/').filter(Boolean).join('/')
}

function _hooks (value) {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

/**
 * Wraps one of startGateway's `additionalRoutes` (a raw Fastify route) in the
 * same checks an app route gets under spec.rbac: a bearer token, verified
 * (401), then a rule for the route's resource and verb (403), both in an
 * onRequest hook ahead of the route's own hooks, so none of them can answer
 * first. When the instance name comes from the body (`resourceName.body`), the
 * rule waits for preValidation, and the route may then have no onRequest or
 * preParsing hook of its own (ERR_GATEWAY_ROUTE_INVALID).
 *
 * The resource is `route:` and the route's URL without its leading slash
 * (`/custom/report` is `route:custom/report`; a param stays a template,
 * `route:custom/:id`), so it is never a Kernel resource or an app route's
 * `<app>/<path>`, and the verb
 * follows the request's HTTP method as an app route's does (GET get, POST
 * create, PUT/PATCH update, DELETE delete). `config.rbac` overrides them:
 * `{ resource?, verb?, resourceName?: { param | query | body: "<field>" } }`.
 * `config.public: true` mounts the route as given, with no check at all: for a
 * health probe or a sign-in page of the integrator's own.
 *
 * @param {object} route - a Fastify route definition
 * @param {object} authority - see authority.js
 * @returns {object} the route, wrapped (a new object), or the route itself when public
 */
function createAdditionalRouteAuthz (route, authority) {
  const url = route && (route.url ?? route.path)
  if (!route || typeof route !== 'object' || typeof url !== 'string' || !url) {
    throw _invalidRoute(String(url), 'must be a Fastify route object with a url')
  }
  const config = route.config ?? {}
  if (config.public !== undefined && typeof config.public !== 'boolean') {
    throw _invalidRoute(url, 'config.public must be a boolean')
  }
  if (config.public === true) {
    if (config.rbac !== undefined) throw _invalidRoute(url, 'config.public and config.rbac exclude each other')
    return route
  }

  const rbac = config.rbac ?? {}
  if (typeof rbac !== 'object' || Array.isArray(rbac)) throw _invalidRoute(url, 'config.rbac must be { resource?, verb?, resourceName? }')
  const unknown = Object.keys(rbac).filter(k => !['resource', 'verb', 'resourceName'].includes(k))
  if (unknown.length) throw _invalidRoute(url, `config.rbac takes resource, verb and resourceName (got ${unknown.join(', ')})`)
  if (rbac.resource !== undefined && (typeof rbac.resource !== 'string' || !rbac.resource)) {
    throw _invalidRoute(url, 'config.rbac.resource must be a non-empty string')
  }
  // A rule for the Kernel's own resources must not govern an HTTP route.
  if (rbac.resource !== undefined && isKernelResource(rbac.resource)) {
    throw _invalidRoute(url, `config.rbac.resource "${rbac.resource}" is a Kernel resource (${Object.keys(KERNEL_RESOURCES).join(', ')}); name the route's own resource`)
  }
  const accessError = routeAccessError(rbac)
  if (accessError) throw _invalidRoute(url, `config.rbac ${accessError.replace(/^field "/, '"')}`)

  const resource = rbac.resource ?? additionalRouteResource(url)
  const { nameFrom } = routeAccess('', { resourceName: rbac.resourceName })
  const base = { route: url, resource }
  const log = (req, entry) => req.log.info({ authz: { ...base, method: req.method, ...entry } }, 'authz')

  // Both checks run before any hook of the route's own can answer, and after
  // the Host check and the rate limit (onRequest hooks: @fastify/rate-limit
  // appends its own to the route's onRequest list when the route is added, so
  // a check there would answer 401 before a failed attempt is counted). The
  // token, and the rule, are checked first thing at preParsing, as an app
  // route's are; so the route may not bring its own onRequest hook, which would
  // run before them. When the instance name comes from the body the rule is
  // only known once the body is parsed (preValidation), so such a route may
  // not bring its own preParsing hook either.
  const fromBody = nameFrom?.from === 'body'
  for (const hook of fromBody ? ['onRequest', 'preParsing'] : ['onRequest']) {
    if (_hooks(route[hook]).length) {
      const after = fromBody ? 'which waits for the body (config.rbac.resourceName.body); use preValidation or later' : 'which runs at preParsing, after the rate limit; use preParsing or later'
      throw _invalidRoute(url, `a ${hook} hook would run before the access check, ${after}`)
    }
  }

  function authorize (req) {
    // The verb per request, so a route with several methods is checked as the one called.
    const verb = rbac.verb || METHOD_VERBS[String(req.method).toUpperCase()] || 'get'
    _authorize(authority, req, routeRequest({ resource, verb, ...(nameFrom ? { nameFrom } : {}) }, req), (entry) => log(req, entry))
  }

  async function preParsing (req, rep) {
    await _authenticate(authority, req, rep, (entry) => log(req, entry))
    if (!fromBody) authorize(req)
  }

  async function preValidation (req) {
    authorize(req)
  }

  return {
    ...route,
    preParsing: [preParsing, ..._hooks(route.preParsing)],
    ...(fromBody ? { preValidation: [preValidation, ..._hooks(route.preValidation)] } : {})
  }
}

module.exports = { createRouteAuthz, createAdditionalRouteAuthz, additionalRouteResource, ADDITIONAL_ROUTE_PREFIX }
