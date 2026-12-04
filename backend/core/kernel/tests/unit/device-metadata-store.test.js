'use strict'

const test = require('brittle')
const { WorkerRegistry } = require('../../lib/modules/worker-registry')
const { DeviceMetadataStore } = require('../../lib/modules/device-metadata/store')

function createMockStore () {
  const data = new Map()
  const store = {
    puts: 0,
    async get (key) { const v = data.get(key); return v ? { value: v } : null },
    async put (key, value) { store.puts++; data.set(key, value) },
    async del (key) { data.delete(key) },
    createReadStream () {
      const entries = [...data.entries()].map(([key, value]) => ({ key, value }))
      return (async function * () { for (const e of entries) yield e })()
    }
  }
  return store
}

const SCHEMA = { container: { type: 'string' }, socket: { type: 'number' } }

async function setup () {
  const registry = new WorkerRegistry({ store: createMockStore(), capabilityStore: createMockStore() })
  await registry.register({ workerId: 'w1', deviceIds: ['m1', 'm2'], rpcKey: 'aa', channel: 'ch' })
  await registry.register({ workerId: 'w2', deviceIds: ['p1'], rpcKey: 'bb', channel: 'ch2' })
  const store = createMockStore()
  const metadata = new DeviceMetadataStore({ store, registry })
  await metadata.set('w1', { metadataSchema: SCHEMA, metadata: { m1: { container: 'c1', socket: 1 }, m2: { container: 'c2', socket: 1 } } })
  store.puts = 0
  return { registry, metadata, store }
}

test('device-metadata-store - metadata is kept by worker and queried by device', async (t) => {
  const { metadata } = await setup()
  t.alike(metadata.schemaOf('w1'), SCHEMA)
  t.is(metadata.schemaOf('w2'), null, 'a worker without a schema')

  t.alike(metadata.query({ query: { 'metadata.container': 'c1' } }), [
    { deviceId: 'm1', workerId: 'w1', metadata: { container: 'c1', socket: 1 } }
  ])
  t.alike(metadata.query({ fields: { workerId: 1 } }), [
    { deviceId: 'm1', workerId: 'w1' }, { deviceId: 'm2', workerId: 'w1' }, { deviceId: 'p1', workerId: 'w2' }
  ], 'a device without metadata is still a device')
  t.alike(metadata.query({}, (id) => id !== 'm1').map((d) => d.deviceId), ['m2', 'p1'], 'canRead drops a device before the query')
  t.exception(() => metadata.query({ query: { $where: 'true' } }), /ERR_QUERY_INVALID/)
})

test('device-metadata-store - a device shows the metadata of the worker the registry routes it to', async (t) => {
  const { registry, metadata } = await setup()
  await registry.register({ workerId: 'w3', deviceIds: ['m1'], rpcKey: 'cc', channel: 'ch3' })
  await metadata.set('w3', { metadataSchema: SCHEMA, metadata: { m1: { container: 'stolen' } } })
  t.is(registry.resolveWorkerForDevice('m1').workerId, 'w1', 'the first claim keeps the device')
  t.alike(metadata.query({ query: { deviceId: 'm1' } }), [{ deviceId: 'm1', workerId: 'w1', metadata: { container: 'c1', socket: 1 } }])
})

test('device-metadata-store - set skips unchanged metadata and persists a change', async (t) => {
  const { metadata, store } = await setup()
  const set = (m2) => metadata.set('w1', { metadataSchema: SCHEMA, metadata: { m1: { container: 'c1', socket: 1 }, m2 } })

  await set({ container: 'c2', socket: 1 })
  t.is(store.puts, 0, 'same metadata')
  await set({ container: 'c3', socket: 4 })
  t.is(store.puts, 1, 'moved device: persisted')
  t.alike(metadata.query({ query: { deviceId: 'm2' } })[0].metadata, { container: 'c3', socket: 4 })
})

test('device-metadata-store - metadata survives a restart, and delete forgets a worker', async (t) => {
  const { registry, metadata, store } = await setup()
  const recovered = new DeviceMetadataStore({ store, registry })
  await recovered.recover()
  t.alike(recovered.schemaOf('w1'), SCHEMA)
  t.alike(recovered.query({}), metadata.query({}))

  await recovered.delete('w1')
  t.is(recovered.schemaOf('w1'), null)
  const again = new DeviceMetadataStore({ store, registry })
  await again.recover()
  t.is(again.schemaOf('w1'), null, 'deleted from the store too')
  await again.delete('ghost')
})

test('device-metadata-store - a "__proto__" device id is just an id', async (t) => {
  const registry = new WorkerRegistry({ store: createMockStore(), capabilityStore: createMockStore() })
  await registry.register({ workerId: 'w1', deviceIds: ['__proto__'], rpcKey: 'aa', channel: 'ch' })
  const store = createMockStore()
  const metadata = new DeviceMetadataStore({ store, registry })
  await metadata.set('w1', { metadataSchema: SCHEMA, metadata: JSON.parse('{"__proto__":{"container":"c1"}}') })
  const recovered = new DeviceMetadataStore({ store, registry })
  await recovered.recover()
  t.alike(recovered.query({})[0].metadata, { container: 'c1' })
  t.is(({}).container, undefined, 'no prototype was touched')
})
