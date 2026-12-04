'use strict'

const mingo = require('mingo')
const { assertSafeQuery, assertSafeProjection } = require('../action-manager/query-guard')
// The schema and value checks are part of the protocol (a Worker runs them
// too); the Kernel adds the device.query side.
const {
  LIMITS,
  validateMetadataSchema,
  validateDeviceMetadata,
  validateWorkerMetadata,
  metadataFieldType
} = require('@tetherto/mdk-protocol/device-metadata')

/**
 * Check a device.query request: `query` (mingo filter), `fields` (mingo
 * projection) and `limit`, with the same operator allowlist as action.query.
 * Throws ERR_QUERY_INVALID.
 */
function assertDeviceQuery (req) {
  const { query, fields, limit } = req || {}
  assertSafeQuery(query)
  assertSafeProjection(fields)
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.queryResults)) {
    throw new Error(`ERR_QUERY_INVALID: limit must be an integer from 1 to ${LIMITS.queryResults}`)
  }
}

/**
 * Run a device.query over device records `{ deviceId, workerId, metadata }`,
 * in deviceId order. `fields` projects each record (deviceId is always kept,
 * so a caller can act on what it gets back).
 */
function queryDevices (records, req = {}) {
  assertDeviceQuery(req)
  const sorted = [...records].sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0))
  const projection = req.fields && Object.keys(req.fields).length ? _keepDeviceId(req.fields) : {}
  const cursor = new mingo.Query(req.query || {}).find(sorted, projection)
  return cursor.limit(req.limit || LIMITS.queryResults).all()
}

// An inclusion projection drops every unnamed field, deviceId included, unless
// it is named; an exclusion projection may not drop it.
function _keepDeviceId (fields) {
  const inclusive = Object.values(fields).some((v) => v === 1 || v === true)
  if (inclusive) return { ...fields, deviceId: 1 }
  const { deviceId, ...rest } = fields
  return rest
}

module.exports = {
  LIMITS,
  validateMetadataSchema,
  validateDeviceMetadata,
  validateWorkerMetadata,
  metadataFieldType,
  assertDeviceQuery,
  queryDevices
}
