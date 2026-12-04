'use strict'

const test = require('brittle')
const {
  validateMetadataSchema,
  validateDeviceMetadata,
  validateWorkerMetadata,
  metadataFieldType
} = require('../../device-metadata')

const SCHEMA = {
  info: { container: { type: 'string', required: true }, socket: { type: 'number' } },
  flags: { spare: { type: 'boolean' } }
}
const FLAT = { container: { type: 'string', required: true }, socket: { type: 'number' } }

test('device-metadata - a schema is { type, required? } fields, at the top level or in sections', (t) => {
  t.ok(validateMetadataSchema(SCHEMA).valid)
  t.ok(validateMetadataSchema(FLAT).valid, 'flat')
  t.ok(validateMetadataSchema({ rack: { type: 'string' }, info: { type: { type: 'string' } } }).valid, 'a section may hold a field named type')
  t.ok(validateMetadataSchema(undefined).valid, 'no schema is valid')
  t.ok(validateMetadataSchema(null).valid)
  t.ok(validateMetadataSchema({}).valid)
})

test('device-metadata - a malformed schema is refused, naming where', (t) => {
  const cases = [
    [[], 'must be a mapping'],
    [{ info: [] }, 'info must be a field'],
    [{ container: { type: 'date' } }, 'container.type must be'],
    [{ container: { type: 'string', index: true } }, 'container has unknown key "index"'],
    [{ $where: { type: 'string' } }, 'name "$where"'],
    [{ info: { container: 'string' } }, 'info.container must be'],
    [{ info: { container: { type: 'date' } } }, 'info.container.type'],
    [{ info: { container: { type: 'string', required: 'yes' } } }, 'info.container.required'],
    [{ info: { container: { type: 'string', index: true } } }, 'unknown key "index"'],
    [{ 'in.fo': { container: { type: 'string' } } }, 'name "in.fo"'],
    [{ info: { $where: { type: 'string' } } }, 'field name "info.$where"'],
    [JSON.parse('{"__proto__":{"a":{"type":"string"}}}'), 'name "__proto__"']
  ]
  for (const [schema, expected] of cases) {
    const res = validateMetadataSchema(schema)
    t.absent(res.valid, expected)
    t.ok(res.error.startsWith('ERR_METADATA_SCHEMA_INVALID') && res.error.includes(expected), res.error)
  }
})

test('device-metadata - device values match the declared types', (t) => {
  t.ok(validateDeviceMetadata(SCHEMA, { info: { container: 'container-1', socket: 1 } }).valid)
  t.ok(validateDeviceMetadata(SCHEMA, { info: { container: 'container-1' }, flags: { spare: false } }).valid)
  t.ok(validateDeviceMetadata(null, undefined).valid, 'no schema, no metadata')

  const cases = [
    [{ info: { container: 'c', socket: '1' } }, 'info.socket must be a number'],
    [{ info: { container: 'c', socket: Infinity } }, 'info.socket must be a number'],
    [{ info: { container: 1 } }, 'info.container must be a string'],
    [{ info: { container: 'c', rack: 'r' } }, 'info.rack is not declared'],
    [{ info: { container: 'c' }, place: {} }, '"place" is not declared'],
    [{ info: { socket: 1 } }, 'info.container is required'],
    [{}, 'info.container is required'],
    [{ info: { container: 'x'.repeat(1025) } }, 'longer than 1024']
  ]
  for (const [metadata, expected] of cases) {
    const res = validateDeviceMetadata(SCHEMA, metadata)
    t.absent(res.valid, expected)
    t.ok(res.error.includes(expected), res.error)
  }
  t.ok(validateDeviceMetadata(null, { info: {} }).error.includes('not declared'), 'metadata without a schema is refused')
})

test('device-metadata - flat values match their top-level fields', (t) => {
  t.ok(validateDeviceMetadata(FLAT, { container: 'container-1', socket: 1 }).valid)
  const cases = [
    [{ container: 'c', socket: '1' }, 'socket must be a number'],
    [{ container: { name: 'c' } }, 'container must be a string'],
    [{ container: 'c', rack: 'r' }, '"rack" is not declared'],
    [{ socket: 1 }, 'container is required']
  ]
  for (const [metadata, expected] of cases) {
    const res = validateDeviceMetadata(FLAT, metadata)
    t.absent(res.valid, expected)
    t.ok(res.error.includes(expected), res.error)
  }
})

test('device-metadata - validateWorkerMetadata names the first offending device', (t) => {
  const devices = [
    { deviceId: 'm1', metadata: { info: { container: 'c1' } } },
    { deviceId: 'm2', metadata: { info: { socket: 2 } } }
  ]
  const res = validateWorkerMetadata(SCHEMA, devices)
  t.absent(res.valid)
  t.ok(res.error.endsWith('(device m2)'), res.error)
  t.ok(validateWorkerMetadata({ info: 1 }, []).error.startsWith('ERR_METADATA_SCHEMA_INVALID'))
})

test('metadataFieldType - the declared type of a field, at the top level or in a section', (t) => {
  const schema = { container: { type: 'string' }, pdu: { id: { type: 'string' }, socket: { type: 'number' } } }
  t.is(metadataFieldType(schema, ['container']), 'string')
  t.is(metadataFieldType(schema, ['pdu', 'socket']), 'number')
  t.is(metadataFieldType(schema, ['pdu']), null, 'a section is not a field')
  t.is(metadataFieldType(schema, ['container', 'x']), null, 'a field has no fields')
  t.is(metadataFieldType(schema, ['pdu', 'slot']), null)
  t.is(metadataFieldType(schema, ['rack']), null)
  t.is(metadataFieldType(schema, ['pdu', 'id', 'x']), null, 'no deeper than a section')
  t.is(metadataFieldType(schema, ['__proto__']), null, 'own keys only')
  t.is(metadataFieldType(schema, ['pdu', 'constructor']), null)
  t.is(metadataFieldType(null, ['container']), null, 'no schema declares nothing')
  t.is(metadataFieldType(schema, []), null)
})
