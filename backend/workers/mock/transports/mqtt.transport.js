'use strict'

const BaseTransport = require('./base.transport')

class MqttTransport extends BaseTransport {
  listen (host, port) {
    const mqtt = this._require('mqtt')
    this.client = mqtt.connect(`mqtt://${host}:${port}`, this._connectOptions())
    // A refused login (bad credentials) surfaces as an 'error' event, which
    // would otherwise crash the mock; log it and let the client retry. Every
    // retry re-emits the same error, so log it once until the next connect.
    let lastError = null
    this.client.on('connect', () => { lastError = null })
    this.client.on('error', (err) => {
      if (err.message === lastError) return
      lastError = err.message
      console.error(`[mock] mqtt ${host}:${port}: ${err.message}`)
    })
    this._cleanup = this.handlers.emitter(this.ctx, this.client, this.state)
    this.client.on('end', () => this._runCleanup())
    return this
  }

  // Log in only when the mock was given credentials; a broker without
  // mqttCredentials takes anonymous clients.
  _connectOptions () {
    const { username, password } = this.ctx
    if ((username == null) !== (password == null)) {
      console.warn(`[mock] mqtt: ${username == null ? 'password' : 'username'} set without ${username == null ? 'username' : 'password'}; ${username == null ? 'connecting anonymously' : 'logging in without a password'}`)
    }
    return username != null ? { username, password } : {}
  }

  _runCleanup () {
    if (typeof this._cleanup === 'function') this._cleanup()
    this._cleanup = null
  }

  close () {
    // force-end: a client stuck in a reconnect loop (broker gone) never
    // flushes, so a graceful end() can leave its retry timer holding the
    // event loop open. Cleanup runs here too — 'end' may never fire then.
    if (this.client) this.client.end(true)
    this._runCleanup()
  }

  get listening () {
    return !!(this.client && this.client.connected)
  }
}

module.exports = MqttTransport
