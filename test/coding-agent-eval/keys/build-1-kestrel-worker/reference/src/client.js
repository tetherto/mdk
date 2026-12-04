'use strict'

const { opts, env } = require('@tetherto/mdk-worker/device')

const base = `http://${opts.host || '127.0.0.1'}:${opts.port}`
const TIMEOUT_MS = 5000

const call = async (path, init = {}) => {
  let res
  try {
    res = await fetch(base + path, {
      ...init,
      headers: { 'x-kestrel-key': env.KESTREL_KEY || '', 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    throw new Error(`ERR_DEVICE_CALL_FAILED: ${(err.cause && err.cause.code) || err.name}`)
  }
  // Pre-4.0 firmware has no /k/v4 routes and answers 404 in plain text.
  if (res.status === 404) throw new Error('ERR_KESTREL_FIRMWARE_UNSUPPORTED')
  if (res.status === 401) throw new Error('ERR_KESTREL_AUTH')
  let body
  try {
    body = await res.json()
  } catch (err) {
    throw new Error(`ERR_DEVICE_CALL_FAILED: ${res.status} ${err.name}`)
  }
  if (!res.ok) throw new Error(`ERR_DEVICE_CALL_FAILED: ${res.status} ${body.err || ''}`)
  return body
}

const field = (body, name) => {
  if (body[name] === undefined || body[name] === null) throw new Error(`ERR_KESTREL_FIELD_MISSING: ${name}`)
  return body[name]
}

module.exports = {
  stats: () => call('/k/v4/stats'),
  field,
  setProfile: (profile) => call('/k/v4/profile', { method: 'POST', body: JSON.stringify({ profile }) }),
  restart: () => call('/k/v4/restart', { method: 'POST' })
}
