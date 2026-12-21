'use strict'

const test = require('brittle')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const createTestnet = require('hyperdht/testnet')
const DHT = require('hyperdht')
const { createKernel } = require('@tetherto/mdk-kernel')
const { grantTestAdmin } = require('@tetherto/mdk-kernel/testing')
const { createMdkClient } = require('@tetherto/mdk-client')
const { WorkerRuntime } = require('@tetherto/mdk-worker')
const simPlugin = require('./fixtures/sim-plugin')
const { LOOPBACK } = require('./fixtures/dht')

const WORKER_ID = 'meta-rack-1'
// mdk.yaml `config.metadata` and `config.devices[].metadata`, as the CLI hands them over.
const SCHEMA = { container: { type: 'string', required: true }, socket: { type: 'number' } }
const DEVICES = [
  { deviceId: 'miner-1-1-1', config: { hashrate: 100, power: 3000 }, metadata: { container: 'container-1', socket: 1 } },
  { deviceId: 'miner-1-1-2', config: { hashrate: 110, power: 3100 }, metadata: { container: 'container-1', socket: 2 } },
  { deviceId: 'miner-2-1-1', config: { hashrate: 120, power: 3200 }, metadata: { container: 'container-2', socket: 1 } }
]

async function until (check, label, attempts = 300) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`ERR_TEST_TIMEOUT: ${label}`)
}

async function setup (t) {
  const testnet = await createTestnet(3, t.teardown)
  const { bootstrap } = testnet
  const topic = crypto.randomBytes(32).toString('hex')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-meta-'))
  t.teardown(() => fs.rmSync(tmpDir, { recursive: true, force: true }), { order: 1 })

  const runtime = new WorkerRuntime(simPlugin, {
    workerId: WORKER_ID,
    kernelTopic: topic,
    bootstrap,
    dhtHost: LOOPBACK,
    allowAll: true,
    devices: DEVICES,
    metadataSchema: SCHEMA
  })
  await runtime.start()
  t.teardown(() => runtime.stop())

  const kernel = createKernel({
    db: path.join(tmpDir, 'store'),
    root: tmpDir,
    listeners: { hrpc: { bootstrap, dhtHost: LOOPBACK } },
    discovery: { topic, workerKeys: [runtime.getPublicKey().toString('hex')] },
    cadences: { telemetryPullMs: 60000, healthPingMs: 60000, statePullMs: 60000 }
  })
  await kernel.init()
  await kernel.start()
  t.teardown(() => kernel.stop())
  await until(() => kernel.registry.listWorkers().some((w) => w.state === 'READY'), 'worker READY')

  const keyPair = DHT.keyPair()
  kernel.allowKey(keyPair.publicKey)
  const client = createMdkClient({
    kernelKey: kernel.getPublicKey().toString('hex'),
    kernelKeyPair: () => keyPair,
    kernelBootstrap: bootstrap,
    kernelDhtHost: LOOPBACK,
    kernelCredential: await grantTestAdmin(kernel)
  })
  t.teardown(() => client.close(), { order: -1 })
  return { kernel, client }
}

test('the Kernel keeps the metadata a Worker declares and answers queries over it', { timeout: 120000 }, async (t) => {
  const { kernel, client } = await setup(t)

  t.alike(kernel.deviceMetadata.schemaOf(kernel.registry.listWorkers()[0].workerId), SCHEMA, 'the schema is stored with the worker')

  const inContainer = await client.queryDevices({ query: { 'metadata.container': 'container-1' } })
  t.alike(inContainer.devices, [
    { deviceId: 'miner-1-1-1', workerId: WORKER_ID, metadata: { container: 'container-1', socket: 1 } },
    { deviceId: 'miner-1-1-2', workerId: WORKER_ID, metadata: { container: 'container-1', socket: 2 } }
  ])

  const sockets = await client.queryDevices({ query: { 'metadata.socket': 1 }, fields: { 'metadata.container': 1 } })
  t.alike(sockets.devices, [
    { deviceId: 'miner-1-1-1', metadata: { container: 'container-1' } },
    { deviceId: 'miner-2-1-1', metadata: { container: 'container-2' } }
  ], 'projected, deviceId kept')

  // What a query returns is what a caller acts on: the ids route like any other.
  const live = await client.pullTelemetry(inContainer.devices[1].deviceId, 'metrics')
  t.is(live.metrics.hashrate_rt, 110)

  const refused = await client.queryDevices({ query: { $where: 'true' } })
  t.ok(refused.error.startsWith('ERR_QUERY_INVALID'), 'an unsafe operator is an error reply')
})
