'use strict'

// The gateway's HTTP server: one Fastify instance the worker fills with
// plugins, hooks, routes and an error handler, then starts and closes. Fastify
// and @fastify/* are pinned and patched by this package directly. Registration
// order: plugins, hooks, static files (and the SPA 404 page), routes, then the
// error handler.

const fs = require('fs')
const path = require('path')
const Fastify = require('fastify')

const LEGACY_CONF_NAME = 'httpd'
const LEGACY_CONF_NS = 'h0'

class HttpServer {
  /**
   * @param {object}  opts
   * @param {number}  opts.port              - Port to listen on (0 picks a free one)
   * @param {string}  [opts.host]            - Address to bind (Fastify's default, localhost, when unset)
   * @param {object|boolean} [opts.logger]   - Fastify logger options
   * @param {boolean|Function} [opts.disableRequestLogging] - Fastify disableRequestLogging (a predicate silences matching requests)
   * @param {*}       [opts.trustProxy]      - Fastify trustProxy
   * @param {number}  [opts.bodyLimit]       - Largest request body in bytes
   * @param {string}  [opts.staticRootPath]  - Serve this directory; static serving is off when unset
   * @param {string}  [opts.staticOn404File] - With staticRootPath: the file (under it) answered, as 404 text/html,
   *                                           for any unmatched path, so an SPA can route client-side
   * @param {string}  [opts.staticPrefix]    - @fastify/static `prefix`
   * @param {object}  [opts.staticConstraints] - @fastify/static `constraints`
   * @param {boolean} [opts.rateLimitNotFound] - false: the static 404 page gets no rate limit even when
   *                                           @fastify/rate-limit is registered (for one registered only
   *                                           for per-route limits)
   */
  constructor (opts = {}) {
    this.opts = opts
    this.server = null
    this._plugins = []
    this._hooks = []
    this._routes = []
    this._errorHandler = null
    this._closing = null
  }

  _assertNotStarted () {
    if (this.server) throw new Error('ERR_GATEWAY_HTTP_SERVER_ALREADY_STARTED')
  }

  addPlugin (plugin, opts) {
    this._assertNotStarted()
    this._plugins.push([plugin, opts])
  }

  addHook (name, handler) {
    this._assertNotStarted()
    this._hooks.push([name, handler])
  }

  addRoute (route) {
    this._assertNotStarted()
    this._routes.push(route)
  }

  setErrorHandler (handler) {
    this._assertNotStarted()
    this._errorHandler = handler
  }

  // Builds the Fastify instance and waits until every plugin has loaded, without
  // binding a port: what start() listens on, and what a test can inject into.
  async ready () {
    this._assertNotStarted()
    const o = this.opts
    const fastify = Fastify({
      logger: o.logger,
      // Fastify 5 deprecates the top-level disableRequestLogging for this.
      logController: o.disableRequestLogging
        ? new Fastify.LogController({ disableRequestLogging: o.disableRequestLogging })
        : undefined,
      trustProxy: o.trustProxy,
      bodyLimit: o.bodyLimit
    })
    this.server = fastify

    // Plugins (helmet, the rate limit) load first, so the onRoute hooks they
    // add cover the static routes registered after them.
    for (const [plugin, opts] of this._plugins) fastify.register(plugin, opts)
    for (const [name, handler] of this._hooks) fastify.addHook(name, handler)

    if (o.staticRootPath) {
      fastify.after(() => {
        fastify.register(require('@fastify/static'), {
          root: o.staticRootPath,
          prefix: o.staticPrefix,
          constraints: o.staticConstraints,
          // A build directory can hold .env, .git or .npmrc; none of it is UI.
          // Ignored, a dotfile path falls through to the 404 below.
          dotfiles: 'ignore'
        })
        if (o.staticOn404File) {
          // The not-found handler is no route, so the rate limit's onRoute hook
          // never sees it: attach its preHandler explicitly.
          // Not when only per-route limits are on (rateLimitNotFound: false).
          const preHandler = typeof fastify.rateLimit === 'function' && o.rateLimitNotFound !== false ? fastify.rateLimit() : undefined
          fastify.setNotFoundHandler(preHandler ? { preHandler } : {}, (request, reply) => {
            return reply.code(404).type('text/html').sendFile(o.staticOn404File)
          })
        }
      })
    }

    const routes = this._routes
    fastify.register(async () => {
      for (const r of routes) fastify.route(r)
    })

    if (this._errorHandler) fastify.setErrorHandler(this._errorHandler)

    await fastify.ready()
    return fastify
  }

  // Resolves with the address Fastify reports (e.g. "http://127.0.0.1:3000").
  async start () {
    const fastify = await this.ready()
    return fastify.listen({ port: this.opts.port, host: this.opts.host })
  }

  // The bound port, once started (useful with port 0).
  get port () {
    const addr = this.server?.server?.address()
    return addr && typeof addr === 'object' ? addr.port : null
  }

  // Stops accepting connections and resolves once in-flight requests finish.
  // Idempotent, and a no-op for a server that never started.
  async close () {
    if (!this.server) return
    if (!this._closing) this._closing = this.server.close()
    await this._closing
  }
}

/**
 * The server section of the legacy facility config, `config/facs/httpd.config.json`
 * (or `<env>.httpd.config.json`, or a `.js` variant, first found wins), under
 * `h0`. Kept so a run dir written before the gateway owned its server still
 * binds where it did. Returns {} when there is no such file.
 */
function readLegacyHttpdConf (root, env) {
  if (!root) return {}
  const dir = path.join(root, 'config', 'facs')
  const candidates = [
    `${env}.${LEGACY_CONF_NAME}.config.json`,
    `${LEGACY_CONF_NAME}.config.json`,
    `${env}.${LEGACY_CONF_NAME}.config.js`,
    `${LEGACY_CONF_NAME}.config.js`
  ].map(f => path.join(dir, f))
  const file = candidates.find(f => fs.existsSync(f))
  if (!file) return {}

  let conf
  try {
    conf = file.endsWith('.js') ? require(file) : JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`ERR_GATEWAY_HTTPD_CONFIG_INVALID: ${file}: ${err.message}`)
  }
  const section = conf && conf[LEGACY_CONF_NS]
  return section && typeof section === 'object' ? section : {}
}

/**
 * The address the gateway binds: ctx.host (a programmatic ctx or the `--host`
 * flag), then `host` in common.json, then `h0.host` in the legacy
 * `config/facs/httpd.config.json`. Unset means Fastify's default (localhost).
 */
function resolveHost (conf = {}, ctx = {}) {
  if (ctx.host !== undefined && ctx.host !== null && ctx.host !== '') return String(ctx.host)
  if (conf.host !== undefined && conf.host !== null && conf.host !== '') return String(conf.host)
  const legacy = readLegacyHttpdConf(ctx.root, ctx.env).host
  return legacy ? String(legacy) : undefined
}

module.exports = { HttpServer, readLegacyHttpdConf, resolveHost }
