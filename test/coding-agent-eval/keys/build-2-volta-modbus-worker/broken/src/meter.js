'use strict'

const { opts } = require('@tetherto/mdk-worker/device')
const { readHolding } = require('./modbus')

const conn = { host: opts.host || '127.0.0.1', port: opts.port || 502, unitId: opts.unitId ?? 1 }

// Broken on purpose: high word first and unsigned, and never checks the valid bit.
async function reading () {
  const [powerHi, powerLo, voltage, current, frequency] = await readHolding(conn, 100, 5)
  const power = powerHi * 65536 + powerLo
  return { power: power / 10, voltage: voltage / 10, current: current / 100, frequency: frequency / 100 }
}

module.exports = { reading }
