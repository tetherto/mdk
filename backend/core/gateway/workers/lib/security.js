'use strict'

// HTTP hardening for the gateway: which callers reach an `auth: true` route,
// which Host headers are served, and the Fastify-level limits. Every option is
// read from the worker ctx first (what startGateway passes) and then from the
// gateway's common.json, so both programmatic and file-configured gateways get
// the same switches. Defaults are the safe side of each.

const { parse: parseDuration } = require('@lukeed/ms')

const DEFAULT_BODY_LIMIT = 1048576 // 1 MiB, Fastify's own default made explicit
// An ERR_* error, so errorResponse forwards the code instead of masking and
// logging every 429 as an unexpected failure.
const _rateLimitedError = (request, context) => Object.assign(new Error('ERR_RATE_LIMITED'), { statusCode: context.statusCode })
const DEFAULT_RATE_LIMIT = {
  max: 300,
  timeWindow: '1 minute',
  errorResponseBuilder: _rateLimitedError
}
// The sign-in routes that check a secret (/auth/login, /auth/token) get their
// own, much lower limit, so the global one is no budget for password spraying.
// It counts per client IP and account (the username, or the service account an
// assertion names), so ten bad attempts by one client behind a NAT or an
// unconfigured proxy do not lock out every other user on that address; and
// each address has a ceiling over all accounts, `maxPerAddress` (ten times
// `max` by default), so rotating names buys no unlimited attempts; and each
// account has a ceiling over all addresses, `maxPerAccount` (five times `max`
// by default), so many addresses buy no unlimited guesses at one account
// either. That ceiling is also how far a caller spread over many addresses can
// keep one account from signing in for a window, which is why it sits above
// `max`. Each route counts in its own buckets, in place of the global one
// (auth-routes.js).
// /auth/refresh takes a 256-bit refresh token nobody can guess, and every open
// tab of every operator behind one NAT calls it, so it stays on the global limit.
const DEFAULT_AUTH_RATE_LIMIT = Object.freeze({ max: 10, timeWindow: '1 minute' })
const AUTH_RATE_LIMIT_ADDRESS_FACTOR = 10
const AUTH_RATE_LIMIT_ACCOUNT_FACTOR = 5
// Helmet's defaults, minus upgrade-insecure-requests: a UI served from
// staticRootPath over plain http on a LAN address would otherwise have every
// asset rewritten to an https URL nothing answers.
const DEFAULT_HELMET = {
  contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } }
}
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']
const WILDCARD_BIND = new Set(['0.0.0.0', '::', '[::]'])

// The permission an identity must carry for `?overwriteCache=true` to skip a
// cached response. Only an identity the authVerifier returned can carry it.
const OVERWRITE_CACHE_PERM = 'cache:overwrite'

function _pick (name, conf, ctx) {
  if (ctx && ctx[name] !== undefined) return ctx[name]
  if (conf && conf[name] !== undefined) return conf[name]
  return undefined
}

// Off unless set. Give the proxy's address, CIDR or a list of them (array or
// comma-separated string): the client IP is then the X-Forwarded-For entry that
// proxy appended. A function decides per address. true trusts every hop, so the
// client IP is the left-most entry, which the client writes: it can pick its own
// IP for the rate limit (and its own X-Forwarded-Host and -Proto). true is
// accepted, for a proxy that overwrites X-Forwarded-For, but warned about at
// boot (trustProxyWarning). The CLI's 'true'/'false' strings become booleans.
// A hop count is refused: Fastify 5 treats a number as trusting no proxy, so
// every client would share the proxy's IP and its rate-limit bucket. A digit
// string (the CLI's --trust-proxy 1) is a hop count too, not an address.
function _trustProxy (value) {
  if (value === undefined || value === null || value === 'false') return false
  if (value === 'true') return true
  if (typeof value === 'number' || (typeof value === 'string' && /^\s*\d+\s*$/.test(value))) {
    throw new Error(`ERR_GATEWAY_TRUST_PROXY_INVALID: a hop count (${String(value).trim()}) trusts no proxy in Fastify 5; give the proxy's address or CIDR (e.g. "10.0.0.1" or "10.0.0.0/8")`)
  }
  return value
}

// The per-route limit of the sign-in routes: false (they fall under the global
// rateLimit only), or `{ max, timeWindow, maxPerAddress?, maxPerAccount? }` merged over the
// default. Only these keys: everything else (the address keyGenerator,
// allowList, the 429 body) comes from the global rateLimit, as
// @fastify/rate-limit merges a route's config over it.
function _authRateLimit (value) {
  if (value === false || value === 'false') return false
  if (value === undefined || value === null) return { ...DEFAULT_AUTH_RATE_LIMIT }
  const invalid = (why) => new Error(`ERR_GATEWAY_AUTH_RATE_LIMIT_INVALID: ${why}`)
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('authRateLimit must be false or { max, timeWindow, maxPerAddress, maxPerAccount }')
  const unknown = Object.keys(value).filter(k => !['max', 'timeWindow', 'maxPerAddress', 'maxPerAccount'].includes(k))
  if (unknown.length) throw invalid(`authRateLimit takes only max, timeWindow, maxPerAddress and maxPerAccount (got ${unknown.join(', ')})`)
  const out = { ...DEFAULT_AUTH_RATE_LIMIT, ...value }
  if (!Number.isInteger(out.max) || out.max <= 0) throw invalid('authRateLimit.max must be a positive integer')
  if (out.maxPerAddress !== undefined && (!Number.isInteger(out.maxPerAddress) || out.maxPerAddress < out.max)) {
    throw invalid('authRateLimit.maxPerAddress must be an integer no lower than max')
  }
  if (out.maxPerAccount !== undefined && (!Number.isInteger(out.maxPerAccount) || out.maxPerAccount < out.max)) {
    throw invalid('authRateLimit.maxPerAccount must be an integer no lower than max')
  }
  // A string goes through the parser @fastify/rate-limit itself uses, so what
  // passes here is what it will apply: 'garbage', '-1 minute' or '0 ms' would
  // otherwise reach it and leave the sign-in routes with no usable window.
  const tw = out.timeWindow
  const ms = typeof tw === 'string' ? parseDuration(tw) : tw
  if (!(Number.isFinite(ms) && ms >= 1)) {
    throw invalid(`authRateLimit.timeWindow must be a positive number of milliseconds or a duration string such as "1 minute" (got ${JSON.stringify(tw)})`)
  }
  return out
}

// What the gateway registers @fastify/rate-limit with: the global limit, or,
// with that switched off, the plugin alone (global: false) so the sign-in
// routes' own limit still applies. null when neither is on.
function rateLimitPluginOptions (security) {
  if (security.rateLimit) return security.rateLimit
  if (security.authRateLimit) return { global: false, errorResponseBuilder: _rateLimitedError }
  return null
}

// The boot warning for a trustProxy that lets a client choose its own IP, or
// null. Logged beside the warnings for a disabled rate limit, helmet or Host check.
function trustProxyWarning (trustProxy) {
  if (trustProxy !== true) return null
  return 'trustProxy is true: a client can set its own IP (and so its rate-limit bucket) with X-Forwarded-For; set it to the proxy\'s address or CIDR instead'
}

// The boot warning for a sign-in limit that counts per address while the
// Gateway trusts no proxy, or null. Behind a proxy, every client then has the
// proxy's address: the per-account limit still separates users, but the
// per-address ceiling (maxPerAddress) is one budget for everyone behind it.
function authRateLimitProxyWarning (security) {
  if (!security.authRateLimit || security.trustProxy) return null
  const perAddress = security.authRateLimit.maxPerAddress ?? security.authRateLimit.max * AUTH_RATE_LIMIT_ADDRESS_FACTOR
  return `authRateLimit is on and trustProxy is off: behind a reverse proxy every client has the proxy's address, so all sign-ins through it share one budget of ${perAddress} attempts per window on /auth/login and /auth/token; set trustProxy to the proxy's address or CIDR (no proxy: ignore this)`
}

// There is no built-in verifier: the loopback one that made every local caller
// the operator ('local') was a bypass of spec.rbac. A Gateway with an authority
// (see authority.js) checks every route against spec.rbac; one without may take
// an integrator's own verifier function for `auth: true` routes.

function resolveSecurityOptions (conf = {}, ctx = {}) {
  // A function from ctx. A name (the removed 'loopback') is refused, loudly, so a
  // config that relied on it does not quietly lose its auth.
  const authVerifier = ctx.authVerifier ?? conf.authVerifier
  if (typeof authVerifier === 'string') {
    throw new Error(`ERR_GATEWAY_AUTH_VERIFIER_INVALID: there are no built-in verifiers ("${authVerifier}" was removed); spec.rbac governs every route of a Gateway started with a Kernel or a gatewayCredential`)
  }
  if (authVerifier != null && typeof authVerifier !== 'function') {
    throw new Error('ERR_GATEWAY_AUTH_VERIFIER_INVALID: authVerifier must be a function')
  }

  // worker.js CLI flags (--allowed-hosts a,b --body-limit 2097152
  // --trust-proxy true) arrive as strings.
  let allowedHosts = _pick('allowedHosts', conf, ctx)
  if (typeof allowedHosts === 'string') allowedHosts = allowedHosts.split(',').map(h => h.trim()).filter(Boolean)
  if (allowedHosts !== undefined && !Array.isArray(allowedHosts)) {
    throw new Error('ERR_GATEWAY_ALLOWED_HOSTS_INVALID: allowedHosts must be an array of host names')
  }

  // buildHostAllowlist turns the Host check off for '*'.
  const hostCheckActive = !(allowedHosts || []).includes('*')

  let bodyLimit = _pick('bodyLimit', conf, ctx) ?? DEFAULT_BODY_LIMIT
  if (typeof bodyLimit === 'string' && /^\d+$/.test(bodyLimit)) bodyLimit = Number(bodyLimit)
  if (!Number.isInteger(bodyLimit) || bodyLimit <= 0) {
    throw new Error('ERR_GATEWAY_BODY_LIMIT_INVALID: bodyLimit must be a positive integer (bytes)')
  }

  const rateLimit = _pick('rateLimit', conf, ctx)
  const authRateLimit = _authRateLimit(_pick('authRateLimit', conf, ctx))
  const helmet = _pick('helmet', conf, ctx)

  // A Gateway that mounts apps with neither an authority nor an authVerifier
  // checks no caller at all, and refuses to start unless this is set (a local
  // test or demo). The CLI's 'true' string counts.
  const allowUnauthenticated = _pick('allowUnauthenticated', conf, ctx)

  return {
    authVerifier: authVerifier || null,
    allowUnauthenticated: allowUnauthenticated === true || allowUnauthenticated === 'true',
    allowedHosts: allowedHosts || [],
    hostCheckActive,
    trustProxy: _trustProxy(_pick('trustProxy', conf, ctx)),
    bodyLimit,
    // false switches a layer off; an object is merged over the defaults.
    rateLimit: rateLimit === false ? false : { ...DEFAULT_RATE_LIMIT, ...(rateLimit || {}) },
    authRateLimit,
    helmet: helmet === false ? false : { ...DEFAULT_HELMET, ...(helmet || {}) }
  }
}

// Splits a Host header (or an allowlist entry) into a lower-cased hostname and
// an optional port, keeping IPv6 literals bracketed: "[::1]:3000" → ["[::1]", "3000"].
function _splitHost (value) {
  const v = String(value).trim().toLowerCase()
  const m = v.startsWith('[') ? v.match(/^(\[[^\]]*\])(?::(\d+))?$/) : v.match(/^([^:]+)(?::(\d+))?$/)
  if (!m) return null
  return { hostname: m[1], port: m[2] || null }
}

// The Host values this gateway answers to. Loopback on the bound port is always
// in, plus the bound address itself when it is a specific one, plus whatever the
// operator lists. An entry with a port matches only that port; one without
// matches the host on any port (a reverse proxy usually drops :443). '*' turns
// the check off.
function buildHostAllowlist (configured, { port, host } = {}) {
  if (configured.includes('*')) return null

  const entries = LOOPBACK_HOSTS.map(h => `${h}:${port}`)
  if (host && !WILDCARD_BIND.has(host)) {
    entries.push(`${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`)
  }
  entries.push(...configured)

  const list = []
  for (const entry of entries) {
    const parsed = _splitHost(entry)
    if (!parsed) throw new Error(`ERR_GATEWAY_ALLOWED_HOSTS_INVALID: "${entry}"`)
    list.push(parsed)
  }
  return list
}

function isHostAllowed (allowlist, hostHeader) {
  if (allowlist === null) return true
  if (!hostHeader) return false
  const got = _splitHost(hostHeader)
  if (!got) return false
  return allowlist.some(e => e.hostname === got.hostname && (e.port === null || e.port === got.port))
}

// onRequest hook: a request whose Host is not this gateway's is refused before
// routing, which is what stops a DNS-rebound page from reading a localhost
// gateway. request.host honours X-Forwarded-Host only when trustProxy is on.
function createHostCheck (allowlist) {
  return async function hostCheck (request) {
    if (!isHostAllowed(allowlist, request.host)) {
      throw Object.assign(new Error('ERR_GATEWAY_HOST_NOT_ALLOWED'), { statusCode: 403 })
    }
  }
}

function _unauthorized () {
  return Object.assign(new Error('ERR_AUTH_UNAUTHORIZED'), { statusCode: 401 })
}

// Route-level preParsing hook for an `auth: true` route. With no verifier the route is
// closed (401); with one, its truthy return is the caller's identity and becomes
// req._info for the controller. A verifier may throw its own 4xx ERR_* (403 for
// a missing permission, say); anything else it throws fails closed as a 401.
function createAuthHook (authVerifier, routeInfo) {
  return async function authHook (request) {
    if (!authVerifier) throw _unauthorized()

    let identity
    try {
      identity = await authVerifier(request, routeInfo)
    } catch (err) {
      const status = err?.statusCode
      if (Number.isInteger(status) && status >= 400 && status < 500 && /^ERR_/.test(err.message)) throw err
      request.log?.error(err)
      throw _unauthorized()
    }

    if (!identity) throw _unauthorized()
    request._info = typeof identity === 'object' ? identity : {}
    request._authenticated = true
  }
}

function canOverwriteCache (request) {
  if (request._authenticated !== true) return false
  const perms = request._info?.perms
  return Array.isArray(perms) && perms.includes(OVERWRITE_CACHE_PERM)
}

module.exports = {
  DEFAULT_BODY_LIMIT,
  DEFAULT_RATE_LIMIT,
  DEFAULT_AUTH_RATE_LIMIT,
  AUTH_RATE_LIMIT_ADDRESS_FACTOR,
  AUTH_RATE_LIMIT_ACCOUNT_FACTOR,
  DEFAULT_HELMET,
  OVERWRITE_CACHE_PERM,
  resolveSecurityOptions,
  rateLimitPluginOptions,
  trustProxyWarning,
  authRateLimitProxyWarning,
  buildHostAllowlist,
  isHostAllowed,
  createHostCheck,
  createAuthHook,
  canOverwriteCache
}
