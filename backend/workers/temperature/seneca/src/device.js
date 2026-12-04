'use strict'

const { id, opts, config, logger } = require('@tetherto/mdk-worker/device')
const ModbusFacility = require('@tetherto/svc-facs-modbus')
const SenecaSensor = require('../lib/seneca.sensor')

// The Modbus client's own default; the sensor's read timeout must be set too,
// or an unset one would expire after a millisecond.
const DEFAULT_TIMEOUT_MS = 5000

// WorkerRuntimeV2 loads this module once per device into a private registry,
// so the instance built here is that device's for the life of the process.
// opts is the seed device's own config (mdk.yaml `devices[].opts`); config is
// the worker-level block shared by every device.
const address = opts.address || opts.host
if (!address || !opts.port || opts.unitId === undefined || opts.register === undefined) {
  throw new Error('ERR_DEVICE_CONFIG_INVALID: address, port, unitId and register are required')
}

// getClient is stateless per call — one facility per device is cheap and
// keeps the module free of cross-device state.
const modbusFac = new ModbusFacility({}, {}, {})

const device = new SenecaSensor({
  ...opts,
  address,
  timeout: opts.timeout || config.timeout || DEFAULT_TIMEOUT_MS,
  getClient: modbusFac.getClient.bind(modbusFac),
  conf: { ...config.conf, ...opts.conf },
  id
})

device.on('error', (e) => {
  logger('device error: %s', e.message)
})

// The Modbus socket stays open for the life of the process (V2 has no
// disconnect). Unref it on every connect — a reconnect gets a fresh handle —
// so a host that is done, such as the smoke runner, can exit without it.
device.client.client.on('connect', () => device.client.client.unref())

module.exports = device
