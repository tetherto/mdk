'use strict'

const { container, ready, loadedAt, stateWaitMs } = require('./device')

let seen = false
container.once('state', () => { seen = true })

// Every handler runs through here. Reads come from the container's last MQTT
// publish and commands publish into the broker, so neither can tell on its
// own that the container is gone: both refuse unless it has published
// recently and is still connected. Anything that is not already an ERR_* is
// wrapped, since the runtime's health channel keys on the code.
module.exports = async (fn) => {
  await ready
  if (!container.isThingOnline()) await _firstState()
  if (!container.isThingOnline()) {
    throw new Error(`ERR_OFFLINE: no recent MQTT state from container ${container.opts.containerId}`)
  }
  try {
    return await fn(container)
  } catch (err) {
    const detail = String((err && err.message) || err)
    if (/^ERR_/.test(detail)) throw err
    throw new Error(`ERR_CONTAINER_CALL_FAILED: ${detail}`)
  }
}

// Only a device that has never heard from its container waits, and only for
// what is left of stateWaitMs since load: one that went offline fails at once.
function _firstState () {
  const left = stateWaitMs - (Date.now() - loadedAt)
  if (seen || left <= 0) return
  return new Promise((resolve) => {
    const timer = setTimeout(done, left)
    container.once('state', done)
    function done () {
      clearTimeout(timer)
      container.off('state', done)
      resolve()
    }
  })
}
