'use strict'

const crypto = require('crypto')
const fs = require('fs')

// Helpers every front end that forwards requests to an app runtime shares (the
// Gateway's HTTP routes, the MCP server's tools).

// Bounds a unary call, and the wait for a stream route's response head, so a
// hung controller cannot hold the request open forever (`appTimeoutMs`).
const APP_TIMEOUT_MS = 60000

// A malformed value must fail the boot: one that is not a positive number would
// silently drop the bound. Digit strings are accepted, as for bodyLimit.
function resolveAppTimeout (conf = {}) {
  let ms = conf.appTimeoutMs
  if (ms === undefined || ms === null) return APP_TIMEOUT_MS
  if (typeof ms === 'string' && /^\d+$/.test(ms)) ms = Number(ms)
  if (!Number.isInteger(ms) || ms <= 0) {
    throw new Error('ERR_GATEWAY_APP_TIMEOUT_INVALID: appTimeoutMs must be a positive integer (milliseconds)')
  }
  return ms
}

// The app runtime's HRPC key, re-read on every request so a runtime may start,
// or restart under a new key, after the front end. Until it has published a key
// its routes answer 503.
async function runtimeKey (app) {
  const key = await fs.promises.readFile(app.keyFile, 'utf8').then(s => s.trim(), () => '')
  if (/^[0-9a-f]{64}$/i.test(key)) return key
  const err = new Error(`ERR_APP_RUNTIME_UNAVAILABLE: ${app.name}`)
  err.statusCode = 503
  throw err
}

// Most bytes of one stream route's body the Gateway holds unread for a slow
// HTTP client before it ends the stream with ERR_APP_STREAM_OVERFLOW (common.json
// `maxStreamBufferBytes`). Unset is undefined, which leaves the runtime client's
// own default (16 MiB). Each slow stream may hold this much, so raising it
// raises the Gateway's worst-case memory.
function resolveStreamBufferBytes (conf = {}) {
  let bytes = conf.maxStreamBufferBytes
  if (bytes === undefined || bytes === null) return undefined
  if (typeof bytes === 'string' && /^\d+$/.test(bytes)) bytes = Number(bytes)
  if (!Number.isInteger(bytes) || bytes <= 0) {
    throw new Error('ERR_GATEWAY_STREAM_BUFFER_INVALID: maxStreamBufferBytes must be a positive integer (bytes)')
  }
  return bytes
}

// The operator's authority, as an app runtime receives it. A front end never
// forwards the operator's own access token: an app's code runs in the runtime's
// process and could capture it, then replay it at the Gateway as the operator.
// It forwards that token delegated to the app's service account instead
// (`authority.delegate`, auth.delegate): short-lived, refused by every front
// door, and accepted by the Kernel only as `envelope.actor` from that app.
//
// Delegated tokens are cached per (operator token, app) until shortly before
// they expire, so a busy page costs one Kernel round trip a minute, not one per
// request; concurrent requests share one in flight. The cache is bounded.
const ACTOR_CACHE_MAX = 1000
const ACTOR_REFRESH_MARGIN_MS = 10000
const _actorCaches = new WeakMap()

function _actorError (message, statusCode, cause) {
  const err = new Error(message)
  err.statusCode = statusCode
  if (cause) err.cause = cause
  return err
}

function _evict (cache, now) {
  if (cache.size < ACTOR_CACHE_MAX) return
  for (const [k, v] of cache) if (!v.pending && v.expiresAt <= now) cache.delete(k)
  // Still full: drop the oldest entries (Map order is insertion order), in
  // flight or not. Unlike the loop above, this one may drop a pending entry:
  // its waiters already hold the promise, and the next caller just delegates
  // again. Sparing pending entries here would let a burst of them grow the
  // cache past its bound.
  for (const k of cache.keys()) {
    if (cache.size < ACTOR_CACHE_MAX) break
    cache.delete(k)
  }
}

/**
 * The actor token to forward to app `appName` for the operator whose access
 * token is `token`: that token delegated to `app:<appName>`. Throws (401) when
 * the issuer refuses it, and (503) when it cannot be had, so a request is never
 * forwarded as the app alone in the operator's place.
 *
 * @param {{ delegate: (token: string, to: string) => Promise<{ accessToken: string, expiresIn: number }> }} authority
 * @param {string} token - the operator's verified access token
 * @param {string} appName
 * @param {{ now?: () => number }} [opts]
 * @returns {Promise<string>}
 */
async function actorToken (authority, token, appName, opts) {
  return _delegated(authority, token, appName, opts, {
    unavailable: 'ERR_GATEWAY_ACTOR_UNAVAILABLE: could not hand the operator to this app',
    noDelegate: 'ERR_GATEWAY_ACTOR_UNAVAILABLE: this authority cannot delegate an operator to an app',
    refused: 'ERR_GATEWAY_ACTOR_REFUSED: the operator\'s token cannot be handed to this app'
  })
}

/**
 * The account token to forward to app `appName` for the service account (an
 * agent) whose access token is `token`: that token delegated to `app:<appName>`,
 * exactly as an operator's is (see actorToken). The account's own token is never
 * forwarded: app code could capture it and replay it at the Gateway or the MCP
 * server with every role the account holds. Throws (401) when the issuer refuses
 * it, and (503) when it cannot be had, so a request is never forwarded with the
 * raw token or silently as the app alone.
 *
 * @param {{ delegate: (token: string, to: string) => Promise<{ accessToken: string, expiresIn: number }> }} authority
 * @param {string} token - the service account's verified access token
 * @param {string} appName
 * @param {{ now?: () => number }} [opts]
 * @returns {Promise<string>}
 */
async function accountToken (authority, token, appName, opts) {
  return _delegated(authority, token, appName, opts, {
    unavailable: 'ERR_GATEWAY_ACCOUNT_UNAVAILABLE: could not hand the service account to this app',
    noDelegate: 'ERR_GATEWAY_ACCOUNT_UNAVAILABLE: this authority cannot delegate a service account to an app',
    refused: 'ERR_GATEWAY_ACCOUNT_REFUSED: the service account\'s token cannot be handed to this app'
  })
}

async function _delegated (authority, token, appName, { now = Date.now } = {}, messages) {
  if (!authority || typeof authority.delegate !== 'function') {
    throw _actorError(messages.noDelegate, 503)
  }
  let cache = _actorCaches.get(authority)
  if (!cache) {
    cache = new Map()
    _actorCaches.set(authority, cache)
  }
  const key = `${crypto.createHash('sha256').update(token).digest('base64url')}\0${appName}`
  const hit = cache.get(key)
  if (hit && hit.pending) return hit.pending
  if (hit && hit.expiresAt - ACTOR_REFRESH_MARGIN_MS > now()) return hit.accessToken
  if (hit) cache.delete(key)

  _evict(cache, now())
  const entry = {}
  entry.pending = (async () => {
    let res
    try {
      res = await authority.delegate(token, `app:${appName}`)
    } catch (err) {
      const code = err && (err.code || String(err.message).split(':')[0])
      if (code === 'ERR_IDENTITY_DELEGATE_INVALID') throw _actorError(messages.refused, 401, err)
      throw _actorError(messages.unavailable, 503, err)
    }
    if (!res || typeof res.accessToken !== 'string' || !Number.isFinite(res.expiresIn)) {
      throw _actorError(messages.unavailable, 503)
    }
    entry.accessToken = res.accessToken
    entry.expiresAt = now() + res.expiresIn * 1000
    return res.accessToken
  })()
  cache.set(key, entry)
  try {
    return await entry.pending
  } catch (err) {
    if (cache.get(key) === entry) cache.delete(key)
    throw err
  } finally {
    delete entry.pending
  }
}

module.exports = { APP_TIMEOUT_MS, resolveAppTimeout, resolveStreamBufferBytes, runtimeKey, actorToken, accountToken, ACTOR_CACHE_MAX }
