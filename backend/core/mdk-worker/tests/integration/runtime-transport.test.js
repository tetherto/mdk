'use strict'

const test = require('brittle')
const crypto = require('crypto')
const createTestnet = require('hyperdht/testnet')
const HyperswarmRPC = require('@hyperswarm/rpc')
const DHT = require('hyperdht')
const { WorkerRuntime } = require('../..')
const simPlugin = require('../fixtures/sim-plugin')
const { ACTIONS, MESSAGE_TYPES } = require('@tetherto/mdk-protocol/actions')
const { build, serialize, deserialize } = require('@tetherto/mdk-protocol/envelope')

const LOOPBACK = '127.0.0.1'

test('runtime serves MDK envelopes for N devices over one HRPC channel', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const callerKeyPair = DHT.keyPair()

  const runtime = new WorkerRuntime(simPlugin, {
    workerId: 'sim-rack-1',
    allowedKeys: [callerKeyPair.publicKey.toString('hex')],
    kernelTopic: crypto.randomBytes(32).toString('hex'),
    bootstrap: testnet.bootstrap,
    dhtHost: LOOPBACK,
    devices: [
      { deviceId: 'SIM-001', config: { hashrate: 100, power: 3000 } },
      { deviceId: 'SIM-002', config: { hashrate: 140, power: 3200 } }
    ]
  })
  await runtime.start()
  t.teardown(() => runtime.stop())

  const rpc = new HyperswarmRPC({ keyPair: callerKeyPair, dht: testnet.createNode({ keyPair: callerKeyPair }) })
  t.teardown(() => rpc.destroy())
  const send = async (opts) => {
    const envelope = build({ type: MESSAGE_TYPES.REQUEST, sender: 'kernel:kernel:test', ...opts })
    return deserialize(await rpc.request(runtime.getPublicKey(), 'mdk', serialize(envelope)))
  }

  const identity = await send({ action: ACTIONS.IDENTITY_REQUEST })
  t.is(identity.action, ACTIONS.IDENTITY_RESPONSE)
  t.is(identity.payload.workerId, 'sim-rack-1')
  t.alike(identity.payload.devices, [{ deviceId: 'SIM-001' }, { deviceId: 'SIM-002' }])

  const capability = await send({ action: ACTIONS.CAPABILITY_REQUEST })
  t.ok(capability.payload.contract.capabilities)
  t.is(capability.payload.contract.capabilities.telemetry[0].handler, undefined)

  const telemetry = await send({
    action: ACTIONS.TELEMETRY_PULL,
    deviceId: 'SIM-002',
    payload: { query: { type: 'hashrate_rt' } }
  })
  t.is(telemetry.payload.value, 140)

  const command = await send({
    action: ACTIONS.COMMAND_REQUEST,
    deviceId: 'SIM-001',
    payload: { commandId: 'cmd-wire-1', command: 'setPowerLimit', params: { limit_watts: 2500 } }
  })
  t.is(command.payload.status, 'SUCCESS')
  t.alike(command.payload.result, { deviceId: 'SIM-001', watts: 2500, ok: true })

  const pong = await send({ action: ACTIONS.HEALTH_PING })
  t.is(pong.payload.status, 'OK')
})

function bootRuntime (t, testnet, opts) {
  const runtime = new WorkerRuntime(simPlugin, {
    workerId: 'sim-rack-fw',
    bootstrap: testnet.bootstrap,
    dhtHost: LOOPBACK,
    devices: [{ deviceId: 'SIM-001', config: { hashrate: 100, power: 3000 } }],
    ...opts
  })
  t.teardown(() => runtime.stop())
  return runtime
}

test('runtime refuses to start without an allowlist (fail closed)', async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const runtime = bootRuntime(t, testnet, {})
  await t.exception(() => runtime.start(), /ERR_WORKER_ALLOWED_KEYS_REQUIRED/)
  t.exception(() => runtime.allowKey('nothex'), /ERR_WORKER_ALLOWED_KEY_INVALID/)
})

test('runtime firewall rejects unknown callers and honours allowKey/revokeKey', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const allowed = DHT.keyPair()
  const stranger = DHT.keyPair()
  const runtime = bootRuntime(t, testnet, { allowedKeys: [allowed.publicKey] })
  await runtime.start()

  const ping = build({ type: MESSAGE_TYPES.REQUEST, sender: 'kernel:kernel:test', action: ACTIONS.HEALTH_PING })

  const strangerRpc = new HyperswarmRPC({ keyPair: stranger, dht: testnet.createNode({ keyPair: stranger }) })
  t.teardown(() => strangerRpc.destroy())
  await t.exception(() => strangerRpc.request(runtime.getPublicKey(), 'mdk', serialize(ping)), 'unknown key is rejected at connect')

  const rpc = new HyperswarmRPC({ keyPair: allowed, dht: testnet.createNode({ keyPair: allowed }) })
  t.teardown(() => rpc.destroy())
  const pong = deserialize(await rpc.request(runtime.getPublicKey(), 'mdk', serialize(ping)))
  t.is(pong.payload.status, 'OK', 'allowlisted key is served')

  const bad = deserialize(await rpc.request(runtime.getPublicKey(), 'mdk', serialize({ action: ACTIONS.HEALTH_PING })))
  t.is(bad.error, 'ERR_ENVELOPE_ID_MISSING', 'malformed envelopes are refused before dispatch')

  runtime.revokeKey(allowed.publicKey)
  const revoked = deserialize(await rpc.request(runtime.getPublicKey(), 'mdk', serialize(ping)))
  t.is(revoked.error, 'ERR_WORKER_CALLER_NOT_ALLOWED', 'revocation applies to an open connection')
})

test('runtime refuses a request over maxEnvelopeBytes with ERR_ENVELOPE_TOO_LARGE before parsing it', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const caller = DHT.keyPair()
  const runtime = bootRuntime(t, testnet, { allowedKeys: [caller.publicKey], maxEnvelopeBytes: 4096 })
  await runtime.start()

  const rpc = new HyperswarmRPC({ keyPair: caller, dht: testnet.createNode({ keyPair: caller }) })
  t.teardown(() => rpc.destroy())
  const send = async (buf) => deserialize(await rpc.request(runtime.getPublicKey(), 'mdk', buf))
  const ping = (pad) => serialize(build({ type: MESSAGE_TYPES.REQUEST, sender: 'kernel:kernel:test', action: ACTIONS.HEALTH_PING, payload: { pad } }))

  t.is((await send(ping('a'))).payload.status, 'OK', 'a request under the limit is served')
  t.is((await send(ping('a'.repeat(4096)))).error, 'ERR_ENVELOPE_TOO_LARGE', 'an envelope over the limit is refused')
  t.is((await send(Buffer.alloc(5000, '['))).error, 'ERR_ENVELOPE_TOO_LARGE', 'an oversized buffer is refused before JSON.parse')
})

test('runtime validates maxEnvelopeBytes at construction', (t) => {
  const { MAX_ENVELOPE_BYTES } = require('@tetherto/mdk-protocol/envelope')
  const base = { workerId: 'sim-rack-cap', allowedKeys: [DHT.keyPair().publicKey], devices: [{ deviceId: 'SIM-001', config: {} }] }
  t.is(new WorkerRuntime(simPlugin, base)._maxEnvelopeBytes, MAX_ENVELOPE_BYTES, 'defaults to the protocol limit')
  t.is(new WorkerRuntime(simPlugin, { ...base, maxEnvelopeBytes: 8192 })._maxEnvelopeBytes, 8192)
  for (const bad of [0, 512, '8192', 1.5, 2 ** 40]) {
    t.exception(() => new WorkerRuntime(simPlugin, { ...base, maxEnvelopeBytes: bad }), /ERR_ENVELOPE_MAX_BYTES_INVALID/, `refuses ${bad}`)
  }
})
