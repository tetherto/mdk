'use strict'

const net = require('net')
const tls = require('tls')
const { Aedes } = require('aedes')
const debug = require('debug')('mdk:worker:bitdeer:broker')
const { secureBroker, validateCredentials } = require('./broker-auth')
const Bitdeer = require('./bitdeer')

// WorkerRuntimeV2 loads the plugin's files once per device into a private
// module registry, so module-level state here is per device. The D40s all
// publish into ONE broker, though, so the brokers live in a process-wide
// registry instead: the first device on a listen address starts it, later
// ones join it. Keyed by `${host}:${port}`.
const REGISTRY = Symbol.for('@tetherto/mdk-worker-bitdeer/brokers')

function _brokers () {
  if (!globalThis[REGISTRY]) globalThis[REGISTRY] = new Map()
  return globalThis[REGISTRY]
}

// secureBroker only requires a login when the map has at least one entry, so `{}` is as open as none.
function hasMqttCredentials (credentials) {
  return !!credentials && Object.keys(credentials).length > 0
}

function isLoopback (host) {
  return host === 'localhost' || host === '::1' || /^127\./.test(host)
}

function _start (key, { host, port, tlsOpts, workerId }) {
  // Constructed synchronously (the runtime loads a device synchronously);
  // aedes.listen() and the socket bind finish in `ready`.
  const aedes = new Aedes()
  aedes.setMaxListeners(0)
  const entry = {
    aedes,
    server: null,
    host,
    port,
    containerIds: new Set(),
    credentials: {},
    // containerId -> the client that last published its telemetry, and the
    // callbacks to run when that client goes away
    clients: new Map(),
    onDisconnect: new Map(),
    ready: null
  }

  secureBroker(aedes, {
    containerIds: entry.containerIds,
    credentials: entry.credentials,
    telemetryTopics: Bitdeer.TELEMETRY_TOPICS,
    commandTopics: Bitdeer.COMMAND_TOPICS
  })

  aedes.on('publish', (packet, client) => {
    if (!client) return
    for (const containerId of entry.containerIds) {
      if (Bitdeer.TELEMETRY_TOPICS.some((name) => packet.topic === `${containerId}${name}`)) {
        entry.clients.set(containerId, client)
      }
    }
  })
  aedes.on('clientDisconnect', (client) => {
    for (const [containerId, bound] of entry.clients) {
      if (bound !== client) continue
      entry.clients.delete(containerId)
      for (const cb of entry.onDisconnect.get(containerId) || []) cb()
    }
  })

  const server = tlsOpts ? tls.createServer(tlsOpts, aedes.handle) : net.createServer(aedes.handle)
  entry.server = server

  entry.ready = (async () => {
    await aedes.listen()
    // aedes keeps two heartbeat intervals; V2 has no disconnect, so nothing it
    // owns may hold the process open.
    if (aedes._heartbeatInterval) aedes._heartbeatInterval.unref()
    if (aedes._clearWillInterval) aedes._clearWillInterval.unref()
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host, port }, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.unref()
    if (!hasMqttCredentials(entry.credentials)) {
      // The D40 dials in over the network, so the broker cannot default to loopback. An open
      // broker on a reachable interface lets any host that can reach the port publish as a
      // container, so say so where an operator will see it rather than only under DEBUG.
      if (isLoopback(host)) {
        debug('bitdeer worker %s: MQTT broker %s accepts anonymous clients on loopback', workerId, key)
      } else {
        console.warn(`[mdk-worker-bitdeer] WARNING: worker ${workerId} serves MQTT on ${key} without login — any host that can reach that port can connect as a container. Set mqttCredentials (and mqttTls), bind mqttHost to the container network's interface, and keep the port off other networks.`)
      }
    }
    debug('broker up on %s', key)
  })().catch((err) => {
    // Left in the registry so every device on this address reports the same
    // failure from its handlers instead of retrying the bind.
    throw new Error(`ERR_MQTT_BIND_FAILED: ${key}: ${err.message}`, { cause: err })
  })
  // Handlers await `ready`; an unobserved rejection must not take the process down.
  entry.ready.catch(() => {})

  _brokers().set(key, entry)
  return entry
}

/**
 * Starts the broker on `host:port`, or joins the one already there, and
 * registers `containerId` on it (its credentials too, when given). Returns
 * { aedes, ready }: `ready` resolves once the broker
 * listens and rejects with ERR_MQTT_BIND_FAILED when it cannot.
 * `onDisconnect` runs when the client publishing this container's telemetry
 * disconnects.
 */
function joinBroker ({ host, port, containerId, credentials, tlsOpts, workerId, onDisconnect }) {
  const key = `${host}:${port}`
  const entry = _brokers().get(key) || _start(key, { host, port, tlsOpts, workerId })

  if (credentials) {
    const merged = { ...entry.credentials, [containerId]: credentials }
    validateCredentials(merged)
    entry.credentials[containerId] = credentials
  }
  entry.containerIds.add(containerId)
  if (onDisconnect) {
    if (!entry.onDisconnect.has(containerId)) entry.onDisconnect.set(containerId, [])
    entry.onDisconnect.get(containerId).push(onDisconnect)
  }

  return { aedes: entry.aedes, ready: entry.ready }
}

/** Closes every broker this process started (tests, or a host shutting down). */
async function closeBrokers () {
  const brokers = _brokers()
  const entries = [...brokers.values()]
  brokers.clear()
  await Promise.all(entries.map(async (entry) => {
    await new Promise((resolve) => entry.aedes.close(() => resolve()))
    if (entry.server.listening) await new Promise((resolve) => entry.server.close(() => resolve()))
  }))
}

module.exports = { joinBroker, closeBrokers, hasMqttCredentials, isLoopback }
