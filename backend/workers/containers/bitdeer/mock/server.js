'use strict'

const fs = require('fs')
const path = require('path')
const ContainerMock = require('@tetherto/mdk-worker-mock').ContainerMock
const MqttTransport = require('@tetherto/mdk-worker-mock').MqttTransport

class BitdeerMock extends ContainerMock {
  static dir = __dirname
  static TYPES = ['d40_m56', 'd40_m30', 'd40_a1346', 'd40_s19xp']
  static defaultPort = 10883
  static extraCliOptions = {
    id: { type: 'string', default: 'C024_D40', description: 'container id (MQTT topic prefix)' },
    username: { type: 'string', description: 'MQTT login username (the container\'s mqttCredentials)' },
    password: { type: 'string', description: 'MQTT login password (the container\'s mqttCredentials)' }
  }

  constructor (ctx = {}) {
    super(ctx)
    // `containerId` is the plugin's name for the topic prefix, so one opts
    // object serves both under `mdk run`.
    this.ctx.id = this.ctx.id || this.ctx.containerId || BitdeerMock.extraCliOptions.id.default
    // Likewise `mqttCredentials` is the login the mock dials with: the device's
    // own `{ username, password }` or the Worker-level map keyed by container id.
    const all = this.ctx.mqttCredentials || {}
    const creds = all[this.ctx.id] || all
    this.ctx.username = this.ctx.username ?? creds.username
    this.ctx.password = this.ctx.password ?? creds.password
  }

  // The type may arrive as the mock's own `d40_m56`, the plugin's bare model
  // (`m56`) or its legacy tag (`container-bd-d40-m56`), each optionally with
  // `+P` capability suffixes.
  _resolveType () {
    const [raw, ...cap] = String(this.ctx.type || this.ctx.model || '').split('+')
    this.ctx.cap = cap.map((c) => c.toUpperCase())
    const name = raw.toLowerCase()
    if (!name || this.constructor.TYPES.includes(name)) return name
    const model = name.split('-').pop().replace(/^d40_/, '')
    return this.constructor.TYPES.includes(`d40_${model}`) ? `d40_${model}` : name
  }

  _loadState () {
    this._loaded = require('./d40/initialState')(this.ctx)
    this.state = this._loaded.state !== undefined ? this._loaded.state : this._loaded
    this._stateCleanup = typeof this._loaded.cleanup === 'function' ? this._loaded.cleanup : null
  }

  createTransport () {
    return new MqttTransport(this, { emitter: this._resolveEmitter() })
  }

  _resolveEmitter () {
    const d40 = path.join(this.constructor.dir, 'd40')
    const order = [path.join(d40, this.ctx.type.toLowerCase()), path.join(d40, 'default')]
    const found = order.find((p) => fs.existsSync(p + '.js'))
    if (!found) throw new Error('ERR_MODEL_NOTFOUND')
    return require(found)
  }
}

module.exports = BitdeerMock.expose(module)
