'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createWorkerInfra } = require('../../../lib/kit/worker-infra')
const WorkerRuntimeV2 = require('../../../lib/worker-runtime-v2')

const FIXTURE_DIR = path.join(__dirname, '..', '..', 'fixtures', 'contract-worker')

async function setupInfra (t, opts = {}) {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-'))
  const infra = await createWorkerInfra({
    storeDir,
    deviceType: 'miner-test',
    specTags: ['miner'],
    baseType: 'miner',
    seedDevices: [{ id: 'dev-1', opts: { address: '127.0.0.1', port: 9001 }, info: { container: 'c1' } }],
    ...opts
  })
  t.teardown(() => infra.stop())
  return infra
}

function bindFakeRuntime (infra) {
  const fakeDevice = {
    getRealtimeData: async () => ({ hashrate_ths: 100 }),
    getSnap: async () => ({ success: true, stats: { status: 'mining' } }),
    validateWriteAction: (action, ...args) => 1
  }
  infra.bindRuntime({
    getDeviceContext: (deviceId) => (deviceId === 'dev-1' ? { device: fakeDevice } : null)
  })
  return fakeDevice
}

test('createWorkerInfra requires storeDir and deviceType', async (t) => {
  await t.exception(createWorkerInfra({ deviceType: 'x' }), /ERR_STORE_DIR_REQUIRED/)
  await t.exception(createWorkerInfra({ storeDir: '/tmp/whatever' }), /ERR_DEVICE_TYPE_REQUIRED/)
})

test('createWorkerInfra seeds devices once and exposes services', async (t) => {
  const infra = await setupInfra(t)
  t.is(infra.seeded, 1)
  t.ok(infra.services.provisioning.getDevice('dev-1'))
  t.alike(infra.services.provisioning.listDeviceIds(), ['dev-1'])
})

test('deviceCall throws before bindRuntime, and routes to the bound runtime after', async (t) => {
  const infra = await setupInfra(t)
  await t.exception(() => infra.deviceCall('dev-1', (d) => d), /ERR_RUNTIME_NOT_BOUND/)

  bindFakeRuntime(infra)
  const rtd = await infra.deviceCall('dev-1', (d) => d.getRealtimeData())
  t.alike(rtd, { hashrate_ths: 100 })

  await t.exception(() => infra.deviceCall('missing', (d) => d), /ERR_DEVICE_UNAVAILABLE: missing/)
})

test('comments service round-trips through the provisioning collaborators', async (t) => {
  const infra = await setupInfra(t)

  await infra.services.comments.saveThingComment({ thingId: 'dev-1', comment: 'hi', user: 'op' })

  const dev = infra.services.provisioning.getDevice('dev-1')
  t.is(dev.comments.length, 1)
  t.is(dev.comments[0].comment, 'hi')
  t.is(dev.comments[0].user, 'op')
  t.ok(dev.comments[0].id)
})

test('actions service lists devices and validates writes through the bound runtime', async (t) => {
  const infra = await setupInfra(t)
  bindFakeRuntime(infra)

  infra.services.actions.allowlistActions([['reboot', 1]])
  const res = await infra.services.actions.getWriteCalls({ query: {}, action: 'reboot', params: [] })

  t.is(res.calls.length, 1)
  t.is(res.calls[0].id, 'dev-1')
})

test('stats.buildStats("stat-rtd") pulls realtime data through the bound runtime', async (t) => {
  const infra = await setupInfra(t)
  bindFakeRuntime(infra)

  await infra.services.stats.buildStats('stat-rtd')
  t.pass('saveRealTimeData completed without throwing')
})

test('snaps.collectSnaps collects a snap through the bound runtime and saves alerts', async (t) => {
  const infra = await setupInfra(t)
  bindFakeRuntime(infra)

  await infra.services.snaps.collectSnaps()

  const last = infra.services.snaps.getLast('dev-1')
  t.ok(last)
  t.alike(last.snap, { success: true, stats: { status: 'mining' } })
})

// buildStats('stat-rtd') returns before fireTime is read, so the default
// addlStats set never needed one. Any other cadence a host configures reaches
// buildStatsForKey, where `fireTime.getTime()` used to throw once per tick with
// the error swallowed by the debug catch — the timer looked alive and produced
// nothing.
test('addlStats cadences other than rtd get a fireTime', async (t) => {
  const calls = []
  const infra = await setupInfra(t, { addlStats: [['5m', 20]] })
  infra.services.stats.buildStats = async (sk, fireTime) => { calls.push({ sk, fireTime }) }

  infra.startTimers()
  await new Promise((resolve) => setTimeout(resolve, 60))

  const extra = calls.filter((c) => c.sk === 'stat-5m')
  t.ok(extra.length > 0, 'the extra cadence fired')
  t.ok(extra.every((c) => c.fireTime instanceof Date), 'every tick carries a fireTime')
})

test('a failed setup closes the store instead of holding the dir', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-fail-'))

  // Seeds are trusted, so the address policy is skipped for them; a malformed
  // code still fails validateRegisterThing. It rejects after the store is open
  // but before the caller has any handle to stop it.
  await t.exception(
    createWorkerInfra({
      storeDir,
      deviceType: 'miner-test',
      seedDevices: [
        { id: 'dev-1', opts: { address: '10.0.0.1' } },
        { id: 'dev-2', code: 'nope', opts: { address: '10.0.0.2' } }
      ]
    }),
    /ERR_THING_CODE_INVALID/
  )

  // If the store were still open it would hold the dir and this second attempt
  // would fail on "File descriptor could not be locked" rather than succeed.
  const infra = await createWorkerInfra({ storeDir, deviceType: 'miner-test' })
  t.teardown(() => infra.stop())
  t.alike(infra.services.provisioning.listDeviceIds(), ['dev-1'], 'the retry opens the same storeDir cleanly')
})

// Seeding used to be guarded by "the store is empty", so a run that saved some
// seeds and then failed left every later boot skipping the rest — the worker
// came up permanently short of its configured fleet.
test('seeding resumes after a partial run', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-seed-'))
  const seeds = [
    { id: 'dev-1', opts: { address: '10.0.0.1' } },
    { id: 'dev-2', opts: { address: '10.0.0.2' } },
    { id: 'dev-3', opts: { address: '10.0.0.3' } }
  ]

  // Fails on the third: a malformed code reaches validateRegisterThing even for
  // trusted seeds, so dev-1 and dev-2 land and dev-3 is never reached.
  await t.exception(
    createWorkerInfra({
      storeDir,
      deviceType: 'miner-test',
      seedDevices: [...seeds.slice(0, 2), { id: 'dev-x', code: 'nope', opts: { address: '10.0.0.9' } }]
    }),
    /ERR_THING_CODE_INVALID/
  )

  const infra = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices: seeds })
  t.teardown(() => infra.stop())

  t.is(infra.seeded, 1, 'only the seed that never landed is registered')
  t.alike(infra.services.provisioning.listDeviceIds().sort(), ['dev-1', 'dev-2', 'dev-3'])
})

test('reordering an anonymous seed\'s properties does not seed it again', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-seed-order-'))
  const first = await createWorkerInfra({
    storeDir,
    deviceType: 'miner-test',
    seedDevices: [{ opts: { address: '10.0.0.1', port: 9001 }, info: { container: 'c1' } }]
  })
  t.is(first.seeded, 1)
  await first.stop()

  // The same seed, written with its keys in another order. A key derived from
  // the literal text would miss the ledger and register a second device.
  const again = await createWorkerInfra({
    storeDir,
    deviceType: 'miner-test',
    seedDevices: [{ info: { container: 'c1' }, opts: { port: 9001, address: '10.0.0.1' } }]
  })
  t.teardown(() => again.stop())

  t.is(again.seeded, 0, 'the seed is recognised despite the reordering')
  t.is(again.services.provisioning.listDeviceIds().length, 1, 'and the device is not duplicated')
})

test('an anonymous seed that never ran is still applied once the bad seed is fixed', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-seed-gap-'))
  const anonA = { opts: { address: '10.0.0.1' } }
  const anonB = { opts: { address: '10.0.0.2' } }

  // anonA lands, the next seed throws, anonB is never reached. Recording only
  // that "an anonymous seed ran" would write anonB off with the batch, and no
  // later boot would apply it — not even after the bad seed is corrected.
  await t.exception(
    createWorkerInfra({
      storeDir,
      deviceType: 'miner-test',
      seedDevices: [anonA, { id: 'dev-x', code: 'nope', opts: { address: '10.0.0.9' } }, anonB]
    }),
    /ERR_THING_CODE_INVALID/
  )

  const infra = await createWorkerInfra({
    storeDir,
    deviceType: 'miner-test',
    seedDevices: [anonA, { id: 'dev-x', opts: { address: '10.0.0.9' } }, anonB]
  })
  t.teardown(() => infra.stop())

  t.is(infra.seeded, 2, 'the fixed seed and anonB are applied; anonA is not applied twice')
  t.is(infra.services.provisioning.listDeviceIds().length, 3)
})

test('an anonymous seed records that it ran, even when a later seed fails', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-seed-anon-'))
  const anon = { opts: { address: '10.0.0.1' } }

  // The anonymous seed lands; the next one throws before the end-of-loop write.
  await t.exception(
    createWorkerInfra({
      storeDir,
      deviceType: 'miner-test',
      seedDevices: [anon, { id: 'dev-x', code: 'nope', opts: { address: '10.0.0.9' } }]
    }),
    /ERR_THING_CODE_INVALID/
  )

  // The operator removes what landed. Without a persisted ledger the next boot
  // reads `anon` off "a device exists", finds none, and seeds again — quietly
  // undoing the deletion, which is the case the ledger exists to prevent.
  const cleanup = await createWorkerInfra({ storeDir, deviceType: 'miner-test' })
  await cleanup.services.provisioning.forgetThings({ all: true })
  await cleanup.stop()

  const infra = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices: [anon] })
  t.teardown(() => infra.stop())

  t.is(infra.seeded, 0, 'an anonymous seed already applied is not applied again')
  t.alike(infra.services.provisioning.listDeviceIds(), [], 'and the operator\'s deletion stands')
})

test('stop() waits for a collection already in flight', async (t) => {
  const infra = await setupInfra(t, { addlStats: [] })

  let released
  const inFlight = new Promise((resolve) => { released = resolve })
  let finished = false

  infra.bindRuntime({
    getDeviceContext: () => ({
      device: {
        getSnap: async () => { await inFlight; finished = true; return { success: true, stats: {} } },
        validateWriteAction: () => 1
      }
    })
  })

  const collecting = infra.services.snaps.collectSnaps()
  const stopping = infra.stop()

  // stop() must still be waiting: the snap has not been released yet.
  const raced = await Promise.race([stopping.then(() => 'stopped'), new Promise((r) => setTimeout(() => r('waiting'), 50))])
  t.is(raced, 'waiting', 'stop() does not close the store under a running snap')
  t.absent(finished, 'the collection really is still in flight')

  released()
  await collecting
  await stopping
  t.ok(finished, 'the collection completed before stop() returned')
})

test('logHistory resolves device info through the provisioning collaborator', async (t) => {
  const infra = await setupInfra(t)

  const picked = infra.services.logHistory._pickDevice('dev-1')
  t.is(picked.id, 'dev-1')
  t.is(picked.type, 'miner-test')
})

// The infra predates WorkerRuntimeV2 and its doc only described a v1 boot, but
// v2 inherits the service injection whole — so a contract-first plugin gets the
// same history, stats and alerts. What does not carry over is `ctx.device`:
// there is no connect() client to hold, so deviceCall() has nothing to call
// until the host binds a stand-in. Asserted here because that is the one step
// a v1 host does not have to think about, and skipping it fails at the first
// snap cadence rather than at boot.
test('WorkerRuntimeV2 takes the infra services, and deviceCall needs a stand-in', async (t) => {
  // v2 instances have no getRealtimeData(), so the rtd stat timer is opted out.
  const infra = await setupInfra(t, { addlStats: [] })

  const runtime = new WorkerRuntimeV2(FIXTURE_DIR, {
    workerId: 'infra-v2',
    devices: infra.services.provisioning.buildRuntimeDevices(),
    services: infra.services
  })
  await runtime._openContexts()

  t.is(runtime.services, infra.services, 'v2 carries the injected services')

  const ctx = runtime.getDeviceContext('dev-1')
  t.ok(ctx, 'the seeded device opened an instance')
  t.absent(ctx.device, 'a v2 context carries no connect() client')
  t.ok(ctx.services, 'handlers still reach the services through ctx')

  // The stand-in the module doc prescribes: getSnap() runs the plugin's own
  // telemetry channel instead of a client method.
  infra.bindRuntime({
    getDeviceContext: (deviceId) => runtime.getDeviceContext(deviceId) && {
      device: {
        getSnap: async () => ({ success: true, stats: await runtime._invoke('telemetry', 'status', { deviceId }, {}) }),
        validateWriteAction: () => 1
      }
    }
  })

  await infra.services.snaps.collectSnaps()

  const last = infra.services.snaps.getLast('dev-1')
  t.ok(last, 'a snap collected through the v2 instance was stored')
  t.is(last.snap.stats.id, 'dev-1', 'and it came from that device\'s own instance')
})

// Resumable seeding must not resurrect a device an operator removed on
// purpose: "never applied" and "not present right now" are different questions,
// and only a persisted ledger can tell them apart.
test('a seeded device deleted by the operator is not re-created', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-del-'))
  const seedDevices = [
    { id: 'dev-1', opts: { address: '10.0.0.1' } },
    { id: 'dev-2', opts: { address: '10.0.0.2' } }
  ]

  const first = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices })
  t.is(first.seeded, 2)
  await first.services.provisioning.forgetThings({ query: { id: 'dev-1' } })
  t.alike(first.services.provisioning.listDeviceIds(), ['dev-2'])
  await first.stop()

  const second = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices })
  t.teardown(() => second.stop())
  t.is(second.seeded, 0, 'nothing is re-seeded')
  t.alike(second.services.provisioning.listDeviceIds(), ['dev-2'], 'the deletion stands')
})

// A store written before the ledger existed has no entry. Back-filling it from
// the registered devices keeps an upgrade from re-seeding over live records.
test('a pre-ledger store is not re-seeded on upgrade', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-legacy-'))
  const seedDevices = [{ id: 'dev-1', opts: { address: '10.0.0.1' } }]

  // No seedDevices, so nothing writes a ledger: the same shape a store left by
  // the previous version has. The device is registered directly, then edited.
  const legacy = await createWorkerInfra({ storeDir, deviceType: 'miner-test' })
  await legacy.services.provisioning.registerThing(seedDevices[0], { trusted: true })
  await legacy.services.provisioning.updateThing({ id: 'dev-1', info: { container: 'edited' } })
  await legacy.stop()

  const upgraded = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices })
  t.teardown(() => upgraded.stop())
  t.is(upgraded.seeded, 0, 'the existing record is left alone')
  t.is(upgraded.services.provisioning.getDevice('dev-1').info.container, 'edited', 'and its edits survive')
})

// A device registered through registerThing never entered the ledger. Adding
// it to seedDevices later must not make the worker fail to boot, and must not
// overwrite what is stored.
test('a device added to seedDevices after being registered by hand is adopted', async (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-infra-adopt-'))
  const seedDevices = [{ id: 'dev-1', opts: { address: '10.0.0.1' } }]

  const first = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices })
  t.is(first.seeded, 1)
  // Registered directly, so it is in the store but not in the ledger.
  await first.services.provisioning.registerThing(
    { id: 'dev-9', opts: { address: '10.0.0.9' }, info: { container: 'by-hand' } },
    { trusted: true }
  )
  await first.stop()

  const grown = [...seedDevices, { id: 'dev-9', opts: { address: '10.0.0.99' } }]
  const second = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices: grown })
  t.teardown(() => second.stop())

  t.is(second.seeded, 0, 'the hand-registered device is adopted, not re-created')
  const dev9 = second.services.provisioning.getDevice('dev-9')
  t.is(dev9.opts.address, '10.0.0.9', 'the stored record wins over the seed')
  t.is(dev9.info.container, 'by-hand', 'and its info is untouched')

  // Adopted means recorded: deleting it must now stick like any other seed.
  await second.services.provisioning.forgetThings({ query: { id: 'dev-9' } })
  await second.stop()
  const third = await createWorkerInfra({ storeDir, deviceType: 'miner-test', seedDevices: grown })
  t.teardown(() => third.stop())
  t.alike(third.services.provisioning.listDeviceIds(), ['dev-1'], 'the deletion stands')
})
