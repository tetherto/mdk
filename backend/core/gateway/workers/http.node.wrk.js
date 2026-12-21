'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const async = require('async')
const LRU = require('lru')
const TetherWrkBase = require('@tetherto/tether-wrk-base/workers/base.wrk.tether')
const createLogger = require('debug')
const debug = createLogger('store:aggr')
const { createRuntimeClient, getOrCreateSeed, resolvePluginDir, dhtPortOpts } = require('@tetherto/mdk-app-runtime')
const { loadPlugin } = require('@tetherto/mdk-app-runtime/lib/plugin-loader')
const { localAuthority, remoteAuthority } = require('@tetherto/mdk-app-runtime/lib/authority')
const { buildFastifyRoutes, errorResponse, resolveAppTimeout, resolveStreamBufferBytes } = require('./lib/plugin-adapter')
const { appRouteSchemaError } = require('./lib/route-schema')
const { createAdditionalRouteAuthz } = require('./lib/authz')
const { createAuthRoutes } = require('./lib/auth-routes')
const { fastifyLoggerOptions, createStatusProbeCheck, gatewayLogger } = require('./lib/logger')
const { resolveSecurityOptions, rateLimitPluginOptions, trustProxyWarning, authRateLimitProxyWarning, buildHostAllowlist, createHostCheck } = require('./lib/security')
const { resolveStoreDir } = require('./lib/utils')
const { HttpServer, resolveHost } = require('../lib/http-server')

// What enforces spec.rbac at this Gateway, from its ctx: given outright
// (ctx.authority), the in-process Kernel's own issuer and policy (ctx.kernel),
// or a Kernel in another process (ctx.kernelKey) reached as the Gateway's
// service account (ctx.gatewayCredential), dialing with `keyPair()`: a Kernel
// admits this Gateway by its net facility's DHT key (gateway.pub). None: the
// older authVerifier path.
// Whether resolveAuthority will find something to enforce spec.rbac with,
// without building it (it may dial a Kernel).
function hasAuthority (ctx) {
  return Boolean(ctx.authority || (ctx.kernel && ctx.kernel.identity && ctx.kernel.rbac) || (ctx.gatewayCredential && ctx.kernelKey))
}

/**
 * Refuses to start a Gateway that would forward app routes with no check on
 * the caller: apps mounted, no authority (spec.rbac) and no authVerifier.
 * Such a Gateway used to come up anyway, with every route lacking `auth:
 * true` open and running as the app's service account; the usual cause is a
 * kernelKey passed without the gatewayCredential that builds the authority.
 * `allowUnauthenticated: true` keeps that for a local test or demo.
 */
function assertAppsAreGuarded (apps, ctx, security) {
  if (!apps.length || hasAuthority(ctx) || security.authVerifier || security.allowUnauthenticated) return
  const cause = ctx.kernelKey && !ctx.gatewayCredential
    ? ' A kernelKey was given without a gatewayCredential, so spec.rbac is not enforced.'
    : ''
  throw new Error(`ERR_GATEWAY_AUTH_REQUIRED: ${apps.length} app(s) are mounted but nothing checks their callers.${cause} Pass kernel, kernelKey with gatewayCredential, or authority (spec.rbac); or an authVerifier; or allowUnauthenticated: true for a local test`)
}

function resolveAuthority (ctx, keyPair) {
  if (ctx.authority) return ctx.authority
  if (ctx.kernel && ctx.kernel.identity && ctx.kernel.rbac) return localAuthority(ctx.kernel)
  if (ctx.gatewayCredential && ctx.kernelKey) {
    const { createMdkClient } = require('@tetherto/mdk-client')
    return remoteAuthority({
      client: createMdkClient({
        kernelKey: ctx.kernelKey,
        kernelKeyPair: keyPair,
        kernelCredential: ctx.gatewayCredential,
        ...(ctx.kernelBootstrap ? { kernelBootstrap: ctx.kernelBootstrap } : {}),
        ...(ctx.kernelDhtHost ? { kernelDhtHost: ctx.kernelDhtHost } : {})
      })
    })
  }
  return null
}

// Publishes the key app runtimes allow-list. The directory is private to this
// user and the file is not group/other-writable (runtimes refuse one that is),
// and it is replaced atomically so a runtime never reads half a key.
function writeGatewayKeyFile (file, key) {
  writeFileAtomic(file, key, 0o644) // the umask may narrow it; never widened past 0o644
}

// The `mdk status` probe token: readable by the owner only.
function writePrivateFile (file, content) {
  writeFileAtomic(file, content, 0o600)
}

function writeFileAtomic (file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, content, { mode, flag: 'wx' })
    fs.chmodSync(tmp, mode)
    fs.renameSync(tmp, file)
  } catch (err) {
    try { fs.unlinkSync(tmp) } catch {}
    throw err
  }
}

// The gateway's DHT settings: ctx.kernelBootstrap / ctx.kernelDhtHost from
// startGateway, or the same names as CLI flags (a comma-separated string) when
// the gateway is spawned as a service.
function resolveDhtOpts (ctx) {
  let bootstrap = ctx.kernelBootstrap
  if (typeof bootstrap === 'string') bootstrap = bootstrap.split(',').map(s => s.trim()).filter(Boolean)
  const out = {}
  if (Array.isArray(bootstrap)) out.bootstrap = bootstrap
  if (ctx.kernelDhtHost) out.host = String(ctx.kernelDhtHost)
  return Object.assign(out, dhtPortOpts(out.bootstrap))
}

class WrkServerHttp extends TetherWrkBase {
  constructor (conf, ctx) {
    super(conf, ctx)

    if (!ctx.port) {
      throw new Error('ERR_HTTP_PORT_INVALID')
    }

    this.storeDir = 'http'
    this.prefix = `${this.wtype}-${ctx.port}`
    this.queuedRequests = new Map()

    this.init()
    this.start()
  }

  init () {
    super.init()

    const storeFac = (this.conf.init?.facilities || []).find(([, mod, name]) => mod === '@tetherto/hp-svc-facs-store' && name === 's0')
    if (storeFac) storeFac[4] = { ...storeFac[4], storeDir: resolveStoreDir(storeFac[4].storeDir, this.ctx) }

    // Every DHT node this gateway starts uses the same bootstrap list and bind
    // interface: the net facility (the key a Kernel and Workers admit), the
    // Kernel client and the app runtime client. Without this the net facility
    // would join the public HyperDHT even on a private network.
    this._dhtOpts = resolveDhtOpts(this.ctx)
    if (this._dhtOpts.bootstrap) this.ctx.kernelBootstrap = this._dhtOpts.bootstrap
    const netFac = (this.conf.init?.facilities || []).find(([, mod, name]) => mod === '@tetherto/hp-svc-facs-net' && name === 'r0')
    if (netFac && Object.keys(this._dhtOpts).length) {
      const base = netFac[4]
      netFac[4] = () => {
        const opts = typeof base === 'function' ? base.call(this) : { ...base }
        return { ...opts, dhtOpts: { ...(opts.dhtOpts || {}), ...this._dhtOpts } }
      }
    }

    // Validated up front so a bad option fails the boot, not the first request.
    this._security = resolveSecurityOptions(this.conf, this.ctx)
    resolveAppTimeout(this.conf)
    this._maxStreamBufferBytes = resolveStreamBufferBytes(this.conf)

    for (const [label, maxAge] of [['10s', 10000], ['15s', 15000], ['30s', 30000], ['1m', 60000], ['15m', 60000 * 15]]) {
      this[`lru_${label}`] = new LRU({ max: 10000, maxAge })
    }

    // `mdk status` sends this token to keep its probe out of the request log
    // (workers/lib/logger.js); it is written to ctx.statusProbeTokenFile at start.
    this._statusProbeToken = this.ctx.statusProbeTokenFile ? crypto.randomBytes(32).toString('hex') : null

    // The gateway owns its Fastify server (lib/http-server.js). It serves only
    // what its apps and caller declare: there is no default route.
    this.httpServer = new HttpServer({
      port: this.ctx.port,
      host: resolveHost(this.conf, this.ctx),
      logger: fastifyLoggerOptions(this.conf),
      disableRequestLogging: createStatusProbeCheck(this._statusProbeToken),
      trustProxy: this._security.trustProxy,
      bodyLimit: this._security.bodyLimit,
      // Static serving is opt-in: only when common.json sets staticRootPath.
      staticRootPath: this.conf.staticRootPath,
      staticOn404File: 'index.html',
      // With the global rate limit off, the plugin may still be registered for
      // the sign-in routes' own limit; the 404 page stays unlimited then.
      rateLimitNotFound: Boolean(this._security.rateLimit)
    })

    // ctx.apps (`{ name, appDir, keyFile, mount? }`) is the complete inventory
    // of a gateway's app routes. Each app runs in its own runtime process: only
    // its route table is read here, and every request is forwarded over HRPC.
    const apps = (this.ctx.apps || []).map(app => ({
      ...app,
      routes: loadPlugin(resolvePluginDir(app.appDir), undefined, { handlers: false }).routes
    }))
    // An app whose route schema the Gateway's Ajv must not run (a regular
    // expression, an unsafe format, a $ref it cannot follow: route-schema.js)
    // is refused alone, at boot: none of its routes is mounted, so they answer
    // 404 as a path no app serves does, and every other app and /auth/* are
    // served. this._refusedApps keeps each refusal for the log and the caller,
    // and status.refusedApps hands it to whoever started this Gateway
    // (startGateway's handle; mdk run prints it), so it is seen past the log.
    this._refusedApps = []
    this._apps = apps.filter(app => {
      const err = appRouteSchemaError(app)
      if (!err) return true
      this._refusedApps.push({ name: app.name, error: err.message })
      gatewayLogger(this.conf).error({ app: app.name, code: 'ERR_GATEWAY_ROUTE_SCHEMA_PATTERN' }, `app "${app.name}" is not served: ${err.message}`)
      return false
    })
    // A malformed config.public / config.rbac on an additional route fails the boot here too.
    if (hasAuthority(this.ctx)) for (const r of this.ctx.additionalRoutes || []) createAdditionalRouteAuthz(r, {})
    this._runtimeClient = null
    assertAppsAreGuarded(this._apps, this.ctx, this._security)

    // onReady callbacks from plugin contexts (plugin-gateway.js): queued until
    // the listener is up, run at once after that.
    this._gatewayReady = false
    this._readyWaiters = []
  }

  /** Run `fn` once this Gateway is serving: at once if it already is. Errors are logged, never thrown. */
  onGatewayReady (fn) {
    if (typeof fn !== 'function') throw new Error('ERR_GATEWAY_ON_READY_INVALID: onReady takes a function')
    if (this._gatewayReady) this._runReady(fn)
    else this._readyWaiters.push(fn)
  }

  _runReady (fn) {
    Promise.resolve().then(fn).catch((err) => gatewayLogger(this.conf).error({ err }, 'a plugin onReady callback failed'))
  }

  debugGeneric (msg) {
    debug(`[HTTP/${this.ctx.shard}]`, ...arguments)
  }

  _start (cb) {
    async.series([
      next => { super._start(next) },
      async () => {
        await this.net_r0.startRpcServer()

        const httpd = this.httpServer
        const security = this._security
        const log = gatewayLogger(this.conf)
        this.status.refusedApps = this._refusedApps.map(r => ({ ...r }))

        // Registered before any route so their onRoute/onRequest hooks cover
        // every plugin and additional route.
        if (security.helmet) httpd.addPlugin(require('@fastify/helmet'), security.helmet)
        else log.warn('security headers (helmet) are disabled')
        const rateLimit = rateLimitPluginOptions(security)
        if (rateLimit) httpd.addPlugin(require('@fastify/rate-limit'), rateLimit)
        if (!security.rateLimit) log.warn(`rate limiting is disabled${security.authRateLimit ? ' (except on the sign-in routes: authRateLimit)' : ''}`)
        const proxyWarning = trustProxyWarning(security.trustProxy)
        if (proxyWarning) log.warn(proxyWarning)

        const hostAllowlist = buildHostAllowlist(security.allowedHosts, {
          port: String(this.ctx.port),
          host: httpd.opts.host
        })
        if (hostAllowlist) httpd.addHook('onRequest', createHostCheck(hostAllowlist))
        else log.warn('allowedHosts contains "*": the Host check is off, so DNS rebinding is not blocked')

        // spec.rbac at the Gateway: sign-in routes, and a token plus a rule on every app route.
        const authority = resolveAuthority(this.ctx, () => this.net_r0.dht.defaultKeyPair)
        this._authority = authority
        if (authority) {
          await authority.start()
          createAuthRoutes(authority, { rateLimit: security.authRateLimit, keyGenerator: security.rateLimit?.keyGenerator, allowList: security.rateLimit?.allowList, ipv6Subnet: security.rateLimit?.ipv6Subnet }).forEach(r => httpd.addRoute(r))
          const signInProxyWarning = authRateLimitProxyWarning(security)
          if (signInProxyWarning) log.warn(signInProxyWarning)
        }

        // The caller's raw Fastify routes. Under spec.rbac each needs a token and
        // a rule, as an app route does, unless it sets config.public: true
        // (authz.js createAdditionalRouteAuthz). Without an authority they are
        // mounted as given: the caller guards them.
        const additionalRoutes = this.ctx.additionalRoutes || []
        for (const r of additionalRoutes) httpd.addRoute(authority ? createAdditionalRouteAuthz(r, authority) : r)
        const openExtra = additionalRoutes.filter(r => !authority || r.config?.public === true).map(r => `${[].concat(r.method).join('|')} ${r.url ?? r.path}`)
        if (openExtra.length) log.warn(`${openExtra.length} additionalRoutes answer any caller (${openExtra.join(', ')})${authority ? ': they set config.public' : ': there is no spec.rbac authority to check them'}`)

        if (this._apps.length || this.ctx.gatewayKeyFile) {
          // One stable key, across restarts, for every app runtime to allow-list.
          const seed = getOrCreateSeed(path.join(this.ctx.root, 'identity', 'seedRuntimeClient'))
          this._runtimeClient = createRuntimeClient({
            seed,
            bootstrap: this._dhtOpts.bootstrap,
            dhtHost: this._dhtOpts.host,
            maxStreamBufferBytes: this._maxStreamBufferBytes
          })
          await this._runtimeClient.connect()
        }

        for (const app of this._apps) {
          buildFastifyRoutes(app, this._runtimeClient, this, { authority, authVerifier: security.authVerifier }).forEach(r => {
            httpd.addRoute(r)
          })
        }

        // A route's `permissions` are input to an authVerifier only; under
        // spec.rbac they gate nothing, which an author would otherwise not see.
        if (authority) {
          const ignored = this._apps.flatMap(a => a.routes.filter(r => r.permissions !== undefined).map(r => `${a.name}/${r.id}`))
          if (ignored.length) log.warn(`spec.rbac ignores route permissions: ${ignored.length} route(s) set them and they gate nothing (${ignored.join(', ')}); declare verb or resourceName and grant the route in spec.rbac`)
        }

        if (!authority) {
          // Without spec.rbac only `auth: true` routes are checked; name the rest.
          const open = this._apps.flatMap(a => a.routes.filter(r => r.auth !== true).map(r => `${a.name}/${r.id}`))
          if (open.length) log.warn(`no spec.rbac authority: ${open.length} app route(s) without auth: true are open to any caller (${open.join(', ')})`)
          if (!security.authVerifier) {
            const closed = this._apps.flatMap(a => a.routes.filter(r => r.auth === true).map(r => r.id))
            if (closed.length) log.warn(`no authVerifier configured: ${closed.length} auth: true route(s) answer 401 (${closed.join(', ')})`)
            if (this._apps.length) log.warn('allowUnauthenticated is set: this Gateway checks no caller; never run it beyond a local test')
          }
        }

        httpd.setErrorHandler((err, request, reply) => {
          const body = errorResponse(err, request.log)
          reply.status(body.statusCode).send(body)
        })

        // Before listening, so a probe that reaches this Gateway reads its token, not a previous run's.
        if (this._statusProbeToken) writePrivateFile(this.ctx.statusProbeTokenFile, this._statusProbeToken)

        await httpd.start()

        // The net facility's DHT client key; startGateway publishes it to the
        // trusted-keys dir as gateway.pub. App routes use appClientKey below.
        this.status.rpcClientKey = this.net_r0.dht.defaultKeyPair.publicKey.toString('hex')

        // The key app runtimes allow-list (their allowedKeyFiles), published
        // once the listener is up.
        if (this._runtimeClient) {
          this.status.appClientKey = this._runtimeClient.publicKey.toString('hex')
          if (this.ctx.gatewayKeyFile) {
            writeGatewayKeyFile(this.ctx.gatewayKeyFile, this.status.appClientKey)
          }
        }
        this.saveStatus()

        this._gatewayReady = true
        for (const fn of this._readyWaiters.splice(0)) this._runReady(fn)
      }
    ], cb)
  }

  _stop (cb) {
    async.series([
      // Stop taking requests first and let in-flight ones finish while the
      // runtime client and authority they use are still open.
      async () => { if (this.httpServer) await this.httpServer.close() },
      next => { super._stop(next) },
      async () => {
        const client = this._runtimeClient
        this._runtimeClient = null
        if (client) await client.close()
        const authority = this._authority
        this._authority = null
        if (authority) await authority.close()
      },
      async () => { this._removeStatusProbeToken() }
    ], cb)
  }

  // A stopped Gateway leaves no token behind. Removed only while it still holds
  // this Gateway's token: a newer Gateway on the same project may have replaced it.
  _removeStatusProbeToken () {
    const file = this.ctx.statusProbeTokenFile
    if (!this._statusProbeToken || !file) return
    try {
      if (fs.readFileSync(file, 'utf8').trim() === this._statusProbeToken) fs.unlinkSync(file)
    } catch {}
  }
}

module.exports = WrkServerHttp
module.exports.resolveAuthority = resolveAuthority
module.exports.hasAuthority = hasAuthority
module.exports.assertAppsAreGuarded = assertAppsAreGuarded
module.exports.writeGatewayKeyFile = writeGatewayKeyFile
module.exports.resolveDhtOpts = resolveDhtOpts
