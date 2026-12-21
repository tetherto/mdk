'use strict'

const DEFAULT_API_URL = 'https://api.f2pool.com'

// 127.0.0.0/8, ::1 and localhost: the only hosts a plaintext URL may reach,
// since every request carries the F2Pool API secret in a header.
function isLoopback (host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h)
}

/**
 * The F2Pool API base URL for one device: its own `apiUrl`, else the
 * Worker-level one, else a host/port the device names (the local simulator
 * `mdk run` starts for `mock: true`), else the public API.
 *
 * The host/port form is plain HTTP, so it is allowed only on loopback: on any
 * other host it would send the API secret unencrypted, and an operator who
 * means that must say so with an explicit `apiUrl`.
 */
function resolveApiUrl (opts = {}, config = {}) {
  if (opts.apiUrl) return opts.apiUrl
  if (config.apiUrl) return config.apiUrl
  if (!opts.port) return DEFAULT_API_URL
  const host = opts.host || opts.address || '127.0.0.1'
  if (!isLoopback(host)) {
    throw new Error(`ERR_API_URL_INSECURE: host "${host}" is not loopback, so the http:// URL built from host and port would send the API secret unencrypted; set apiUrl`)
  }
  return `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${opts.port}`
}

module.exports = { resolveApiUrl, isLoopback, DEFAULT_API_URL }
