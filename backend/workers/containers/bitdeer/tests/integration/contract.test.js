'use strict'

const net = require('net')
const test = require('brittle')
const path = require('path')
const mqtt = require('mqtt')
const { loadContract, createInstance } = require('@tetherto/mdk-worker')
const mockServer = require('../../mock/server')
const { closeBrokers } = require('../../lib/broker')

const PKG_DIR = path.join(__dirname, '..', '..')
const HOST = '127.0.0.1'

async function freePort () {
  const srv = net.createServer()
  await new Promise((resolve) => srv.listen(0, HOST, resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

function instanceFor (id, opts, config = {}) {
  const { dir, entries } = loadContract(PKG_DIR)
  return createInstance({ dir, entries, device: { id, opts, env: {}, config, workerId: 'bitdeer-test' } })
}

// Device first, so its broker is up before the mock (an MQTT client) dials it.
function startMock (t, opts) {
  const mock = mockServer.createServer(opts)
  t.teardown(() => mock.exit())
  return mock
}

test.hook('close the brokers left by earlier runs', () => closeBrokers())

test('contract loads from the package root with every declared handler', (t) => {
  const { contract, entries, publishedContract } = loadContract(PKG_DIR)
  t.is(contract.metadata.provider, 'bitdeer')
  t.is(entries.telemetry.size, 5)
  t.is(entries.commands.size, 7)
  for (const entry of publishedContract.capabilities.telemetry) {
    t.is(entry.handler, undefined, `${entry.name} handler path stripped from published contract`)
  }
})

test('device load validates containerId and the model', (t) => {
  t.teardown(() => closeBrokers())
  t.exception(() => instanceFor('x', { host: HOST, port: 1 }), /ERR_DEVICE_CONFIG_INVALID/)
  t.exception(() => instanceFor('x', { host: HOST, port: 1, containerId: 'C', model: 'bogus' }), /ERR_MODEL_INVALID/)
  t.exception(() => instanceFor('x', { host: HOST, port: 1, containerId: 'C' }), /ERR_MODEL_INVALID/)
  t.exception(() => instanceFor('x', { host: HOST, port: 1, containerId: 'C', model: 'm56', mqttCredentials: { username: '' } }), /ERR_MQTT_CREDENTIALS_INVALID/)
})

test('channels and commands over the worker-served broker, with the mock on the same opts', async (t) => {
  t.teardown(() => closeBrokers())
  const port = await freePort()
  // The opts object `mdk run` hands to both the plugin and the mock.
  const opts = { host: HOST, port, serial: 'BD-0', containerId: 'BD_T1', model: 'm56', conf: { delay: 0 } }
  const instance = instanceFor('BD-T1', opts)
  startMock(t, opts)

  const power = await instance.telemetry.get('container_power')({})
  t.ok(typeof power === 'number' && power > 0, `container_power ${power} W`)
  const temp = await instance.telemetry.get('temperature')({})
  t.ok(typeof temp === 'number', `temperature ${temp} C`)
  t.ok(/^tank1:(enabled|disabled),tank2:(enabled|disabled)$/.test(await instance.telemetry.get('tank_status')({})))
  t.ok(['enabled', 'disabled'].includes(await instance.telemetry.get('exhaust_status')({})))

  const snap = await instance.telemetry.get('snap')({})
  t.is(snap.success, true)
  t.ok(snap.stats.container_specific.pdu_data.some((pdu) => !pdu.offline), 'the mock publishes PDUs')
  t.ok(snap.config.container_specific.tactics)

  const ok = { success: true }
  t.alike(await instance.commands.get('setTankEnabled')({ tankIndex: 1, status: false }), ok)
  t.alike(await instance.commands.get('setAirExhaustEnabled')({ status: false }), ok)
  t.alike(await instance.commands.get('resetAlarm')({}), ok)
  t.alike(await instance.commands.get('setTemperatureSettings')({ settings: { coldOil: 25 } }), ok)
  t.alike(await instance.commands.get('switchContainer')({ enabled: false }), ok)
  t.alike(await instance.commands.get('switchCoolingSystem')({ enabled: true }), ok)
  t.alike(await instance.commands.get('switchSocket')({ args: [['1-1', '1', false]] }), ok)

  // The mock applies ParameterSet and republishes every 5 s.
  const deadline = Date.now() + 8000
  let tank
  while (Date.now() < deadline) {
    tank = await instance.telemetry.get('tank_status')({})
    if (tank.startsWith('tank1:disabled')) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  t.ok(tank.startsWith('tank1:disabled'), `setTankEnabled round-tripped through the mock: ${tank}`)
})

test('commands validate their own params', async (t) => {
  t.teardown(() => closeBrokers())
  const port = await freePort()
  const opts = { host: HOST, port, containerId: 'BD_T2', model: 'm30' }
  const instance = instanceFor('BD-T2', opts)
  startMock(t, opts)

  await t.exception(instance.commands.get('switchContainer')({ enabled: 'yes' }), /ERR_SWITCH_CONTAINER_ENABLED_INVALID/)
  await t.exception(instance.commands.get('setTankEnabled')({ tankIndex: 0, status: true }), /ERR_TANK_INDEX_INVALID/)
  await t.exception(instance.commands.get('switchSocket')({ args: 'x' }), /ERR_SWITCH_SOCKET_ARGS_INVALID/)
  await t.exception(instance.commands.get('setTemperatureSettings')({ settings: null }), /ERR_TEMPERATURE_SETTINGS_INVALID/)
})

test('two devices on one listen address share a broker, and each reads only its own container', async (t) => {
  t.teardown(() => closeBrokers())
  const port = await freePort()
  const a = instanceFor('BD-A', { host: HOST, port, containerId: 'BD_A', type: 'container-bd-d40-m56' })
  const b = instanceFor('BD-B', { host: HOST, port, containerId: 'BD_B', model: 's19xp', stateWaitMs: 0 })
  startMock(t, { host: HOST, port, containerId: 'BD_A', type: 'd40_m56' })

  t.ok(typeof await a.telemetry.get('container_power')({}) === 'number', 'A reads through the shared broker')
  await t.exception(b.telemetry.get('temperature')({}), /ERR_OFFLINE/, 'B has no container publishing')

  startMock(t, { host: HOST, port, containerId: 'BD_B', model: 's19xp', stateWaitMs: 0 })
  const deadline = Date.now() + 5000
  let value
  while (Date.now() < deadline && value === undefined) {
    value = await b.telemetry.get('temperature')({}).catch(() => undefined)
    if (value === undefined) await new Promise((resolve) => setTimeout(resolve, 200))
  }
  t.ok(typeof value === 'number', 'B reads once its container connects')
})

test('a container that disconnects goes offline at once; commands refuse too', async (t) => {
  t.teardown(() => closeBrokers())
  const port = await freePort()
  const opts = { host: HOST, port, containerId: 'BD_DOWN', model: 'a1346' }
  const instance = instanceFor('BD-DOWN', opts)
  const mock = mockServer.createServer(opts)

  t.ok(typeof await instance.telemetry.get('container_power')({}) === 'number')
  mock.exit()
  await new Promise((resolve) => setTimeout(resolve, 300))

  const started = Date.now()
  await t.exception(instance.telemetry.get('snap')({}), /ERR_OFFLINE/)
  await t.exception(instance.commands.get('resetAlarm')({}), /ERR_OFFLINE/)
  t.ok(Date.now() - started < 1000, 'no first-state wait once the container has been seen')
})

test('a container that never connects fails ERR_OFFLINE after stateWaitMs', async (t) => {
  t.teardown(() => closeBrokers())
  const port = await freePort()
  const instance = instanceFor('BD-NONE', { host: HOST, port, containerId: 'BD_NONE', model: 'm56', stateWaitMs: 300 })
  await t.exception(instance.telemetry.get('temperature')({}), /ERR_OFFLINE/)
})

test('a broker that cannot bind fails every handler with ERR_MQTT_BIND_FAILED', async (t) => {
  t.teardown(() => closeBrokers())
  const squatter = net.createServer()
  await new Promise((resolve) => squatter.listen(0, HOST, resolve))
  t.teardown(() => new Promise((resolve) => squatter.close(resolve)))
  const instance = instanceFor('BD-BIND', { host: HOST, port: squatter.address().port, containerId: 'BD_BIND', model: 'm56' })
  await t.exception(instance.telemetry.get('snap')({}), /ERR_MQTT_BIND_FAILED/)
})

test('with mqttCredentials, a container must log in with its own', async (t) => {
  t.teardown(() => closeBrokers())
  const port = await freePort()
  const credentials = { username: 'd40-1', password: 's3cret' }
  const instance = instanceFor('BD-AUTH', { host: HOST, port, containerId: 'BD_AUTH', model: 'm56', mqttCredentials: credentials, stateWaitMs: 0 })
  await instance.telemetry.get('snap')({}).catch(() => {}) // broker is up

  const denied = mqtt.connect(`mqtt://${HOST}:${port}`, { username: 'd40-1', password: 'nope', reconnectPeriod: 0 })
  t.teardown(() => denied.end(true))
  const err = await new Promise((resolve) => denied.once('error', resolve))
  t.ok(/Bad username or password|Not authorized/i.test(err.message), `bad password refused: ${err.message}`)

  const allowed = mqtt.connect(`mqtt://${HOST}:${port}`, { ...credentials, reconnectPeriod: 0 })
  t.teardown(() => allowed.end(true))
  await new Promise((resolve, reject) => { allowed.once('connect', resolve); allowed.once('error', reject) })
  t.pass('own credentials accepted')
})
