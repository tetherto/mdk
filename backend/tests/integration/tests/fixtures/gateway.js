'use strict'

// Shared setup for the tests that run a real Gateway (startGateway) in front of
// real app runtimes (createAppRuntime) over a local HyperDHT testnet.

const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')
const { LOOPBACK } = require('./dht')

// The echo app the runtimes serve: routes for identity, JSON echo, a cached
// counter, errors and streamed replies.
const ECHO_APP = path.join(__dirname, 'echo-app')

function tmpDir (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-gateway-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// A logger that keeps its lines, so a runtime's output stays out of the TAP stream.
function capturingLogger () {
  const lines = []
  const logger = {}
  for (const level of ['error', 'warn', 'info', 'debug', 'trace', 'fatal']) {
    logger[level] = (...args) => lines.push(`${level}:${args.join(' ')}`)
  }
  logger.child = () => logger
  logger.lines = lines
  return logger
}

function freePort () {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, LOOPBACK, () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

module.exports = { ECHO_APP, tmpDir, capturingLogger, freePort }
