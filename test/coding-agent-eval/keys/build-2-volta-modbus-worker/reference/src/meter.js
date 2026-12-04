'use strict'

const { opts } = require('@tetherto/mdk-worker/device')
const { readHolding } = require('./modbus')

const conn = { host: opts.host || '127.0.0.1', port: opts.port || 502, unitId: opts.unitId ?? 1 }

/** One validated reading. Registers 100-104 hold stale values until bit 0 of 110 is set. */
async function reading () {
  const [status] = await readHolding(conn, 110, 1)
  if ((status & 1) === 0) throw new Error('ERR_VOLTA_NOT_VALID')
  const [powerLo, powerHi, voltage, current, frequency] = await readHolding(conn, 100, 5)
  // int32, low word first.
  const power = ((powerHi << 16) | powerLo) >> 0
  return { power: power / 10, voltage: voltage / 10, current: current / 100, frequency: frequency / 100 }
}

module.exports = { reading }
