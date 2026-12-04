'use strict'

const { id, opts, config, logger, workerId } = require('@tetherto/mdk-worker/device')
const Bitdeer = require('../lib/bitdeer')
const { joinBroker } = require('../lib/broker')
const { DEFAULT_MQTT_PORT } = require('../lib/utils/constants')

const MODELS = ['a1346', 'm30', 'm56', 's19xp']

// WorkerRuntimeV2 loads this module once per device into a private registry,
// so the container built here is that device's for the life of the process.
// opts is the seed device's own config (mdk.yaml `devices[].opts`); config is
// the worker-level block shared by every device. The D40 is an MQTT client:
// it dials the broker this worker serves, shared by every device on the same
// listen address (see lib/broker.js).
if (!opts.containerId) {
  throw new Error('ERR_DEVICE_CONFIG_INVALID: containerId is required')
}

// `model` on the device, else the legacy type tag (container-bd-d40-m56 or
// the mock's d40_m56), else the worker-level default.
const model = _model(opts.model) || _model(opts.type) || _model(config.model)
if (!MODELS.includes(model)) {
  throw new Error(`ERR_MODEL_INVALID: ${opts.model || opts.type || config.model} (one of ${MODELS.join(', ')})`)
}

const credentials = opts.mqttCredentials ||
  (config.mqttCredentials && config.mqttCredentials[opts.containerId]) || undefined

const mqttHost = opts.mqttHost || config.mqttHost || opts.host || '0.0.0.0'
const mqttPort = opts.port || config.mqttPort || DEFAULT_MQTT_PORT

let container = null
const broker = joinBroker({
  host: mqttHost,
  port: mqttPort,
  containerId: opts.containerId,
  credentials,
  tlsOpts: config.mqttTls,
  workerId,
  onDisconnect: () => {
    logger('container %s disconnected from the broker', opts.containerId)
    if (container) container.markOffline()
  }
})

container = new Bitdeer({
  ...opts,
  server: broker.aedes,
  containerId: opts.containerId,
  mqttHost,
  mqttPort,
  // lib/bitdeer keys its PDU maps on `type`, the bare model
  type: model,
  conf: { ...config.conf, ...opts.conf },
  id
})

container.on('error', (e) => {
  logger('device error: %s', e.message)
})

function _model (value) {
  if (!value) return null
  return String(value).toLowerCase().split('-').pop().replace(/^d40_/, '')
}

module.exports = {
  container,
  ready: broker.ready,
  loadedAt: Date.now(),
  // how long a fresh device waits for the container's first publish before a
  // read fails ERR_OFFLINE — covers the D40 dialling in right after boot
  stateWaitMs: opts.stateWaitMs ?? config.stateWaitMs ?? 5000
}
