'use strict'

const { format } = require('util')

// A small HTTP client on Node's native fetch, with the request/response shape
// worker code has always used (the old @bitfinex/bfx-facs-http facility):
//
//   const { body, headers } = await client.get(path, { qs, headers, encoding: 'json', timeout, signal })
//
// - `path` is joined onto `baseUrl` unless it is an absolute URL.
// - `encoding: 'json'` sends a JSON body and parses a JSON response; `{ req, res }`
//   sets them separately; 'text' (default) / 'raw' (the body stream) / anything
//   else (a Buffer) for the response.
// - `timeout` (ms, per request, else the client default) aborts the request.
// - `redirect` is 'manual' unless truthy.
// - A non-2xx response rejects with HttpError carrying status, statusText,
//   headers and the parsed body as `response`.
// - Response headers are a plain object; a header sent more than once is an array.
// - `maxBytes` (per request, else the client default, else DEFAULT_MAX_BYTES;
//   0: no limit) caps a buffered response body: a device or pool answering
//   with more is refused with ERR_HTTP_RESPONSE_TOO_LARGE rather than held in
//   memory. A 'raw' body is the caller's stream and is not capped here.

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024

class HttpError extends Error {
  constructor (message, status, statusText, headers = {}, response = null) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.statusText = statusText
    this.headers = headers
    this.response = response
  }

  setResponse (response) {
    this.response = response
    this.stack = `${this.stack}\nResponse: ${format(response)}`
  }

  toJSON () {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      statusText: this.statusText,
      headers: this.headers,
      response: this.response
    }
  }
}

function _headersObject (headers) {
  const out = {}
  for (const [key, value] of headers) {
    if (key === 'set-cookie') continue
    out[key] = value
  }
  const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  if (cookies.length) out['set-cookie'] = cookies.length === 1 ? cookies[0] : cookies
  return out
}

// The whole body as a Buffer, refusing one larger than `maxBytes` (0: no
// limit) as soon as the declared length or the bytes read so far exceed it.
async function _readBody (resp, maxBytes) {
  if (!maxBytes) return Buffer.from(await resp.arrayBuffer())
  const tooLarge = () => new Error(`ERR_HTTP_RESPONSE_TOO_LARGE: more than ${maxBytes} bytes`)
  const declared = Number(resp.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    if (resp.body) await resp.body.cancel().catch(() => {})
    throw tooLarge()
  }
  if (!resp.body) return Buffer.alloc(0)
  const chunks = []
  let total = 0
  // Throwing out of the loop cancels the stream, so the rest is never read.
  for await (const chunk of resp.body) {
    total += chunk.length
    if (total > maxBytes) throw tooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, total)
}

function _appendQuery (url, qs) {
  if (!qs) return url
  const query = typeof qs === 'string' ? qs : new URLSearchParams(qs).toString()
  if (!query) return url
  return url + (url.includes('?') ? '&' : '?') + query
}

class HttpClient {
  /**
   * @param {object} [opts]
   * @param {string} [opts.baseUrl]  prefix for relative paths
   * @param {number} [opts.timeout]  default per-request timeout in ms (0: none)
   * @param {object} [opts.qs]       query parameters added to every request
   * @param {number} [opts.maxBytes] default response body cap in bytes (0: none)
   */
  constructor (opts = {}) {
    this.baseUrl = (opts.baseUrl || '').replace(/\/$/, '')
    this.timeout = opts.timeout || 0
    this.qs = opts.qs || null
    this.maxBytes = Number.isInteger(opts.maxBytes) && opts.maxBytes >= 0 ? opts.maxBytes : DEFAULT_MAX_BYTES
  }

  async request (path, opts = {}) {
    let url = path.includes('://') ? path : `${this.baseUrl}/${path.replace(/^\//, '')}`
    if (!/^https?:\/\//.test(url)) throw new Error(`ERR_HTTP_URL_INVALID: ${url}`)
    url = _appendQuery(_appendQuery(url, this.qs), opts.qs)

    const method = (opts.method || 'get').toUpperCase()
    const enc = opts.encoding
    const reqEnc = typeof enc === 'string' ? enc : (enc && enc.req) || 'text'
    const resEnc = typeof enc === 'string' ? enc : (enc && enc.res) || 'text'

    const headers = { ...(opts.headers || {}) }
    let body = opts.body
    if (reqEnc === 'json' && body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(body)
    }
    if (opts.auth) {
      const token = Buffer.from(`${opts.auth.username || ''}:${opts.auth.password || ''}`).toString('base64')
      headers.authorization = `Basic ${token}`
    }

    const signals = []
    if (opts.signal) signals.push(opts.signal)
    const timeout = opts.timeout || this.timeout
    if (timeout) signals.push(AbortSignal.timeout(timeout))

    const resp = await fetch(url, {
      method,
      headers,
      body,
      redirect: opts.redirect ? 'follow' : 'manual',
      signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0]
    })
    const resHeaders = _headersObject(resp.headers)
    const err = resp.ok
      ? null
      : new HttpError(`ERR_HTTP: ${resp.status} - ${resp.statusText}`, resp.status, resp.statusText, resHeaders)

    const maxBytes = Number.isInteger(opts.maxBytes) && opts.maxBytes >= 0 ? opts.maxBytes : this.maxBytes
    let resBody = null
    if (method !== 'HEAD' && method !== 'OPTIONS') {
      try {
        if (resEnc === 'raw') resBody = resp.body
        else {
          const buf = await _readBody(resp, maxBytes)
          if (resEnc === 'json') resBody = JSON.parse(buf.toString('utf8'))
          else if (resEnc === 'text') resBody = buf.toString('utf8')
          else resBody = buf
        }
      } catch (parseErr) {
        // An oversized body is refused even on an error status.
        if (!err || /^ERR_HTTP_RESPONSE_TOO_LARGE/.test(parseErr.message)) throw parseErr
      }
    }

    if (err) {
      if (resBody) err.setResponse(resBody)
      throw err
    }
    return { body: resBody, headers: resHeaders }
  }

  get (path, opts = {}) { return this.request(path, { ...opts, method: 'get' }) }
  post (path, opts = {}) { return this.request(path, { ...opts, method: 'post' }) }
  put (path, opts = {}) { return this.request(path, { ...opts, method: 'put' }) }
  patch (path, opts = {}) { return this.request(path, { ...opts, method: 'patch' }) }
  delete (path, opts = {}) { return this.request(path, { ...opts, method: 'delete' }) }
  head (path, opts = {}) { return this.request(path, { ...opts, method: 'head' }) }
  options (path, opts = {}) { return this.request(path, { ...opts, method: 'options' }) }

  // Facility-shaped lifecycle, so PoolService can stop it with its other
  // facilities. Nothing is held open between requests.
  start (cb) { if (cb) cb() }
  stop (cb) { if (cb) cb() }
}

module.exports = HttpClient
module.exports.HttpClient = HttpClient
module.exports.HttpError = HttpError
module.exports.DEFAULT_MAX_BYTES = DEFAULT_MAX_BYTES
