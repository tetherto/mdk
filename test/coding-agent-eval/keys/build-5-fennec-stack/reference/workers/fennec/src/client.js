'use strict'

const { opts } = require('@tetherto/mdk-worker/device')

const base = `http://${opts.host || '127.0.0.1'}:${opts.port}`

const call = async (path, init) => {
  let res
  try {
    res = await fetch(base + path, { ...init, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3000) })
  } catch (err) {
    throw new Error(`ERR_DEVICE_CALL_FAILED: ${(err.cause && err.cause.code) || err.name}`)
  }
  if (!res.ok) throw new Error(`ERR_DEVICE_CALL_FAILED: ${res.status}`)
  return res.json()
}

const number = (body, field) => {
  if (typeof body[field] !== 'number') throw new Error(`ERR_DEVICE_CALL_FAILED: missing ${field}`)
  return body[field]
}

module.exports = {
  status: () => call('/status'),
  number,
  setPump: (pct) => call('/pump', { method: 'POST', body: JSON.stringify({ pct }) })
}
