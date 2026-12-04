'use strict'

const test = require('brittle')
const path = require('path')
const { loadContract, createInstance, validateParams } = require('@tetherto/mdk-worker')
const mockServer = require('../../mock/server')

const PKG_DIR = path.join(__dirname, '..', '..')

async function startMock (t, type = 'hk3') {
  const mock = mockServer.createServer({ host: '127.0.0.1', port: 0, type })
  await mock.ready
  t.teardown(() => mock.exit())
  return mock.app.server.address().port
}

function instanceFor (id, opts, config = {}) {
  const { dir, entries } = loadContract(PKG_DIR)
  return createInstance({ dir, entries, device: { id, opts, env: {}, config, workerId: 'antspace-test' } })
}

test('contract loads from the package root with every declared handler', (t) => {
  const { contract, entries, publishedContract } = loadContract(PKG_DIR)
  t.is(contract.metadata.brand, 'Antspace')
  t.is(entries.telemetry.size, 5)
  t.is(entries.commands.size, 5)
  for (const entry of publishedContract.capabilities.telemetry) {
    t.is(entry.handler, undefined, `${entry.name} handler path stripped from published contract`)
  }
})

test('device load validates the config and the model', (t) => {
  t.exception(() => instanceFor('x', { address: '127.0.0.1' }), /ERR_DEVICE_CONFIG_INVALID/)
  t.exception(() => instanceFor('x', { address: '127.0.0.1', port: 8000, model: 'bogus' }), /ERR_MODEL_INVALID/)
  t.exception(() => instanceFor('x', { address: '127.0.0.1', port: 8000 }), /ERR_MODEL_INVALID/)
})

test('hk3: channels read the cooler state', async (t) => {
  const port = await startMock(t)
  const instance = instanceFor('AS-T1', { address: '127.0.0.1', port, model: 'hk3' })

  for (const name of ['inlet_temp', 'outlet_temp', 'liquid_supply_temp']) {
    const value = await instance.telemetry.get(name)({})
    t.ok(typeof value === 'number', `${name} = ${value}`)
  }
  const cooling = await instance.telemetry.get('cooling_status')({})
  t.ok(['running', 'stopped'].includes(cooling), `cooling_status ${cooling}`)

  const snap = await instance.telemetry.get('snap')({})
  t.is(snap.success, true)
  t.ok(typeof snap.stats.power_w === 'number')
  t.ok(snap.stats.container_specific)
  t.ok(snap.config.container_specific)
})

test('immersion: the snapshot keeps the legacy shape', async (t) => {
  const port = await startMock(t, 'immersion')
  const instance = instanceFor('AS-T2', { host: '127.0.0.1', port, model: 'immersion' })

  const snap = await instance.telemetry.get('snap')({})
  t.is(snap.success, true)
  t.ok(['running', 'stopped', 'error'].includes(snap.stats.status))
  t.ok(snap.stats.container_specific)
  t.ok(snap.config.container_specific)
})

test('the model comes from the legacy type tag or the worker config too', async (t) => {
  const port = await startMock(t)
  const byType = instanceFor('AS-T3', { address: '127.0.0.1', port, type: 'container-as-hk3' })
  const byConfig = instanceFor('AS-T4', { address: '127.0.0.1', port }, { model: 'hk3' })
  t.ok(typeof await byType.telemetry.get('inlet_temp')({}) === 'number')
  t.ok(typeof await byConfig.telemetry.get('inlet_temp')({}) === 'number')
})

test('commands drive the cooler endpoint', async (t) => {
  const port = await startMock(t)
  const instance = instanceFor('AS-T6', { address: '127.0.0.1', port, model: 'hk3' })

  t.is((await instance.commands.get('resetCoolingSystem')({})).success, true)
  t.is((await instance.commands.get('setLiquidSupplyTemperature')({ temperature: 36 })).success, true)
  t.is(await instance.telemetry.get('liquid_supply_temp')({}), 36, 'set point applied')
  t.is((await instance.commands.get('switchCoolingSystem')({ enabled: true })).success, true)

  // Declared by the contract, but the Antspace controller has no endpoint for them.
  await t.exception(instance.commands.get('switchContainer')({ enabled: true }), /ERR_NO_IMPL/)
  await t.exception(instance.commands.get('switchSocket')({ args: [['1', '1', true]] }), /ERR_NO_IMPL/)
})

test('setLiquidSupplyTemperature rejects a set point outside the 0-100 °C sanity limit', (t) => {
  const { contract } = loadContract(PKG_DIR)
  const { params } = contract.capabilities.commands.find((c) => c.name === 'setLiquidSupplyTemperature')

  t.is(validateParams(params, { temperature: -1 }), 'ERR_PARAM_RANGE: temperature below min 0')
  t.is(validateParams(params, { temperature: 101 }), 'ERR_PARAM_RANGE: temperature above max 100')
  t.is(validateParams(params, { temperature: 0 }), null, 'min is inclusive')
  t.is(validateParams(params, { temperature: 100 }), null, 'max is inclusive')
})

test('an unreachable container fails every channel with ERR_CONTAINER_UNREACHABLE', async (t) => {
  const mock = mockServer.createServer({ host: '127.0.0.1', port: 0, type: 'hk3' })
  await mock.ready
  const port = mock.app.server.address().port
  await mock.exit()
  const instance = instanceFor('AS-DOWN', { address: '127.0.0.1', port, model: 'hk3', timeout: 1000 })

  await t.exception(instance.telemetry.get('snap')({}), /ERR_CONTAINER_UNREACHABLE/)
  await t.exception(instance.telemetry.get('inlet_temp')({}), /ERR_CONTAINER_UNREACHABLE/)
  await t.exception(instance.commands.get('resetCoolingSystem')({}), /ERR_CONTAINER_UNREACHABLE/)
})
