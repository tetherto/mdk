'use strict'

// A transport failure (ECONNREFUSED, a timeout) surfaces from the HTTP client
// as a bare error; the runtime's health channel and the smoke runner key on
// an ERR_* code, so wrap anything that is not one. A non-2xx answer means the
// controller is there but refused the request.
module.exports = async (fn) => {
  try {
    return await fn()
  } catch (err) {
    const detail = String((err && err.message) || err)
    if (/^ERR_HTTP\b/.test(detail)) throw new Error(`ERR_CONTAINER_READ_FAILED: ${detail}`)
    if (/^ERR_/.test(detail)) throw err
    throw new Error(`ERR_CONTAINER_UNREACHABLE: ${detail}`)
  }
}
