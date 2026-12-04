'use strict'

const test = require('brittle')
const { once } = require('node:events')
const path = require('path')
const { loadContract, createInstance } = require('@tetherto/mdk-worker')
const mockServer = require('../../mock/server')

const PKG_DIR = path.join(__dirname, '..', '..')

async function startMock (t, ctx = {}) {
  const mock = mockServer.createServer({ host: '127.0.0.1', port: 0, type: 'seneca', ...ctx })
  await once(mock.server, 'listening')
  t.teardown(() => mock.exit())
  return { mock, port: mock.server.address().port }
}

function instanceFor (id, opts, config = {}) {
  const { dir, entries } = loadContract(PKG_DIR)
  return createInstance({ dir, entries, device: { id, opts, env: {}, config, workerId: 'seneca-test' } })
}

test('contract loads from the package root with every declared handler', (t) => {
  const { contract, entries, publishedContract } = loadContract(PKG_DIR)
  t.is(contract.metadata.provider, 'seneca')
  t.is(entries.telemetry.size, 2)
  t.is(entries.commands.size, 0)
  for (const entry of publishedContract.capabilities.telemetry) {
    t.is(entry.handler, undefined, `${entry.name} handler path stripped from published contract`)
  }
})

test('a device without address, port, unitId and register fails to load', (t) => {
  t.exception(() => instanceFor('SEN-X', { address: '127.0.0.1', port: 502, unitId: 0 }), /ERR_DEVICE_CONFIG_INVALID/)
})

test('snap and temperature read the sensor register', async (t) => {
  const { port } = await startMock(t)
  // No timeout set: the device module's default must apply, not an instant expiry.
  const instance = instanceFor('SEN-T1', { host: '127.0.0.1', port, unitId: 0, register: 3 })

  const snap = await instance.telemetry.get('snap')({})
  t.is(snap.success, true)
  t.is(snap.stats.status, 'ok')
  t.ok(typeof snap.stats.temp_c === 'number')

  const temperature = await instance.telemetry.get('temperature')({})
  t.ok(temperature >= 30 && temperature < 45, `temperature ${temperature} C`)
})

test('channels of one sweep share a single Modbus read', async (t) => {
  let requests = 0
  const telemetry = { sendRequest: () => { requests++ } }
  const { port } = await startMock(t, { telemetry })
  const instance = instanceFor('SEN-T2', { address: '127.0.0.1', port, unitId: 0, register: 3 })

  // The runtime hands one params object to every handler of a sweep.
  const sweep = {}
  await instance.telemetry.get('snap')(sweep)
  await instance.telemetry.get('temperature')(sweep)
  t.is(requests, 1)

  // A new pull (new params object) reads the sensor again.
  await instance.telemetry.get('temperature')({})
  t.is(requests, 2)
})

test('the 850.0 sentinel fails the temperature channel with ERR_SENSOR_FAULT', async (t) => {
  const { port } = await startMock(t, { error: true })
  const instance = instanceFor('SEN-FAULT', { address: '127.0.0.1', port, unitId: 0, register: 3 })

  const snap = await instance.telemetry.get('snap')({})
  t.is(snap.stats.status, 'error')
  t.is(snap.stats.temp_c, 850)
  await t.exception(instance.telemetry.get('temperature')({}), /ERR_SENSOR_FAULT/)
})

test('a register outside the sensor map fails with ERR_SENSOR_READ_FAILED', async (t) => {
  const { port } = await startMock(t)
  const instance = instanceFor('SEN-REG', { address: '127.0.0.1', port, unitId: 0, register: 40 })

  await t.exception(instance.telemetry.get('temperature')({}), /ERR_SENSOR_READ_FAILED/)
})

test('an unreachable sensor fails every channel with ERR_SENSOR_UNREACHABLE', async (t) => {
  const { port, mock } = await startMock(t)
  mock.exit()
  const instance = instanceFor('SEN-DOWN', { address: '127.0.0.1', port, unitId: 0, register: 3, timeout: 1000 })

  await t.exception(instance.telemetry.get('snap')({}), /ERR_SENSOR_UNREACHABLE/)
  await t.exception(instance.telemetry.get('temperature')({}), /ERR_SENSOR_UNREACHABLE/)
})
