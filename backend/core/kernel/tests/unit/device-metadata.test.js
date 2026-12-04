'use strict'

const test = require('brittle')
const { queryDevices } = require('../../lib/modules/device-metadata')

const RECORDS = [
  { deviceId: 'm3', workerId: 'w2', metadata: { info: { container: 'c2', socket: 1 } } },
  { deviceId: 'm1', workerId: 'w1', metadata: { info: { container: 'c1', socket: 2 } } },
  { deviceId: 'm2', workerId: 'w1', metadata: { info: { container: 'c1', socket: 1 } } },
  { deviceId: 'p1', workerId: 'w3', metadata: {} }
]

test('device-metadata - queryDevices filters with mingo, in deviceId order', (t) => {
  t.alike(queryDevices(RECORDS).map((d) => d.deviceId), ['m1', 'm2', 'm3', 'p1'], 'no query returns every device')
  t.alike(queryDevices(RECORDS, { query: { 'metadata.info.container': 'c1' } }).map((d) => d.deviceId), ['m1', 'm2'])
  t.alike(queryDevices(RECORDS, { query: { 'metadata.info.socket': { $gte: 2 } } }).map((d) => d.deviceId), ['m1'])
  t.alike(queryDevices(RECORDS, { query: { 'metadata.info': { $exists: false } } }).map((d) => d.deviceId), ['p1'])
  t.alike(queryDevices(RECORDS, { query: { workerId: { $in: ['w2', 'w3'] } } }).map((d) => d.deviceId), ['m3', 'p1'])
  t.alike(queryDevices(RECORDS, { limit: 2 }).map((d) => d.deviceId), ['m1', 'm2'])
})

test('device-metadata - queryDevices projects, always keeping deviceId', (t) => {
  t.alike(queryDevices(RECORDS, { query: { deviceId: 'm1' }, fields: { 'metadata.info.socket': 1 } }), [
    { deviceId: 'm1', metadata: { info: { socket: 2 } } }
  ])
  t.alike(queryDevices(RECORDS, { query: { deviceId: 'm1' }, fields: { metadata: 0, deviceId: 0 } }), [
    { deviceId: 'm1', workerId: 'w1' }
  ], 'an exclusion projection cannot drop deviceId')
})

test('device-metadata - queryDevices refuses unsafe operators and bad limits', (t) => {
  t.exception(() => queryDevices(RECORDS, { query: { $where: 'true' } }), /ERR_QUERY_INVALID/)
  t.exception(() => queryDevices(RECORDS, { query: { deviceId: { $regex: '.*' } } }), /ERR_QUERY_INVALID/)
  t.exception(() => queryDevices(RECORDS, { fields: { deviceId: { $slice: 1 } } }), /ERR_QUERY_INVALID/)
  t.exception(() => queryDevices(RECORDS, { limit: 0 }), /ERR_QUERY_INVALID/)
  t.exception(() => queryDevices(RECORDS, { limit: 10001 }), /ERR_QUERY_INVALID/)
})
