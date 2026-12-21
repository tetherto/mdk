'use strict'

const crypto = require('crypto')
const { STATUS_CODES } = require('http')
const { pipeToResponse, resolveAppTimeout, resolveStreamBufferBytes, runtimeKey, actorToken, accountToken } = require('@tetherto/mdk-app-runtime')
const { cachedRoute } = require('./server/lib/cachedRoute')
const { send200 } = require('./server/lib/send200')
const { createAuthHook, canOverwriteCache } = require('./security')
const { createRouteAuthz } = require('./authz')
const { assertRouteSchemaSafe } = require('./route-schema')

// Only ERR_* codes and Fastify's own 4xx errors (validation, content type,
// body size) describe the request; any other message can carry internals, so
// the client gets the status text and the log gets the error.
function errorResponse (err, log) {
  const statusCode = Number.isInteger(err.statusCode) && err.statusCode >= 400 ? err.statusCode : 400
  const error = STATUS_CODES[statusCode] || 'Bad Request'
  const isSafe = /^ERR_/.test(err.message) || (/^FST_/.test(err.code) && statusCode < 500)
  if (!isSafe && !err.remote) log?.error(err)
  return { statusCode, error, message: isSafe ? err.message : error }
}

function _extractCacheKeyParts (fields, req) {
  return fields.map(field => {
    const parts = field.split('.')
    return parts.reduce((obj, key) => (obj != null ? obj[key] : undefined), req)
  })
}

// JSON with object keys sorted, so the same identity always hashes the same
// whatever order the verifier built it in.
function _stableStringify (value) {
  if (Array.isArray(value)) return `[${value.map(v => _stableStringify(v ?? null)).join(',')}]`
  if (value && typeof value === 'object' && typeof value.toJSON !== 'function') {
    return `{${Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => `${JSON.stringify(k)}:${_stableStringify(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

// A cache key component for the verified caller of an `auth: true` route, so
// two identities never share a cached response or an in-flight call.
function _identityCacheKey (req) {
  return 'id:' + crypto.createHash('sha256').update(_stableStringify(req._info || {})).digest('hex')
}

// The caller's credentials stay at the Gateway: the authVerifier already turned
// them into the identity, and app code must not be able to replay them.
const CREDENTIAL_HEADERS = ['authorization', 'proxy-authorization', 'cookie']

function _appRequest (req) {
  const headers = { ...req.headers }
  for (const name of CREDENTIAL_HEADERS) delete headers[name]
  return { params: req.params, query: req.query, body: req.body, headers }
}

// Aborts when the client goes away before its response finished, so a request
// nobody waits for is not forwarded.
function _disconnectSignal (rep) {
  const ac = new AbortController()
  rep.raw.once('close', () => { if (!rep.raw.writableFinished) ac.abort() })
  return ac.signal
}

// One call to the app's runtime: `method` is 'invoke' (unary) or 'stream'. The
// runtime takes `{ params, query, body, headers }` from `req`; the identity the
// authVerifier set (none on an open route) travels beside it, and so does a
// signed-in operator's authority (`actor`, see authz.js) or a service account
// (`account`): never the operator's or the account's own token, which stays in
// the Gateway, but that token delegated to this app's service account
// (actorToken / accountToken in @tetherto/mdk-app-runtime) — short-lived,
// refused by the Gateway itself, and good at the Kernel only from this app.
async function _forward (client, app, route, method, req, timeoutMs, signal, authority) {
  const key = await runtimeKey(app)
  const actor = req._actorToken ? await actorToken(authority, req._actorToken, app.name) : null
  const account = req._accountToken ? await accountToken(authority, req._accountToken, app.name) : undefined
  return client[method](key, route.id, _appRequest(req), { identity: req._info || {}, actor, account, timeoutMs, signal })
}

// Mounts an app's route table (`app.routes`) under `app.mount` (default
// `/apps/<name>`) and forwards every request to the app's runtime over HRPC.
//
// opts.authority (see authority.js): every route of the app needs a bearer
// token and a spec.rbac rule for its resource and verb (authz.js), checked
// after the Host check and rate limit (so failed tokens are throttled too) and
// before body validation, the cache and the forward; `auth` and `permissions`
// on a route no longer matter. The verified identity reaches the app runtime
// as the call's `identity`, and a user's token, delegated to the app, as its `actor`, and a service account's, delegated the same way, as its `account`.
//
// Without an authority, the older opts.authVerifier: async (request, route) =>
// identity | false. Every `auth: true` route gets a route-level preParsing hook
// that runs it: after the Host check and rate limit (onRequest, so failed
// attempts are throttled too), before body parsing, validation, the cache and
// the forward. With no verifier those routes answer 401. Routes without
// `auth: true` stay open.
function buildFastifyRoutes (app, client, ctx, opts = {}) {
  const mount = app.mount || `/apps/${app.name}`
  const timeoutMs = resolveAppTimeout(ctx.conf)
  const prefix = mount === '/' ? '' : mount

  return app.routes.map(route => {
    const fastifyRoute = {
      method: route.method,
      // A route at "/" answers at the mount itself (/apps/<name>), not only with a trailing slash.
      url: prefix && route.path === '/' ? prefix : prefix + route.path
    }

    if (route.schema) {
      // Compiled by this process's Ajv: no regular expressions (route-schema.js).
      // The worker leaves out an app that fails this before it gets here; a
      // direct caller gets the error instead of a schema Ajv must not run.
      assertRouteSchemaSafe(app.name, route)
      fastifyRoute.schema = route.schema
    }

    if (opts.authority) {
      const authz = createRouteAuthz(app, route, opts.authority)
      fastifyRoute.preParsing = authz.preParsing
      fastifyRoute.preValidation = authz.preValidation
    } else if (route.auth === true) {
      fastifyRoute.preParsing = createAuthHook(opts.authVerifier || null, Object.freeze({
        id: route.id,
        method: route.method,
        path: route.path,
        app: app.name,
        permissions: Array.isArray(route.permissions) ? Object.freeze([...route.permissions]) : undefined
      }))
    }

    // A stream route owns the raw ServerResponse. The reply is hijacked so
    // Fastify never serializes; the boundary catch is load-bearing — a
    // rejection after hijack() is otherwise swallowed (reply.sent is true)
    // and the socket stays open forever.
    if (route.stream === true) {
      fastifyRoute.handler = async (req, rep) => {
        const signal = _disconnectSignal(rep)
        rep.hijack()
        const raw = rep.raw
        try {
          const aborted = await pipeToResponse(await _forward(client, app, route, 'stream', req, timeoutMs, signal, opts.authority), raw)
          // The head (a 200) is already sent, so the HTTP client sees only a
          // truncated body; the hijacked reply gets no Fastify completion line.
          // A client that disconnects takes this path too and is not logged.
          if (aborted && aborted.code === 'ERR_APP_STREAM_OVERFLOW') {
            req.log?.warn({ app: app.name, routeId: route.id, code: aborted.code }, 'stream response truncated: the HTTP client read too slowly')
          }
        } catch (err) {
          if (!raw.headersSent) {
            const body = errorResponse(err, req.log)
            raw.writeHead(body.statusCode, { 'content-type': 'application/json' })
            raw.end(JSON.stringify(body))
          } else if (!raw.writableEnded) {
            raw.end()
          }
        }
      }
      return fastifyRoute
    }

    const cacheFields = route.cache

    fastifyRoute.handler = async (req, rep) => {
      // A cached call is shared by every request waiting on its key, so one
      // client leaving must not abort it.
      const signal = Array.isArray(cacheFields) ? undefined : _disconnectSignal(rep)
      const forward = () => _forward(client, app, route, 'invoke', req, timeoutMs, signal, opts.authority)

      let result
      if (cacheFields && Array.isArray(cacheFields)) {
        const keyParts = [app.name, route.id, ..._extractCacheKeyParts(cacheFields, req)]
        // Per caller on a checked route: the response may depend on who asked.
        if (opts.authority || route.auth === true) keyParts.push(_identityCacheKey(req))
        result = await cachedRoute(
          ctx,
          keyParts,
          route.path,
          forward,
          // A forced refresh is honoured only for a caller the authVerifier
          // vouched for and granted OVERWRITE_CACHE_PERM; a bare header is not proof.
          String(req.query?.overwriteCache) === 'true' && canOverwriteCache(req)
        )
      } else {
        result = await forward()
      }

      return send200(rep, result)
    }

    return fastifyRoute
  })
}

module.exports = { buildFastifyRoutes, errorResponse, resolveAppTimeout, resolveStreamBufferBytes, runtimeKey }
