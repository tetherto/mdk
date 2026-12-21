'use strict'

const test = require('brittle')
const path = require('path')
const fs = require('fs')
const os = require('os')
const Corestore = require('corestore')
const Hyperbee = require('hyperbee')
const { WAL } = require('../../lib/storage/wal')
const { createStores } = require('../../lib/storage/stores')
const { WorkerRegistry } = require('../../lib/modules/worker-registry')
const { COMMAND_STATES } = require('../../lib/modules/command-state-machine/states')

/**
 * Creates a temporary Hyperbee for testing (bypasses hp-svc-facs-store facility)
 */
async function createTestBee (t) {
  const tmpDir = path.join(os.tmpdir(), `mdk-kernel-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(tmpDir, { recursive: true })

  const store = new Corestore(tmpDir)
  const core = store.get({ name: 'test-db' })
  const bee = new Hyperbee(core, { keyEncoding: 'utf-8' })
  await bee.ready()

  t.teardown(async () => {
    await bee.close()
    await store.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  return bee
}

/**
 * A store factory over a temporary Corestore, shaped like hp-svc-facs-store.
 * restart() closes the Corestore and opens its directory again, so the next
 * createStores() reads kernel-db from disk, as a restarted Kernel does.
 */
function createTestStoreFactory (t) {
  const tmpDir = path.join(os.tmpdir(), `mdk-kernel-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(tmpDir, { recursive: true })

  let store = new Corestore(tmpDir)

  t.teardown(async () => {
    await store.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  return {
    getBee: (opts, beeOpts) => new Hyperbee(store.get(opts), beeOpts),
    async restart () {
      await store.close()
      store = new Corestore(tmpDir)
    }
  }
}

function captureWarnings (t) {
  const warnings = []
  const warn = console.warn
  console.warn = (msg) => warnings.push(msg)
  t.teardown(() => { console.warn = warn })
  return warnings
}

async function readAll (sub) {
  const entries = {}
  for await (const node of sub.createReadStream()) {
    entries[node.key] = node.value.toString()
  }
  return entries
}

const CONTRACT_A = JSON.stringify({ metadata: { deviceFamily: 'antminer', brand: 'Bitmain' }, capabilities: { commands: { reboot: {} } } })
const CONTRACT_B = JSON.stringify({ metadata: { deviceFamily: 'whatsminer', brand: 'MicroBT' }, capabilities: {} })

// The layout a Kernel before the rename left behind: contracts under
// 'ork-capabilities', nothing under 'kernel-capabilities'.
async function seedLegacyCapabilities (storeFactory) {
  const stores = await createStores(storeFactory)
  const legacy = stores.db.sub('ork-capabilities')
  await legacy.put('worker-a', Buffer.from(CONTRACT_A))
  await legacy.put('worker-b', Buffer.from(CONTRACT_B))
}

// ─── Hyperbee sub-database tests ──────────────────────────────────────

test('storage - Hyperbee sub-databases: put/get/del', async (t) => {
  const bee = await createTestBee(t)

  const registry = bee.sub('kernel-registry')
  const capabilities = bee.sub('kernel-capabilities')
  const commandWal = bee.sub('kernel-command-wal')

  // Put data in each sub
  await registry.put('worker-1', Buffer.from(JSON.stringify({ workerId: 'worker-1', devices: ['wm001'] })))
  await capabilities.put('worker-1', Buffer.from(JSON.stringify({ commands: ['reboot'] })))
  await commandWal.put('cmd-1', Buffer.from(JSON.stringify({ state: 'QUEUED' })))

  // Get data back
  const regNode = await registry.get('worker-1')
  t.ok(regNode, 'registry has worker-1')
  t.is(JSON.parse(regNode.value.toString()).workerId, 'worker-1')

  const capNode = await capabilities.get('worker-1')
  t.ok(capNode, 'capabilities has worker-1')

  const walNode = await commandWal.get('cmd-1')
  t.ok(walNode, 'wal has cmd-1')
  t.is(JSON.parse(walNode.value.toString()).state, 'QUEUED')

  // Delete
  await commandWal.del('cmd-1')
  const deleted = await commandWal.get('cmd-1')
  t.absent(deleted, 'deleted entry is gone')

  // Sub-databases are isolated
  const crossCheck = await registry.get('cmd-1')
  t.absent(crossCheck, 'registry does not see wal keys')
})

test('storage - Hyperbee createReadStream on sub', async (t) => {
  const bee = await createTestBee(t)
  const sub = bee.sub('test-stream')

  await sub.put('a', Buffer.from('1'))
  await sub.put('b', Buffer.from('2'))
  await sub.put('c', Buffer.from('3'))

  const entries = []
  for await (const node of sub.createReadStream()) {
    entries.push({ key: node.key.toString(), value: node.value.toString() })
  }

  t.is(entries.length, 3, 'stream returns all 3 entries')
  t.is(entries[0].key, 'a')
  t.is(entries[2].key, 'c')
})

// ─── Capability store migration (MDK-DEP-0001) ────────────────────────

test('stores - a fresh install writes nothing and does not warn', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  const warnings = captureWarnings(t)

  const stores = await createStores(storeFactory)

  t.is(stores.db.core.length, 0, 'kernel-db is still empty')
  t.alike(await readAll(stores.capabilities), {})
  t.is(warnings.length, 0)
})

test('stores - ork-capabilities is copied to kernel-capabilities on the first start', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  await seedLegacyCapabilities(storeFactory)
  const warnings = captureWarnings(t)

  const stores = await createStores(storeFactory)

  t.alike(await readAll(stores.capabilities), { 'worker-a': CONTRACT_A, 'worker-b': CONTRACT_B })
  t.alike(warnings, ['[mdk] MDK-DEP-0001: Kernel store key ork-capabilities is deprecated. Copied 2 entries to kernel-capabilities.'])
})

test('stores - the copy leaves ork-capabilities as it was', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  await seedLegacyCapabilities(storeFactory)
  captureWarnings(t)

  const stores = await createStores(storeFactory)

  t.alike(await readAll(stores.db.sub('ork-capabilities')), { 'worker-a': CONTRACT_A, 'worker-b': CONTRACT_B })
})

test('stores - a second start neither copies nor warns again', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  await seedLegacyCapabilities(storeFactory)
  const warnings = captureWarnings(t)

  const first = await createStores(storeFactory)
  const length = first.db.core.length
  await storeFactory.restart()
  const second = await createStores(storeFactory)

  t.alike(await readAll(second.capabilities), { 'worker-a': CONTRACT_A, 'worker-b': CONTRACT_B }, 'the copy survives the restart')
  t.is(second.db.core.length, length, 'nothing appended to kernel-db')
  t.is(warnings.length, 1)
})

test('stores - a populated kernel-capabilities is kept over ork-capabilities', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  await seedLegacyCapabilities(storeFactory)
  const warnings = captureWarnings(t)

  const first = await createStores(storeFactory)
  await first.capabilities.put('worker-a', Buffer.from(CONTRACT_B))
  await first.capabilities.del('worker-b')
  await storeFactory.restart()
  const second = await createStores(storeFactory)

  t.alike(await readAll(second.capabilities), { 'worker-a': CONTRACT_B }, 'the terminated worker-b is not copied back')
  t.is(warnings.length, 1)
})

test('stores - a Worker registered before the rename recovers its deviceFamily and brand', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  await seedLegacyCapabilities(storeFactory)
  captureWarnings(t)

  const stores = await createStores(storeFactory)
  await stores.registry.put('worker-a', Buffer.from(JSON.stringify({ workerId: 'worker-a', deviceIds: ['d1'], rpcKey: 'k', registeredAt: 1 })))
  const registry = new WorkerRegistry({ store: stores.registry, capabilityStore: stores.capabilities })
  await registry.recover()

  const worker = registry._workerIndex.get('worker-a')
  t.is(worker.deviceFamily, 'antminer')
  t.is(worker.brand, 'Bitmain')
})

test('stores - after the copy the registry writes kernel-capabilities only', async (t) => {
  const storeFactory = createTestStoreFactory(t)
  await seedLegacyCapabilities(storeFactory)
  captureWarnings(t)

  const stores = await createStores(storeFactory)
  const registry = new WorkerRegistry({ store: stores.registry, capabilityStore: stores.capabilities })
  await registry.register({ workerId: 'worker-a', deviceIds: ['d1'], rpcKey: 'k', channel: {} })
  await registry.setReady('worker-a', JSON.parse(CONTRACT_B))
  await registry.register({ workerId: 'worker-b', deviceIds: ['d2'], rpcKey: 'k2', channel: {} })
  await registry.terminate('worker-b')

  t.alike(await readAll(stores.capabilities), { 'worker-a': CONTRACT_B })
  t.alike(await readAll(stores.db.sub('ork-capabilities')), { 'worker-a': CONTRACT_A, 'worker-b': CONTRACT_B })
})

// ─── WAL tests with real Hyperbee ─────────────────────────────────────

test('wal - append and get with real Hyperbee', async (t) => {
  const bee = await createTestBee(t)
  const walStore = bee.sub('kernel-command-wal')
  const wal = new WAL(walStore)

  const entry = {
    state: COMMAND_STATES.QUEUED,
    deviceId: 'wm001',
    command: 'reboot',
    params: {},
    retries: 3,
    createdAt: Date.now()
  }

  await wal.append('cmd-001', entry)

  const retrieved = await wal.get('cmd-001')
  t.ok(retrieved, 'entry exists')
  t.is(retrieved.state, 'QUEUED')
  t.is(retrieved.deviceId, 'wm001')
  t.is(retrieved.command, 'reboot')
  t.is(retrieved.retries, 3)
  t.ok(retrieved.updatedAt, 'updatedAt was set by append')
})

test('wal - delete removes entry', async (t) => {
  const bee = await createTestBee(t)
  const wal = new WAL(bee.sub('kernel-command-wal'))

  await wal.append('cmd-002', { state: COMMAND_STATES.SUCCESS, deviceId: 'wm001', command: 'reboot', params: {}, retries: 0, createdAt: Date.now() })
  t.ok(await wal.get('cmd-002'), 'entry exists before delete')

  await wal.delete('cmd-002')
  t.absent(await wal.get('cmd-002'), 'entry removed after delete')
})

test('wal - sweep returns all entries', async (t) => {
  const bee = await createTestBee(t)
  const wal = new WAL(bee.sub('kernel-command-wal'))

  await wal.append('cmd-a', { state: COMMAND_STATES.QUEUED, deviceId: 'wm001', command: 'reboot', params: {}, retries: 3, createdAt: Date.now() })
  await wal.append('cmd-b', { state: COMMAND_STATES.EXECUTING, deviceId: 'wm002', command: 'setPowerMode', params: { mode: 'low' }, retries: 2, createdAt: Date.now() })
  await wal.append('cmd-c', { state: COMMAND_STATES.SUCCESS, deviceId: 'wm003', command: 'setLED', params: {}, retries: 0, createdAt: Date.now() })

  const all = await wal.sweep()
  t.is(all.length, 3, 'sweep returns all 3 entries')

  const ids = all.map(e => e.commandId)
  t.ok(ids.includes('cmd-a'))
  t.ok(ids.includes('cmd-b'))
  t.ok(ids.includes('cmd-c'))
})

test('wal - getPending filters out terminal states', async (t) => {
  const bee = await createTestBee(t)
  const wal = new WAL(bee.sub('kernel-command-wal'))

  await wal.append('cmd-1', { state: COMMAND_STATES.QUEUED, deviceId: 'wm001', command: 'reboot', params: {}, retries: 3, createdAt: Date.now() })
  await wal.append('cmd-2', { state: COMMAND_STATES.EXECUTING, deviceId: 'wm002', command: 'reboot', params: {}, retries: 2, createdAt: Date.now() })
  await wal.append('cmd-3', { state: COMMAND_STATES.SUCCESS, deviceId: 'wm003', command: 'reboot', params: {}, retries: 0, createdAt: Date.now() })
  await wal.append('cmd-4', { state: COMMAND_STATES.FAILED, deviceId: 'wm004', command: 'reboot', params: {}, retries: 0, createdAt: Date.now() })
  await wal.append('cmd-5', { state: COMMAND_STATES.TIMEOUT, deviceId: 'wm005', command: 'reboot', params: {}, createdAt: Date.now() })

  const pending = await wal.getPending()
  t.is(pending.length, 2, 'only non-terminal entries returned')

  const states = pending.map(e => e.entry.state)
  t.ok(states.includes('QUEUED'))
  t.ok(states.includes('EXECUTING'))
  t.absent(states.includes('SUCCESS'))
  t.absent(states.includes('FAILED'))
  t.absent(states.includes('TIMEOUT'))
})

test('wal - crash recovery scenario: EXECUTING survives restart', async (t) => {
  const bee = await createTestBee(t)
  const walStore = bee.sub('kernel-command-wal')

  // Simulate pre-crash state: a command was EXECUTING when Kernel died
  const wal1 = new WAL(walStore)
  await wal1.append('cmd-crashed', {
    state: COMMAND_STATES.EXECUTING,
    deviceId: 'wm001',
    command: 'reboot',
    params: {},
    retries: 2,
    createdAt: Date.now()
  })

  // Simulate Kernel restart: new WAL instance, same store
  const wal2 = new WAL(walStore)
  const entries = await wal2.sweep()

  t.is(entries.length, 1, 'crashed entry survived restart')
  t.is(entries[0].commandId, 'cmd-crashed')
  t.is(entries[0].entry.state, 'EXECUTING', 'state preserved')
  t.is(entries[0].entry.retries, 2, 'retries preserved')

  // Command State Machine would now settle it TIMEOUT (unconfirmed), never re-queue it
  const entry = entries[0].entry
  entry.state = COMMAND_STATES.TIMEOUT
  entry.error = 'ERR_COMMAND_UNCONFIRMED'
  await wal2.append('cmd-crashed', entry)

  const recovered = await wal2.get('cmd-crashed')
  t.is(recovered.state, 'TIMEOUT', 'settled as TIMEOUT')
  t.is(recovered.error, 'ERR_COMMAND_UNCONFIRMED')
})

test('wal - overwrite entry on state transition', async (t) => {
  const bee = await createTestBee(t)
  const wal = new WAL(bee.sub('kernel-command-wal'))

  await wal.append('cmd-x', { state: COMMAND_STATES.QUEUED, deviceId: 'wm001', command: 'reboot', params: {}, retries: 3, createdAt: Date.now() })
  await wal.append('cmd-x', { state: COMMAND_STATES.DISPATCHED, deviceId: 'wm001', command: 'reboot', params: {}, retries: 3, createdAt: Date.now() })
  await wal.append('cmd-x', { state: COMMAND_STATES.EXECUTING, deviceId: 'wm001', command: 'reboot', params: {}, retries: 3, createdAt: Date.now() })

  const entry = await wal.get('cmd-x')
  t.is(entry.state, 'EXECUTING', 'latest state wins')

  // Only 1 entry in sweep (key is unique)
  const all = await wal.sweep()
  t.is(all.length, 1, 'single entry for same commandId')
})
