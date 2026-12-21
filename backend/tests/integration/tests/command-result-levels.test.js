'use strict'

const test = require('brittle')
const DHT = require('hyperdht')
const path = require('path')
const fs = require('fs')
const os = require('os')
const createTestnet = require('hyperdht/testnet')
const KernelManager = require('@tetherto/mdk-kernel').KernelManager
const { WorkerRuntime } = require('@tetherto/mdk-worker')
const { createRawMdkClient } = require('@tetherto/mdk-client')
const { grantTestAdmin } = require('@tetherto/mdk-kernel/testing')
const simPlugin = require('./fixtures/sim-plugin')
const { LOOPBACK } = require('./fixtures/dht')

async function startSite (t) {
  const testnet = await createTestnet(4, t.teardown)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-levels-'))
  t.teardown(() => fs.rmSync(root, { recursive: true, force: true }))

  const worker = new WorkerRuntime(simPlugin, {
    workerId: 'sim-rack-1',
    storeDir: path.join(root, 'worker'),
    bootstrap: testnet.bootstrap,
    dhtHost: LOOPBACK,
    allowAll: true,
    devices: [
      { deviceId: 'SIM-001', config: { hashrate: 100, power: 3000 } },
      { deviceId: 'SIM-002', config: { hashrate: 100, power: 3000 } }
    ]
  })
  await worker.start()
  t.teardown(() => worker.stop())

  const kernel = new KernelManager({
    kernel: { hrpc: { allowlist: [], bootstrap: testnet.bootstrap, dhtHost: LOOPBACK }, discovery: { mode: 'local', dir: path.join(root, 'keys') }, commandVerifyIntervalMs: 100 }
  }, { storeDir: path.join(root, 'kernel'), root, loadConf: () => {} })
  await kernel.init()
  await kernel.start()
  t.teardown(() => kernel.stop())
  await kernel.registerWorker(worker.getPublicKey())

  const credential = await grantTestAdmin(kernel)
  const keyPair = DHT.keyPair()
  kernel.allowKey(keyPair.publicKey)
  const client = createRawMdkClient({ hrpc: { key: kernel.getPublicKey(), bootstrap: testnet.bootstrap, dhtHost: LOOPBACK, keyPair }, credential })
  await client.connect()
  t.teardown(() => client.close())
  await client.waitForWorkers({ count: 1, timeoutMs: 20000 })
  return client
}

async function settled (client, commandId) {
  for (;;) {
    const status = await client.getCommandStatus(commandId)
    const verifying = status.verification && status.verification.state === 'PENDING'
    if (['SUCCESS', 'FAILED', 'TIMEOUT'].includes(status.status) && !verifying) return status
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

test('command result levels - accepted, terminal and device-verified are reported separately', async (t) => {
  const client = await startSite(t)

  const accepted = await client.sendCommand('SIM-001', 'setPowerLimit', { limit_watts: 2500 })
  t.is(accepted.status, 'QUEUED', 'level 1: the request is accepted, not reported as success')

  const verified = await settled(client, accepted.commandId)
  t.is(verified.status, 'SUCCESS', 'level 2: Kernel terminal state stays readable')
  t.alike(verified.result, { deviceId: 'SIM-001', watts: 2500, ok: true })
  t.is(verified.verification.state, 'VERIFIED', 'level 3: telemetry confirms the device state')
  t.is(verified.verification.telemetry, 'power_limit')
  t.is(verified.verification.expected, 2500)
  t.is(verified.verification.observed, 2500)

  const undeclared = await settled(client, (await client.sendCommand('SIM-001', 'reboot', {})).commandId)
  t.is(undeclared.status, 'SUCCESS')
  t.is(undeclared.verification.state, 'NOT_DECLARED', 'no contract verify: success is never upgraded to verified')

  const failed = await settled(client, (await client.sendCommand('SIM-001', 'explode', {})).commandId)
  t.is(failed.status, 'FAILED', 'a failed command is still readable after it settles')
  t.is(failed.error, 'ERR_SIM_EXPLODE')
  t.is(failed.verification, null)
})

test('command result levels - a batch is accepted per device and read back in one call', async (t) => {
  const client = await startSite(t)

  const batch = await client.sendCommandBatch(['SIM-001', 'SIM-002', 'GHOST'], 'setPowerLimit', { limit_watts: 2400 })
  t.is(batch.status, 'PARTIAL', 'the unknown device does not stop the others')
  t.is(batch.queued, 2)
  t.is(batch.rejected, 1)
  t.alike(batch.results.map((r) => [r.deviceId, r.status]), [['SIM-001', 'QUEUED'], ['SIM-002', 'QUEUED'], ['GHOST', 'REJECTED']])
  t.is(batch.results[2].error, 'ERR_DEVICE_NOT_FOUND')

  const ids = batch.results.filter((r) => r.commandId).map((r) => r.commandId)
  let read
  for (;;) {
    read = await client.getCommandStatusBatch(ids)
    if (read.settled && !read.verification.PENDING) break
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  t.alike(read.counts, { SUCCESS: 2 })
  t.alike(read.verification, { VERIFIED: 2 })
  t.alike(read.commands.map((c) => c.deviceId), ['SIM-001', 'SIM-002'])

  const { entries } = await client.getCommandLog({ limit: 10 })
  const attempts = entries.filter((e) => e.event === 'attempt' && e.params.limit_watts === 2400)
  t.is(attempts.length, 3, 'each device is its own attempt in the write-command log')
})
