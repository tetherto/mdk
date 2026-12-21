'use strict'

const net = require('net')

const CONNECT_TIMEOUT_MS = 2000

/**
 * CGMiner ASCII API client: one connection per request, which writes the
 * command and reads until the miner closes the connection.
 *
 * `timeout` bounds the whole request and `connectTimeout` (default 2000, never
 * above `timeout`) its TCP connect, so a host that never answers a SYN fails
 * in two seconds rather than the OS connect timeout (75 s on macOS, about
 * 2 min on Linux), while a miner that is up keeps all of `timeout` to reply.
 * Requests run one at a time,
 * `delay` ms apart. A request the miner did not answer (no connection, or
 * nothing within `timeout`) fails every request queued behind it with the
 * same error: they would wait a timeout each for a miner that has just not
 * answered. One that fails after the miner connected, such as a reset
 * mid-reply, fails alone. A connection lives for one request, so
 * nothing holds the process open longer than a pending request's timeout.
 *
 * request(command) resolves to the reply text, or rejects with
 * `ERR_MINER_READ_FAILED: empty reply` when the miner closes without one;
 * transport errors carry plain socket messages (`connect ECONNREFUSED ...`,
 * `no connection within 2000 ms`, `no answer within 10000 ms`). After stop()
 * every request is refused.
 */
function createCgminerRpc ({ tcpOpts, timeout, connectTimeout = CONNECT_TIMEOUT_MS, delay }) {
  const queue = []
  let running = false
  let stopped = false

  function exchange (command) {
    return new Promise((resolve, reject) => {
      const chunks = []
      const socket = net.connect({ host: tcpOpts.host, port: tcpOpts.port })
      socket.setEncoding('utf-8')
      let connected = false
      const giveUp = (message) => () => {
        socket.destroy()
        reject(Object.assign(new Error(message), { noAnswer: true }))
      }
      const started = Date.now()
      const connectMs = Math.min(connectTimeout, timeout)
      let timer = setTimeout(giveUp(`no connection within ${connectMs} ms`), connectMs)
      socket.on('connect', () => {
        connected = true
        clearTimeout(timer)
        timer = setTimeout(giveUp(`no answer within ${timeout} ms`), timeout - (Date.now() - started))
        socket.write(command)
      })
      socket.on('data', (chunk) => chunks.push(chunk))
      socket.on('error', (err) => {
        clearTimeout(timer)
        reject(Object.assign(err, { noAnswer: !connected }))
      })
      socket.on('close', () => {
        clearTimeout(timer)
        resolve(chunks.join(''))
      })
    })
  }

  async function drain () {
    running = true
    while (queue.length) {
      const job = queue.shift()
      try {
        const reply = await exchange(job.command)
        // A miner that closes without a word refused the command (CGMiner
        // does this for one it does not know). It answered, so the queue
        // goes on.
        if (reply) job.resolve(reply)
        else job.reject(new Error('ERR_MINER_READ_FAILED: empty reply'))
        await new Promise((resolve) => setTimeout(resolve, delay))
      } catch (err) {
        job.reject(err)
        if (err.noAnswer) for (const queued of queue.splice(0)) queued.reject(err)
      }
    }
    running = false
  }

  return {
    request (command) {
      if (stopped) return Promise.reject(new Error('client stopped'))
      return new Promise((resolve, reject) => {
        queue.push({ command, resolve, reject })
        if (!running) drain()
      })
    },

    // Nothing to close between requests; whatever is still queued fails, and
    // so does every later request: a handler the runtime gave up on may still
    // be running, and must not open a socket once the device is closed.
    async stop () {
      stopped = true
      const err = new Error('client stopped')
      for (const queued of queue.splice(0)) queued.reject(err)
    }
  }
}

module.exports = { createCgminerRpc }
