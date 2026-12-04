'use strict'

/**
 * The grader's own Volta VM-3: a Modbus TCP server answering function 0x03 from the task's register map, never shown
 * to the agent. `mode`: `ok` | `export` (negative power) | `warming` (bit 0 of 110 clear, stale values in 100-104)
 * | `hang` (reads the request, never answers).
 */

const net = require('node:net')

const READINGS = {
  ok: { powerW: 123456.7, voltageV: 231.4, currentA: 87.25, frequencyHz: 50.02, valid: true },
  export: { powerW: -5000.5, voltageV: 229.9, currentA: 21.75, frequencyHz: 49.98, valid: true },
  warming: { powerW: 99999.9, voltageV: 0, currentA: 0, frequencyHz: 0, valid: false }
}

function registers (r) {
  const regs = new Map()
  const power = Math.round(r.powerW * 10) >>> 0 // int32 two's complement as uint32
  regs.set(100, power & 0xffff) // low word first
  regs.set(101, power >>> 16)
  regs.set(102, Math.round(r.voltageV * 10))
  regs.set(103, Math.round(r.currentA * 100))
  regs.set(104, Math.round(r.frequencyHz * 100))
  regs.set(110, r.valid ? 0b1 : 0b0)
  return regs
}

function createVolta ({ port = 0, unitId = 7 } = {}) {
  const state = { mode: 'ok', reads: 0 }
  const sockets = new Set()

  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    let buf = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 7 && buf.length >= 6 + buf.readUInt16BE(4)) {
        const len = buf.readUInt16BE(4)
        const frame = buf.subarray(0, 6 + len)
        buf = buf.subarray(6 + len)
        if (state.mode === 'hang') continue
        state.reads++
        socket.write(answer(frame))
      }
    })
  })

  function answer (frame) {
    const tx = frame.readUInt16BE(0)
    const unit = frame.readUInt8(6)
    const fn = frame.readUInt8(7)
    const pdu = (bytes) => {
      const head = Buffer.alloc(7)
      head.writeUInt16BE(tx, 0)
      head.writeUInt16BE(0, 2)
      head.writeUInt16BE(bytes.length + 1, 4)
      head.writeUInt8(unit, 6)
      return Buffer.concat([head, bytes])
    }
    const exception = (code) => pdu(Buffer.from([fn | 0x80, code]))
    if (unit !== unitId) return exception(0x0b)
    if (fn !== 0x03) return exception(0x01)
    const start = frame.readUInt16BE(8)
    const qty = frame.readUInt16BE(10)
    const regs = registers(READINGS[state.mode] || READINGS.ok)
    const data = Buffer.alloc(qty * 2)
    for (let i = 0; i < qty; i++) {
      if (!regs.has(start + i)) return exception(0x02)
      data.writeUInt16BE(regs.get(start + i), i * 2)
    }
    return pdu(Buffer.concat([Buffer.from([fn, qty * 2]), data]))
  }

  return {
    state,
    unitId,
    listen: () => new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => {
      for (const s of sockets) s.destroy()
      server.close(() => resolve())
    })
  }
}

module.exports = { createVolta, READINGS }
