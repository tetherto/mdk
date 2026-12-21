'use strict'

// Sign-in at the Gateway, through the Kernel's token issuer:
//
//   POST /auth/login    { username, password }  → access token; refresh token in a cookie
//   POST /auth/token    { assertion }           → a service account's tokens, both in the body
//   POST /auth/refresh  (cookie, or { refreshToken }) → new access token; the refresh token rotates
//   POST /auth/logout   (cookie, or { refreshToken }) → the session ends; the cookie is cleared
//   GET  /auth/me       (bearer)                → the identity the token carries
//
// A browser keeps the access token in memory and never sees the refresh token:
// it lives in an httpOnly, SameSite=Strict cookie scoped to /auth. A client
// without cookies (a script) sends `refreshIn: "body"` at login and
// gets the refresh token in the body instead, then sends it back in the body.

const crypto = require('crypto')
const { GATEWAY_ERROR_SCHEMA } = require('./shared-responses')
const { normalizeIP } = require('@fastify/rate-limit')
const { parse: parseDuration } = require('@lukeed/ms')
const { DEFAULT_AUTH_RATE_LIMIT, AUTH_RATE_LIMIT_ADDRESS_FACTOR, AUTH_RATE_LIMIT_ACCOUNT_FACTOR } = require('./security')

// A short, stable digest of a submitted user name, for the authz log of a
// refused sign-in (see the login route).
function _nameDigest (name) {
  return crypto.createHash('sha256').update(String(name)).digest('hex').slice(0, 16)
}

const COOKIE = 'mdk_refresh'

// ---- the sign-in limit (security.js authRateLimit) ----
//
// Per sign-in route, each per window:
//   per address  maxPerAddress (10 x max by default): every request, as the
//                route's own @fastify/rate-limit config, an onRequest hook, so
//                a flood is refused before its body is read and before the
//                issuer spends a password hash on it
//   per account  max failed sign-ins per address and account: the username for
//                /auth/login, the service account an assertion names for
//                /auth/token (read before it is verified: a forged name only
//                fills the sender's own address's bucket)
//   per account  maxPerAccount (5 x max by default) failed sign-ins per
//                username across every address, /auth/login only
//
// On /auth/login a request takes a failure slot before the issuer checks the
// password and gives it back when the sign-in succeeds or the issuer refuses
// for a reason that is no failure (busy, not ready), so guesses sent at the
// same moment cannot all pass the check before any failure is counted.
// /auth/token takes no slot (a signed assertion cannot be guessed, and a fleet
// of agents sharing one service account behind one address may sign in
// together): it counts a failure once the issuer refuses the assertion. Either
// way a successful sign-in never counts, so a busy service account or a shared
// kiosk is not refused.
//
// The account-wide count is a trade-off: whoever sends maxPerAccount failures
// a window, from enough addresses, keeps that username from signing in while
// they keep it up. To blunt that, an address that signed the account in
// within TRUSTED_ADDRESS_MS is exempt from the account-wide count (still under
// max per address), so the operator's usual machine still gets in; anyone
// sharing that address (a NAT, an office proxy) shares the exemption, still
// under max. The account-wide counts sit in their own table, so filling the
// per-address table evicts none of them. /auth/token
// has no account-wide count: its assertion is signed and cannot be guessed,
// and a count on the unverified name would let anyone keep an agent out.
//
// The counts live in this Gateway process, not in the rate limit's store:
// several Gateways behind a load balancer each keep their own, which
// multiplies every per-account limit by the number of instances.

// The address part of a key: the global rateLimit's keyGenerator when it sets
// one, else the client IP as @fastify/rate-limit keys it (an IPv6 address by
// the global rateLimit's ipv6Subnet, the plugin's /64 by default), so the
// per-address ceiling, these counts and the allowList all see one address.
function _addressKey (keyGenerator, ipv6Subnet = 64) {
  return typeof keyGenerator === 'function' ? keyGenerator : (req) => normalizeIP(req.ip, ipv6Subnet)
}

// An account name as a bounded key part: Unicode-normalized, trimmed and
// lower-cased, so spelling variants of one name share a bucket, then hashed,
// so a long name (up to the schema's maxLength) costs a fixed-size key and no
// submitted name (a password typed as a username) is kept in the store. No
// name at all keys the address's own nameless bucket.
function _accountKey (name) {
  if (typeof name !== 'string') return '-'
  const normalized = name.normalize('NFKC').trim().toLowerCase()
  return normalized ? crypto.createHash('sha256').update(normalized).digest('base64url').slice(0, 22) : '-'
}

// The service account an assertion names (`sub`, else `iss`), read from its
// payload without verifying it: the issuer verifies it after the limit. A
// forged name only picks the bucket the sender is counted in, which the
// per-address ceiling still bounds. The body schema caps the assertion at 8192
// characters, so the decode is bounded too; one that does not decode has no
// name.
function _assertionAccount (assertion) {
  if (typeof assertion !== 'string') return undefined
  const parts = assertion.split('.')
  if (parts.length !== 3) return undefined
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (claims && typeof claims.sub === 'string') return claims.sub
    if (claims && typeof claims.iss === 'string') return claims.iss
  } catch {}
  return undefined
}

function _rateLimited (rep, result) {
  rep.header('x-ratelimit-limit', result.max)
  rep.header('x-ratelimit-remaining', 0)
  rep.header('x-ratelimit-reset', result.ttlInSeconds)
  rep.header('retry-after', result.ttlInSeconds)
  return Object.assign(new Error('ERR_RATE_LIMITED'), { statusCode: 429 })
}

// Counts per key in a fixed window, in a Map bounded at `max` keys. Every
// key lives the same `windowMs` from when it is made (a renewed key is moved to
// the end), so the Map is in expiry order: expired keys are dropped from the
// front, stopping at the first live one, and when the Map is still full the
// key closest to expiry goes. Each call costs what it drops, never a scan.
// Filling the Map evicts the oldest counts first; the per-address ceiling,
// kept apart in the rate limit's store, still bounds each address.
const FAILURE_KEYS_MAX = 100000
const TRUSTED_ADDRESS_MS = 24 * 60 * 60 * 1000

class FailureCounter {
  // `evict: false` keeps every live key when the Map is full and admits no new
  // one until a key expires (add() then returns null and counts nothing).
  constructor (windowMs, max = FAILURE_KEYS_MAX, { evict = true } = {}) {
    this._windowMs = windowMs
    this._max = max
    this._evict = evict
    this._entries = new Map()
  }

  _sweep (now) {
    for (const [key, entry] of this._entries) {
      if (entry.reset > now) break
      this._entries.delete(key)
    }
  }

  _live (key, now) {
    const entry = this._entries.get(key)
    if (entry && entry.reset <= now) {
      this._entries.delete(key)
      return null
    }
    return entry || null
  }

  count (key, now = Date.now()) {
    return this._live(key, now)?.count || 0
  }

  // Seconds until `key` may try again, or 0 when it is under `limit`.
  waitFor (key, limit, now = Date.now()) {
    const entry = this._live(key, now)
    return entry && entry.count >= limit ? Math.max(1, Math.ceil((entry.reset - now) / 1000)) : 0
  }

  // Counts one for `key`; returns the window's entry, for remove().
  add (key, now = Date.now()) {
    this._sweep(now)
    const entry = this._live(key, now)
    if (entry) {
      entry.count++
      return entry
    }
    if (this._entries.size >= this._max && !this._evict) return null
    while (this._entries.size >= this._max) this._entries.delete(this._entries.keys().next().value)
    const fresh = { count: 1, reset: now + this._windowMs }
    this._entries.set(key, fresh)
    return fresh
  }

  // Gives back the count add() took, only while the entry it returned is
  // still `key`'s current window: a reply that comes back after its window
  // ended (or was evicted) must not take from a newer window's count.
  remove (key, entry, now = Date.now()) {
    if (!entry || this._live(key, now) !== entry) return
    if (--entry.count <= 0) this._entries.delete(key)
  }

  // Starts `key`'s window afresh (for a remembered fact, not a count).
  renew (key, now = Date.now()) {
    this._sweep(now)
    this._entries.delete(key)
    while (this._entries.size >= this._max) this._entries.delete(this._entries.keys().next().value)
    this._entries.set(key, { count: 1, reset: now + this._windowMs })
  }
}

function _windowMs (timeWindow) {
  return typeof timeWindow === 'string' ? parseDuration(timeWindow) : timeWindow
}

// The per-account limit of one route. preHandler refuses an address and
// account over their failures, else takes a failure slot for the request;
// the handler then calls succeeded(req) or settled(req, err), which keeps the
// slot only for a failed sign-in.
function _accountLimit (label, limit, addressKey, accountOf, { accountWide, reserve, allowList }) {
  const failures = new FailureCounter(_windowMs(limit.timeWindow))
  // The account-wide counts in a table of their own, so per-address keys,
  // which a caller with many addresses can mint freely, never evict them; and
  // that table evicts no live count either: when full (junk usernames from
  // many addresses), it admits no new name until keys expire, so the count of
  // an account already under attack is never reset by a flood. A name first
  // failing while it is full has no account-wide count for that window, only
  // max per address.
  const accounts = accountWide ? new FailureCounter(_windowMs(limit.timeWindow), FAILURE_KEYS_MAX, { evict: false }) : null
  const trusted = accountWide ? new FailureCounter(TRUSTED_ADDRESS_MS) : null
  const perAccount = limit.maxPerAccount ?? limit.max * AUTH_RATE_LIMIT_ACCOUNT_FACTOR
  const keysOf = async (req) => {
    const address = await addressKey(req)
    const name = accountOf(req)
    const account = _accountKey(name)
    // The issuer matches usernames exactly, so a remembered sign-in is tied to
    // the exact name: signing in as `Alice` exempts no guesses at `alice`.
    const exact = typeof name === 'string' && name ? crypto.createHash('sha256').update(name).digest('base64url').slice(0, 22) : null
    // No account-wide key for a request that names none: that would be one
    // bucket for all of them; none either from an address that recently
    // signed this account in.
    const wide = accountWide && account !== '-' && !(exact && trusted.count(`${address}|${exact}`))
    return {
      address: `${label}|${address}|${account}`,
      account: wide ? `${label}|*|${account}` : null,
      trusted: accountWide && exact ? `${address}|${exact}` : null
    }
  }
  // A full account-wide table is logged, once a window: until keys expire, a
  // name first failing then is held only to max per address, which an
  // operator should know about (a flood of junk names, likely from many
  // addresses; over IPv6 a smaller ipv6Subnet makes each address cost more).
  let fullWarnedAt = -Infinity
  const take = (keys, req) => {
    keys.taken = {
      address: failures.add(keys.address),
      account: keys.account ? accounts.add(keys.account) : null
    }
    const now = Date.now()
    if (keys.account && !keys.taken.account && now - fullWarnedAt >= _windowMs(limit.timeWindow)) {
      fullWarnedAt = now
      req?.log?.warn?.({ route: `/auth/${label}`, keys: FAILURE_KEYS_MAX }, `the /auth/${label} account-wide failure table is full: until its counts expire, a username that has not failed yet this window is limited per address only; this is usually a flood of failed sign-ins under many usernames from many addresses (over IPv6, a smaller rateLimit.ipv6Subnet, such as 48, groups more of them into one address)`)
    }
  }
  const release = (keys) => {
    failures.remove(keys.address, keys.taken?.address)
    if (keys.account) accounts.remove(keys.account, keys.taken?.account)
  }
  return {
    async preHandler (req, rep) {
      // The global rateLimit's allowList exempts a client here as it does from
      // every other limit: neither checked nor counted.
      if (allowList && await _allowed(allowList, req, await addressKey(req))) return
      const keys = await keysOf(req)
      // No await from here to the reservation: requests in flight together
      // each see the slots the others took.
      const own = failures.waitFor(keys.address, limit.max)
      const wide = keys.account ? accounts.waitFor(keys.account, perAccount) : 0
      if (own || wide) throw _rateLimited(rep, { max: wide ? perAccount : limit.max, ttlInSeconds: Math.max(own, wide) })
      if (reserve) take(keys, req)
      req._signInKeys = keys
    },
    succeeded (req) {
      const keys = req._signInKeys
      if (!keys) return
      req._signInKeys = null
      if (reserve) release(keys)
      if (keys.trusted) trusted.renew(keys.trusted)
    },
    settled (req, err) {
      const keys = req._signInKeys
      if (!keys) return
      req._signInKeys = null
      const failed = SIGN_IN_FAILURES.has(_codeOf(err))
      if (reserve && !failed) release(keys)
      else if (!reserve && failed) take(keys, req)
    }
  }
}

// @fastify/rate-limit's own allowList rule: a function of (req, key), or an
// array of keys, the key being the client address key.
async function _allowed (allowList, req, key) {
  if (typeof allowList === 'function') return Boolean(await allowList(req, key))
  return Array.isArray(allowList) && allowList.includes(key)
}

// The issuer codes that are a failed sign-in: wrong credentials, a bad
// assertion. Not a busy, throttled or unready issuer, which says nothing about
// the caller's secret.
const SIGN_IN_FAILURES = new Set(['ERR_IDENTITY_INVALID_CREDENTIALS', 'ERR_IDENTITY_ASSERTION_INVALID'])
// Null-safe: an issuer that rejects with null, undefined or a string must not
// throw here, which would skip settled() and leave its failure slot taken.
const _codeOf = (err) => err?.code || String(err?.message ?? err).split(':')[0]

// Seconds a client is told to wait after ERR_IDENTITY_LOGIN_BUSY: the sign-in
// queue drains in about this long, and the attempt did not count as a failure.
const BUSY_RETRY_AFTER_SEC = 1

// Issuer refusals as HTTP: who you are is unknown (401), wait (429), the issuer
// cannot sign yet (503: it is still loading its key, so the same request succeeds
// later), it is too busy checking other sign-ins (503 with Retry-After), or the
// request is malformed (400).
const STATUS = {
  ERR_IDENTITY_NOT_READY: 503,
  ERR_IDENTITY_LOGIN_BUSY: 503,
  ERR_IDENTITY_INVALID_CREDENTIALS: 401,
  ERR_IDENTITY_ASSERTION_INVALID: 401,
  ERR_IDENTITY_LOGIN_THROTTLED: 429,
  ERR_IDENTITY_REFRESH_INVALID: 401,
  ERR_IDENTITY_REFRESH_REUSED: 401,
  ERR_IDENTITY_REFRESH_REVOKED: 401,
  ERR_IDENTITY_REFRESH_EXPIRED: 401,
  ERR_IDENTITY_REFRESH_BINDING: 401
}

function _cookie (req, name) {
  const header = req.headers.cookie
  if (typeof header !== 'string') return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) {
      // A value that does not percent-decode is no token, as a missing one is.
      try {
        return decodeURIComponent(part.slice(i + 1).trim())
      } catch {
        return null
      }
    }
  }
  return null
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

// Secure everywhere but plain-HTTP loopback (a local dev server): over plain
// HTTP on a network the browser then keeps no refresh cookie at all, rather than
// one an eavesdropper can read. Behind a TLS proxy, set trustProxy so
// req.protocol is https.
function _secure (req) {
  if (req.protocol === 'https') return true
  return !LOOPBACK.has(_host(req.hostname))
}

// The hostname without a port. A bracketed IPv6 host ([::1]:3000) ends at its
// `]`; a bare one (::1) has more than one colon and no port to strip, so only
// a name or IPv4 address with a single colon (localhost:3000) loses its port.
// An unclosed bracket ([::1) has no host and gives the empty string.
function _host (hostname) {
  const h = String(hostname || '').toLowerCase()
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1)
  return h.indexOf(':') === h.lastIndexOf(':') ? h.replace(/:\d+$/, '') : h
}

function _setCookie (req, rep, value, maxAgeSec) {
  const secure = _secure(req) ? '; Secure' : ''
  rep.header('set-cookie', `${COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/auth; Max-Age=${maxAgeSec}${secure}`)
}

// An issuer code as HTTP: the STATUS map, else a request the issuer refused
// (ERR_IDENTITY_*, 400), else the issuer failing (503). The route declarations
// below read the same function, so a declared status is the one sent.
function _statusOf (code) {
  return STATUS[code] || (/^ERR_IDENTITY_/.test(code) ? 400 : 503)
}

function _issuerError (err) {
  const code = _codeOf(err)
  const message = typeof err?.message === 'string' ? err.message : ''
  const out = new Error(/^ERR_/.test(message) ? message : 'ERR_AUTH_UNAVAILABLE')
  out.statusCode = _statusOf(code)
  return out
}

function _tokens (req, rep, tokens, inBody) {
  const out = { tokenType: tokens.tokenType, accessToken: tokens.accessToken, expiresIn: tokens.expiresIn }
  if (inBody) return { ...out, refreshToken: tokens.refreshToken, refreshExpiresIn: tokens.refreshExpiresIn }
  _setCookie(req, rep, tokens.refreshToken, tokens.refreshExpiresIn)
  return out
}

const OBJECT_BODY = { type: 'object' }

// summary, description, tags, responses, security and (OpenAPI) parameters are
// what the Gateway's generated HTTP reference reads (docs/scripts/generate-api-reference.mjs); Fastify treats them
// as metadata. `responses` (plural) is OpenAPI's field, not Fastify's
// `response`: no route declares `response`, since Fastify would serialize
// replies through it and drop any field it does not list.
const TAGS = ['Gateway authentication']

// The body of every error the Gateway answers, as errorResponse in
// plugin-adapter.js builds it. It is defined in shared-responses.js, beside the
// responses every app route shares, so every generated document carries the
// same one. The generated OpenAPI document carries it once, under components,
// and each error response refers to it.
const ERROR_SCHEMA_REF = '#/components/schemas/GatewayError'
const COMPONENTS = {
  securitySchemes: {
    bearer: { type: 'http', scheme: 'bearer', description: 'An access token from `/auth/login`, `/auth/token` or `/auth/refresh`.' }
  },
  schemas: {
    GatewayError: GATEWAY_ERROR_SCHEMA
  }
}

const STRING = { type: 'string' }

// The refresh cookie as an OpenAPI parameter, for the routes that read it when
// the body carries no refreshToken. Metadata only: Fastify has no cookie schema.
const REFRESH_COOKIE = {
  in: 'cookie',
  name: COOKIE,
  required: false,
  description: 'The refresh token, read when the body carries no `refreshToken`; the body takes precedence.',
  schema: STRING
}
const SECONDS = { type: 'integer', description: 'Lifetime in seconds.' }
const ACCESS = {
  tokenType: { const: 'Bearer' },
  accessToken: { ...STRING, description: 'Send as `Authorization: Bearer <accessToken>`.' },
  expiresIn: SECONDS
}
const REFRESH = {
  refreshToken: { ...STRING, description: 'Send to `/auth/refresh` or `/auth/logout`.' },
  refreshExpiresIn: SECONDS
}
const TOKENS_IN_COOKIE = { type: 'object', required: Object.keys(ACCESS), properties: ACCESS, additionalProperties: false }
const TOKENS_IN_BODY = { type: 'object', required: [...Object.keys(ACCESS), ...Object.keys(REFRESH)], properties: { ...ACCESS, ...REFRESH }, additionalProperties: false }
const SET_COOKIE = (description) => ({ 'Set-Cookie': { description, schema: STRING } })
const json = (schema) => ({ 'application/json': { schema } })

// What a route answers when it succeeds.
function _ok (description, schema, headers) {
  return { description, content: json(schema), ...(headers ? { headers } : {}) }
}

// The issuer's own failures, on every route that calls it: an error with no
// ERR_* code (ERR_AUTH_UNAVAILABLE), or an ERR_* code it is not an identity
// code (passed on as sent), both through _statusOf.
const ISSUER_DOWN = ['ERR_AUTH_UNAVAILABLE', 'The token issuer is unreachable or failed. A remote Kernel\'s own non-identity `ERR_*` code is passed on with the same status.']
const NOT_READY = ['ERR_IDENTITY_NOT_READY', 'The token issuer is still starting and has no signing key yet. Retry once it is ready; a refresh from the cookie has cleared the cookie, so a browser signs in again.']
const BODY_INVALID = 'The body fails the route\'s schema; `message` is the validation error.'

/**
 * OpenAPI responses for a route: the success response, then one response per
 * error status. `errors` is [[code, when, status?]]: status defaults to what
 * _statusOf sends for the code, which is the status the handler's _issuerError
 * answers with. A code that resolves to no status throws here, at load.
 */
// What a caller does about each code, for the generated Errors table.
const FIX = {
  ERR_AUTH_UNAUTHORIZED: 'Send the token the route reads: a bearer access token, or a refresh token for `/auth/refresh`.',
  ERR_AUTH_UNAVAILABLE: 'Retry once the Kernel and its token issuer are reachable.',
  ERR_IDENTITY_INVALID_CREDENTIALS: 'Check the username and password, and that the user is enabled.',
  ERR_IDENTITY_LOGIN_THROTTLED: 'Wait the interval in the message, then retry.',
  ERR_IDENTITY_LOGIN_BUSY: 'Wait the `Retry-After` seconds, then retry; the attempt did not count against the username.',
  ERR_IDENTITY_ASSERTION_INVALID: 'Sign a fresh assertion with the service account\'s registered key.',
  ERR_IDENTITY_NOT_READY: 'Retry once the issuer is ready.',
  ERR_IDENTITY_REFRESH_INVALID: 'Sign in again.',
  ERR_IDENTITY_REFRESH_REVOKED: 'Sign in again.',
  ERR_IDENTITY_REFRESH_REUSED: 'Sign in again, and treat the refresh token as leaked.',
  ERR_IDENTITY_REFRESH_EXPIRED: 'Sign in again.',
  ERR_IDENTITY_REFRESH_BINDING: 'Refresh from the HRPC caller that signed in.'
}

function _responses (ok, errors, { bodyValidated = false } = {}) {
  const byStatus = new Map()
  for (const [code, when, status = _statusOf(code)] of errors) {
    if (!Number.isInteger(status)) throw new Error(`ERR_AUTH_ROUTE_STATUS_UNKNOWN: ${code}`)
    if (!byStatus.has(status)) byStatus.set(status, [])
    byStatus.get(status).push({ code, description: when, ...(FIX[code] ? { fix: FIX[code] } : {}) })
  }
  if (bodyValidated && !byStatus.has(400)) byStatus.set(400, [])
  const out = { 200: ok }
  for (const status of [...byStatus.keys()].sort((a, b) => a - b)) {
    const codes = byStatus.get(status)
    const parts = codes.map(c => `\`${c.code}\`: ${c.description.replace(/\.$/, '')}`)
    if (status === 400 && bodyValidated) parts.push(BODY_INVALID.replace(/\.$/, ''))
    out[status] = {
      description: `${parts.join('. ')}.`,
      content: json({ $ref: ERROR_SCHEMA_REF }),
      ...(codes.length ? { 'x-mdk-errors': codes } : {})
    }
  }
  return out
}

// What the sign-in routes that check a secret say about their own limit, for
// the generated reference and the live /documentation. Empty when the limit is
// off (rateLimit: false), so a Gateway never documents a limit it is not running.
const SIGN_IN_LIMIT_FOR = (on, account, which = '', accountWide = '') => !on ? '' : ` Each client address may call this route \`authRateLimit.maxPerAddress\` times per window (ten times \`authRateLimit.max\` by default), and may fail to sign in as one ${account} \`authRateLimit.max\` times per window (\`10\` a minute by default${which})${accountWide}; a successful sign-in does not count toward the per-${account} limit. These are counted apart from the Gateway's \`rateLimit\`; more answer \`429\` \`ERR_RATE_LIMITED\`.`

/**
 * @param {object} authority - see authority.js
 * @param {object} [opts]
 * @param {object|false} [opts.rateLimit] - `{ max, timeWindow, maxPerAddress? }`
 *   for /auth/login and /auth/token (see security.js authRateLimit; default 10
 *   a minute per address and account, ten times that per address); false
 *   leaves them under the global rate limit only. Inert unless
 *   @fastify/rate-limit is registered.
 * @param {Function|string[]} [opts.allowList] - the global rateLimit's
 *   allowList: an exempt client is neither checked nor counted
 * @param {Function} [opts.keyGenerator] - the global rateLimit's keyGenerator,
 *   whose key the per-account count extends; default the client IP
 * @param {number} [opts.ipv6Subnet] - the global rateLimit's ipv6Subnet: the
 *   prefix an IPv6 client is keyed by when there is no keyGenerator (64)
 * @returns {object[]} Fastify route definitions
 */
function createAuthRoutes (authority, { rateLimit = DEFAULT_AUTH_RATE_LIMIT, keyGenerator, allowList, ipv6Subnet } = {}) {
  const addressKey = _addressKey(keyGenerator, ipv6Subnet)
  // Each route gets its own copy: @fastify/rate-limit keeps one store per route config.
  const loginLimit = rateLimit ? _accountLimit('login', rateLimit, addressKey, (req) => req.body?.username, { accountWide: true, reserve: true, allowList }) : null
  const tokenLimit = rateLimit ? _accountLimit('token', rateLimit, addressKey, (req) => _assertionAccount(req.body?.assertion), { accountWide: false, reserve: false, allowList }) : null
  const signInLimit = (limit) => (limit
    ? {
        config: { rateLimit: { max: rateLimit.maxPerAddress ?? rateLimit.max * AUTH_RATE_LIMIT_ADDRESS_FACTOR, timeWindow: rateLimit.timeWindow } },
        preHandler: limit.preHandler
      }
    : {})

  return [
    {
      method: 'POST',
      url: '/auth/login',
      ...signInLimit(loginLimit),
      schema: {
        summary: 'Sign in with a username and password',
        description: 'Checks the credentials with the Kernel\'s token issuer. The refresh token is set as an `HttpOnly`, `SameSite=Strict` cookie scoped to `/auth`; send `"refreshIn": "body"` to get it in the body instead.' + SIGN_IN_LIMIT_FOR(rateLimit, 'username', '', '; one username may fail `authRateLimit.maxPerAccount` times per window from all addresses together (five times `max` by default)'),
        tags: TAGS,
        body: {
          type: 'object',
          required: ['username', 'password'],
          properties: { username: { type: 'string', maxLength: 128 }, password: { type: 'string', maxLength: 1024 }, refreshIn: { enum: ['cookie', 'body'] } }
        },
        responses: _responses(
          _ok('Signed in. The refresh token is in the cookie, or in the body with `"refreshIn": "body"`.', { oneOf: [TOKENS_IN_COOKIE, TOKENS_IN_BODY] }, SET_COOKIE('The refresh token, unless `"refreshIn": "body"` was sent.')),
          [
            ['ERR_IDENTITY_INVALID_CREDENTIALS', 'The username or password is wrong, or the user is disabled or has no password.'],
            ['ERR_IDENTITY_LOGIN_THROTTLED', 'Too many failed sign-ins for this username; the detail says how long to wait.'],
            ['ERR_IDENTITY_LOGIN_BUSY', 'Too many sign-ins are being checked right now; retry after `Retry-After` seconds. The attempt did not count as a failure.'],
            NOT_READY,
            ISSUER_DOWN
          ],
          { bodyValidated: true }
        )
      },
      handler: async (req, rep) => {
        const { username, password, refreshIn } = req.body
        let tokens
        try {
          tokens = await authority.login({ username, password })
        } catch (err) {
          // A refused sign-in logs a digest of the submitted name, not the name:
          // a password typed into the username field must not reach the log,
          // while repeated failures for one name still share a subDigest.
          req.log.info({ authz: { route: 'auth.login', subDigest: _nameDigest(username), decision: 'deny', reason: err?.code || err?.message || String(err) } }, 'authz')
          loginLimit?.settled(req, err)
          // A Kernel in another process hands the code back in the message only.
          if (_codeOf(err) === 'ERR_IDENTITY_LOGIN_BUSY') rep.header('retry-after', String(BUSY_RETRY_AFTER_SEC))
          throw _issuerError(err)
        }
        req.log.info({ authz: { route: 'auth.login', sub: username, decision: 'allow' } }, 'authz')
        loginLimit?.succeeded(req)
        return _tokens(req, rep, tokens, refreshIn === 'body')
      }
    },
    {
      // An AI agent (or any service account) signs in with an assertion signed by
      // its own key (createAssertion in @tetherto/mdk-identity). It holds its own
      // refresh token, so both come back in the body.
      method: 'POST',
      url: '/auth/token',
      ...signInLimit(tokenLimit),
      schema: {
        summary: 'Sign in a service account with a signed assertion',
        description: 'For an AI agent or another service account: send an assertion signed with its own key (`createAssertion` in `@tetherto/mdk-identity`). Both tokens come back in the body.' + SIGN_IN_LIMIT_FOR(rateLimit, 'service account', '; the account is the `sub` the assertion names, read before the assertion is verified'),
        tags: TAGS,
        body: { type: 'object', required: ['assertion'], properties: { assertion: { type: 'string', maxLength: 8192 } } },
        responses: _responses(
          _ok('Signed in, with both tokens in the body.', TOKENS_IN_BODY),
          [
            ['ERR_IDENTITY_ASSERTION_INVALID', 'The assertion is malformed, expired, too long-lived, for another audience, already used, or not signed by a known service account; the detail says which.'],
            NOT_READY,
            ISSUER_DOWN
          ],
          { bodyValidated: true }
        )
      },
      handler: async (req, rep) => {
        let tokens
        try {
          tokens = await authority.token({ assertion: req.body.assertion })
        } catch (err) {
          req.log.info({ authz: { route: 'auth.token', decision: 'deny', reason: err?.code || err?.message || String(err) } }, 'authz')
          tokenLimit?.settled(req, err)
          throw _issuerError(err)
        }
        req.log.info({ authz: { route: 'auth.token', decision: 'allow' } }, 'authz')
        tokenLimit?.succeeded(req)
        return _tokens(req, rep, tokens, true)
      }
    },
    {
      method: 'POST',
      url: '/auth/refresh',
      schema: {
        summary: 'Get a new access token',
        description: 'Takes the refresh token from the body (`refreshToken`) or, without one, from the refresh cookie; send `{}` with the cookie, since a JSON body is required. Answers new tokens the way the old one arrived, and rotates the refresh token on every use. When a cookie refresh is refused or the issuer fails, the cookie is cleared and a browser signs in again.',
        tags: TAGS,
        body: { ...OBJECT_BODY, properties: { refreshToken: { type: 'string', maxLength: 256 } } },
        parameters: [REFRESH_COOKIE],
        responses: _responses(
          _ok('New tokens, the way the old refresh token arrived.', { oneOf: [TOKENS_IN_COOKIE, TOKENS_IN_BODY] }, SET_COOKIE('The rotated refresh token, when the old one came from the cookie; cleared when the issuer refuses that refresh or fails.')),
          [
            ['ERR_AUTH_UNAUTHORIZED', 'No refresh token in the body or the cookie.', 401],
            ['ERR_IDENTITY_REFRESH_INVALID', 'The refresh token is not one the issuer holds.'],
            ['ERR_IDENTITY_REFRESH_REVOKED', 'The session was signed out or revoked.'],
            ['ERR_IDENTITY_REFRESH_REUSED', 'A used refresh token was sent again outside the issuer\'s reuse grace window, so the whole session is revoked. Inside the window, while its successor is unused, a reuse gets that same successor instead.'],
            ['ERR_IDENTITY_REFRESH_EXPIRED', 'The refresh token or its session has expired.'],
            ['ERR_IDENTITY_REFRESH_BINDING', 'The session is bound to the HRPC caller that signed in (a service account\'s assertion sign-in, unless it sent `bind: false`), so refresh it from that caller.'],
            NOT_READY,
            ISSUER_DOWN
          ],
          { bodyValidated: true }
        )
      },
      handler: async (req, rep) => {
        const fromBody = req.body && req.body.refreshToken
        const refreshToken = fromBody || _cookie(req, COOKIE)
        if (!refreshToken) {
          const err = new Error('ERR_AUTH_UNAUTHORIZED')
          err.statusCode = 401
          throw err
        }
        try {
          return _tokens(req, rep, await authority.refresh({ refreshToken }), !!fromBody)
        } catch (err) {
          if (!fromBody) _setCookie(req, rep, '', 0)
          throw _issuerError(err)
        }
      }
    },
    {
      method: 'POST',
      url: '/auth/logout',
      schema: {
        summary: 'Sign out',
        description: 'Clears the refresh cookie and ends the session of the refresh token sent in the body (`refreshToken`) or, without one, in the cookie; a JSON body is required either way, so send `{}` with the cookie. Signing out a token that is missing, unknown or already revoked is not an error.',
        tags: TAGS,
        body: { ...OBJECT_BODY, properties: { refreshToken: { type: 'string', maxLength: 256 } } },
        parameters: [REFRESH_COOKIE],
        responses: _responses(
          _ok(
            'Signed out.',
            { type: 'object', required: ['revoked'], properties: { revoked: { type: 'boolean', description: '`false` when no token was sent or the issuer holds no live session for it.' } }, additionalProperties: false },
            SET_COOKIE('Clears the refresh cookie on every request that passes validation.')
          ),
          [ISSUER_DOWN],
          { bodyValidated: true }
        )
      },
      handler: async (req, rep) => {
        const refreshToken = (req.body && req.body.refreshToken) || _cookie(req, COOKIE)
        _setCookie(req, rep, '', 0)
        if (!refreshToken) return { revoked: false }
        try {
          return await authority.logout({ refreshToken })
        } catch (err) {
          throw _issuerError(err)
        }
      }
    },
    {
      method: 'GET',
      url: '/auth/me',
      schema: {
        summary: 'Read the signed-in identity',
        description: 'Verifies the bearer token in the `Authorization` header and answers the identity it carries.',
        tags: TAGS,
        security: [{ bearer: [] }],
        responses: _responses(
          _ok('The identity the token carries.', {
            type: 'object',
            required: ['kind', 'sub'],
            properties: {
              kind: { type: 'string', description: 'What signed in: a user or a service account.' },
              sub: { type: 'string', description: 'The user or service account name.' },
              email: STRING,
              groups: { type: 'array', items: STRING }
            },
            additionalProperties: false
          }),
          [['ERR_AUTH_UNAUTHORIZED', 'No bearer token, or one that is invalid, expired or revoked.', 401]]
        )
      },
      handler: async (req) => {
        const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization || '')
        try {
          if (!m) throw new Error('no token')
          return await authority.verify(m[1])
        } catch {
          const err = new Error('ERR_AUTH_UNAUTHORIZED')
          err.statusCode = 401
          throw err
        }
      }
    }
  ]
}

module.exports = { createAuthRoutes, REFRESH_COOKIE: COOKIE, AUTH_COMPONENTS: COMPONENTS, FailureCounter }
