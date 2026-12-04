'use strict'

const crypto = require('crypto')
const pino = require('pino')

// Everything the gateway prints — Fastify's request lines and every plugin's
// logger — goes through one destination, so a plugin failure is formatted and
// ordered like the rest of the log instead of arriving as a bare console line.

let destination = null

function _destination () {
  if (destination) return destination

  // Human-readable in a terminal; NDJSON when stdout is piped, which is what
  // Docker, systemd and log shippers expect to parse.
  destination = process.stdout.isTTY
    ? require('pino-pretty')({
      colorize: true,
      translateTime: 'HH:MM:ss',
      ignore: 'pid,hostname',
      singleLine: true
    })
    : pino.destination(1)

  return destination
}

// `debug: 0` in the gateway's common.json is the default, so debug lines are
// opt-in the same way they are for the other facilities.
function _level (conf) {
  return conf?.debug ? 'debug' : 'info'
}

// Fastify announces every address it binds, and logs an "incoming request" line
// paired with each "request completed". The CLI already prints the gateway URL,
// and one line per request is what an operator can actually read.
const hooks = {
  logMethod (args, method) {
    const msg = typeof args[0] === 'string' ? args[0] : typeof args[1] === 'string' ? args[1] : ''
    if (msg.startsWith('Server listening at') || msg === 'incoming request') return
    return method.apply(this, args)
  }
}

function fastifyLoggerOptions (conf) {
  return { level: _level(conf), stream: _destination(), hooks }
}

// `mdk status` probes a running Gateway with `GET /`, which no stack routes, so
// each probe used to print "Route GET:/ not found" and a 404 "request completed"
// into the `mdk run` terminal. The probe proves it is local by sending, in this
// header, a random token the Gateway writes to a 0600 file under the project's
// `.mdk/` at start. Loopback alone proves nothing: a reverse proxy on the same
// host reaches the Gateway over loopback for every external caller and may
// forward their headers as they are.
const STATUS_PROBE_HEADER = 'x-mdk-status-probe'
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Fastify's `disableRequestLogging` predicate for this Gateway's `mdk status`
 * probe: true only for `GET /` over loopback carrying `token`. No token, no
 * predicate: every request logs.
 */
function createStatusProbeCheck (token) {
  if (typeof token !== 'string' || !token) return undefined
  const want = Buffer.from(token)
  return function isStatusProbe (request) {
    const raw = request.raw || request
    if (raw.method !== 'GET' || raw.url !== '/' || !LOOPBACK.has(raw.socket?.remoteAddress)) return false
    const got = raw.headers?.[STATUS_PROBE_HEADER]
    if (typeof got !== 'string') return false
    const have = Buffer.from(got)
    return have.length === want.length && crypto.timingSafeEqual(have, want)
  }
}

let root = null

/**
 * The logger a plugin sees as `logger` on its ambient context: pino's
 * error/warn/info/debug/trace/fatal plus child(), tagged with the plugin name so
 * a line names who wrote it.
 */
function pluginLogger (name, conf) {
  if (!root) root = pino({ level: _level(conf) }, _destination())
  return root.child({ name })
}

/**
 * The same logger for the few things the gateway itself has to tell an operator
 * — a plugin's `onReady` callback throwing, say. Tagged like a plugin's so the
 * line names its source, and on the one stream, so it is ordered with the rest.
 */
function gatewayLogger (conf) {
  return pluginLogger('gateway', conf)
}

module.exports = { fastifyLoggerOptions, createStatusProbeCheck, STATUS_PROBE_HEADER, pluginLogger, gatewayLogger }
