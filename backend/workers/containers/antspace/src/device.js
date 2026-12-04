'use strict'

const { id, opts, config, logger } = require('@tetherto/mdk-worker/device')
const { HttpClient } = require('@tetherto/mdk-worker/kit')
const AntspaceHydro = require('../lib/antspace.hydro')
const AntspaceImmersion = require('../lib/antspace.immersion')

// WorkerRuntimeV2 loads this module once per device into a private registry,
// so the container built here is that device's for the life of the process.
// opts is the seed device's own config (mdk.yaml `devices[].opts`); config is
// the worker-level block shared by every device.
const MODEL_CLASSES = {
  hk3: AntspaceHydro,
  immersion: AntspaceImmersion
}

const DEFAULT_TIMEOUT_MS = 10000

const address = opts.address || opts.host
if (!address || !opts.port) {
  throw new Error('ERR_DEVICE_CONFIG_INVALID: address and port are required')
}

// `model` on the device, else the legacy type tag's last segment
// (container-as-hk3), else the worker-level default.
const model = opts.model || (opts.type ? opts.type.split('-').pop() : null) || config.model
const ContainerClass = MODEL_CLASSES[model]
if (!ContainerClass) throw new Error(`ERR_MODEL_INVALID: ${model} (one of ${Object.keys(MODEL_CLASSES).join(', ')})`)

// A plain HTTP client: no socket outlives a request, so nothing here holds the
// process open. Every request has a timeout — without one a container that
// stops answering hangs the read.
const httpClient = new HttpClient({ timeout: opts.timeout || config.timeout || DEFAULT_TIMEOUT_MS })

const device = new ContainerClass({
  ...opts,
  address,
  model,
  client: httpClient,
  conf: { ...config.conf, ...opts.conf },
  id
})

device.on('error', (e) => {
  logger('device error: %s', e.message)
})

module.exports = device
