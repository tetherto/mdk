'use strict'

// The plain-object test lib-js-util-base uses: an object literal or Object.create(null).
const isPlainObject = (val) => val !== null && typeof val === 'object' &&
  (Object.getPrototypeOf(val) === Object.prototype || Object.getPrototypeOf(val) === null)

/**
 * Device metadata
 *
 * A Worker declares the shape of its devices' metadata (mdk.yaml
 * `spec.workers[].config.metadata`) and each device's values
 * (`config.devices[].metadata`), and reports both in identity.response:
 *
 *   metadataSchema: { container: { type: 'string' }, socket: { type: 'number' } }
 *   devices:        [{ deviceId: 'miner-1-1-1', metadata: { container: 'container-1', socket: 1 } }]
 *
 * A schema maps names to fields, and a field is `{ type, required? }` with type
 * string, number or boolean. A name may instead hold a section, a mapping of
 * fields one level down (`pdu: { id: { type: 'string' } }`, valued as
 * `pdu: { id: 'pdu-1' }`): an entry whose `type` is a string is a
 * field, anything else a section. The Kernel attaches no meaning to any name:
 * what a site places its devices by (container, PDU, rack, row...) is the
 * site's to declare, and the Kernel only checks the values against the
 * declaration, keeps them by deviceId and answers queries over them.
 */

const FIELD_TYPES = new Set(['string', 'number', 'boolean'])
const FIELD_KEYS = new Set(['type', 'required'])
// A name is used as a query path segment: no '.', no '$', nothing that reads
// as a prototype key.
const NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype'])

const LIMITS = Object.freeze({
  sections: 32,
  fields: 64,
  stringLength: 1024,
  queryResults: 10000
})

const _invalid = (error) => ({ valid: false, error })
const _isName = (name) => NAME.test(name) && !RESERVED_NAMES.has(name)
const _isField = (entry) => typeof entry.type === 'string'

function _fieldError (at, field) {
  for (const key of Object.keys(field)) {
    if (!FIELD_KEYS.has(key)) return `ERR_METADATA_SCHEMA_INVALID: ${at} has unknown key "${key}"`
  }
  if (!FIELD_TYPES.has(field.type)) return `ERR_METADATA_SCHEMA_INVALID: ${at}.type must be string, number or boolean`
  if (field.required !== undefined && typeof field.required !== 'boolean') {
    return `ERR_METADATA_SCHEMA_INVALID: ${at}.required must be a boolean`
  }
  return null
}

/**
 * A Worker's metadata schema. Absent (undefined or null) is valid: the Worker
 * declares no metadata, and its devices must carry none.
 * @returns {{ valid: true } | { valid: false, error: string }}
 */
function validateMetadataSchema (schema) {
  if (schema === undefined || schema === null) return { valid: true }
  if (!isPlainObject(schema)) return _invalid('ERR_METADATA_SCHEMA_INVALID: must be a mapping of fields or sections')
  const names = Object.keys(schema)
  if (names.length > LIMITS.fields) return _invalid(`ERR_METADATA_SCHEMA_INVALID: more than ${LIMITS.fields} entries`)
  let sections = 0
  for (const name of names) {
    if (!_isName(name)) return _invalid(`ERR_METADATA_SCHEMA_INVALID: name "${name}"`)
    const entry = schema[name]
    if (!isPlainObject(entry)) return _invalid(`ERR_METADATA_SCHEMA_INVALID: ${name} must be a field { type, required? } or a mapping of fields`)
    if (_isField(entry)) {
      const error = _fieldError(name, entry)
      if (error) return _invalid(error)
      continue
    }
    if (++sections > LIMITS.sections) return _invalid(`ERR_METADATA_SCHEMA_INVALID: more than ${LIMITS.sections} sections`)
    const fields = Object.keys(entry)
    if (fields.length > LIMITS.fields) return _invalid(`ERR_METADATA_SCHEMA_INVALID: ${name} has more than ${LIMITS.fields} fields`)
    for (const field of fields) {
      const at = `${name}.${field}`
      if (!_isName(field)) return _invalid(`ERR_METADATA_SCHEMA_INVALID: field name "${at}"`)
      if (!isPlainObject(entry[field])) return _invalid(`ERR_METADATA_SCHEMA_INVALID: ${at} must be { type, required? }`)
      const error = _fieldError(at, entry[field])
      if (error) return _invalid(error)
    }
  }
  return { valid: true }
}

function _hasType (value, type) {
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'boolean') return typeof value === 'boolean'
  return typeof value === 'string'
}

function _valueError (at, { type }, value) {
  if (!_hasType(value, type)) return `ERR_DEVICE_METADATA_INVALID: ${at} must be a ${type}`
  if (type === 'string' && value.length > LIMITS.stringLength) {
    return `ERR_DEVICE_METADATA_INVALID: ${at} is longer than ${LIMITS.stringLength}`
  }
  return null
}

/**
 * One device's metadata against its Worker's schema (already validated).
 * Every field and section must be declared, every value of its declared type,
 * and every required field present. Absent metadata is `{}`.
 * @returns {{ valid: true } | { valid: false, error: string }}
 */
function validateDeviceMetadata (schema, metadata) {
  if (metadata === undefined || metadata === null) metadata = {}
  if (!isPlainObject(metadata)) return _invalid('ERR_DEVICE_METADATA_INVALID: must be a mapping')
  const declared = schema || {}

  for (const name of Object.keys(metadata)) {
    if (!Object.hasOwn(declared, name)) return _invalid(`ERR_DEVICE_METADATA_INVALID: "${name}" is not declared`)
    const entry = declared[name]
    const value = metadata[name]
    if (_isField(entry)) {
      const error = _valueError(name, entry, value)
      if (error) return _invalid(error)
      continue
    }
    if (!isPlainObject(value)) return _invalid(`ERR_DEVICE_METADATA_INVALID: ${name} must be a mapping`)
    for (const field of Object.keys(value)) {
      const at = `${name}.${field}`
      if (!Object.hasOwn(entry, field)) return _invalid(`ERR_DEVICE_METADATA_INVALID: ${at} is not declared`)
      const error = _valueError(at, entry[field], value[field])
      if (error) return _invalid(error)
    }
  }

  for (const [name, entry] of Object.entries(declared)) {
    if (_isField(entry)) {
      if (entry.required && !Object.hasOwn(metadata, name)) return _invalid(`ERR_DEVICE_METADATA_INVALID: ${name} is required`)
      continue
    }
    for (const [field, spec] of Object.entries(entry)) {
      if (spec.required && (!isPlainObject(metadata[name]) || !Object.hasOwn(metadata[name], field))) {
        return _invalid(`ERR_DEVICE_METADATA_INVALID: ${name}.${field} is required`)
      }
    }
  }
  return { valid: true }
}

/**
 * The declared type of the field `names` reaches in a validated schema:
 * `[field]`, or `[section, field]` for a field in a section. Null when the
 * schema declares no such field (a section is not a field).
 * @param {object|null|undefined} schema
 * @param {string[]} names
 * @returns {'string'|'number'|'boolean'|null}
 */
function metadataFieldType (schema, names) {
  if (!schema || names.length < 1 || names.length > 2) return null
  const [name, field] = names
  if (!Object.hasOwn(schema, name)) return null
  const entry = schema[name]
  if (_isField(entry)) return names.length === 1 ? entry.type : null
  if (names.length === 1 || !Object.hasOwn(entry, field)) return null
  return entry[field].type
}

/**
 * Validate a Worker's whole identity: its schema, then every device's
 * metadata against it. The error names the first offending device.
 * @param {object|null|undefined} schema
 * @param {Array<{ deviceId: string, metadata?: object }>} devices
 */
function validateWorkerMetadata (schema, devices) {
  const check = validateMetadataSchema(schema)
  if (!check.valid) return check
  for (const device of devices) {
    const res = validateDeviceMetadata(schema, device.metadata)
    if (!res.valid) return _invalid(`${res.error} (device ${device.deviceId})`)
  }
  return { valid: true }
}

module.exports = {
  LIMITS,
  validateMetadataSchema,
  validateDeviceMetadata,
  validateWorkerMetadata,
  metadataFieldType
}
