'use strict'

const debug = require('debug')('mdk:kernel:device-metadata')
const { queryDevices } = require('./index')

/**
 * Device Metadata Store
 *
 * What each Worker reported in identity.response, by workerId:
 *   _workers: workerId → { metadataSchema, metadata: deviceId → metadata }
 * DHTListener sets a Worker's entry on registration and on each identity
 * refresh (values already checked with validateWorkerMetadata), and drops it
 * when the Worker is terminated.
 *
 * Which Worker a device belongs to is the registry's answer, not this
 * store's: a query reads each device's metadata from the Worker the registry
 * routes it to, so a device two Workers report shows its owner's metadata.
 *
 * Recovery: rebuilt from Hyperbee on restart, so a query answers before the
 * Worker reconnects.
 */
class DeviceMetadataStore {
  constructor (opts) {
    this.store = opts.store
    this.registry = opts.registry
    this._workers = new Map()
  }

  async recover () {
    for await (const node of this.store.createReadStream()) {
      const { workerId, metadataSchema, metadata } = JSON.parse(node.value.toString())
      this._workers.set(workerId, { metadataSchema: metadataSchema || null, metadata: _metadataMap(metadata) })
    }
    debug(`recovered metadata for ${this._workers.size} workers`)
  }

  /**
   * Keep a Worker's `{ metadataSchema, metadata }`, metadata as
   * deviceId → values. Unchanged metadata is a no-op: the store is
   * append-only, so rewriting it on every refresh grows the kernel-db
   * without bound.
   */
  async set (workerId, { metadataSchema, metadata }) {
    const entry = { metadataSchema: metadataSchema || null, metadata: _metadataMap(metadata) }
    const held = this._workers.get(workerId)
    const record = _record(workerId, entry)
    if (held && JSON.stringify(_record(workerId, held)) === JSON.stringify(record)) return
    await this.store.put(workerId, Buffer.from(JSON.stringify(record)))
    this._workers.set(workerId, entry)
    debug(`metadata stored for ${workerId}: ${entry.metadata.size} devices`)
  }

  async delete (workerId) {
    if (!this._workers.has(workerId)) return
    await this.store.del(workerId)
    this._workers.delete(workerId)
  }

  /** The schema a Worker declared, or null. */
  schemaOf (workerId) {
    const held = this._workers.get(workerId)
    return held ? held.metadataSchema : null
  }

  /**
   * device.query: `{ query?, fields?, limit? }` over every device the
   * registry routes, as `{ deviceId, workerId, metadata }` (see ./index
   * queryDevices). `canRead(deviceId)`, when given, drops the devices it
   * refuses before the query runs, so a caller can neither read nor probe
   * them. Throws ERR_QUERY_INVALID.
   */
  query (req, canRead) {
    const records = []
    for (const { workerId, deviceIds } of this.registry.listWorkers()) {
      const held = this._workers.get(workerId)
      for (const deviceId of deviceIds) {
        const owner = this.registry.resolveWorkerForDevice(deviceId)
        if (!owner || owner.workerId !== workerId) continue
        if (canRead && !canRead(deviceId)) continue
        records.push({ deviceId, workerId, metadata: (held && held.metadata.get(deviceId)) || {} })
      }
    }
    return queryDevices(records, req)
  }
}

// deviceId → metadata, from the plain object identity.response and the store
// carry. Object.entries reads own keys only, so a '__proto__' id is just an id.
function _metadataMap (metadata) {
  return new Map(metadata && typeof metadata === 'object' ? Object.entries(metadata) : [])
}

// The persisted form: only the devices that carry any metadata.
function _record (workerId, { metadataSchema, metadata }) {
  const values = Object.fromEntries([...metadata].filter(([, v]) => v && Object.keys(v).length))
  return {
    workerId,
    ...(metadataSchema ? { metadataSchema } : {}),
    ...(Object.keys(values).length ? { metadata: values } : {})
  }
}

module.exports = { DeviceMetadataStore }
