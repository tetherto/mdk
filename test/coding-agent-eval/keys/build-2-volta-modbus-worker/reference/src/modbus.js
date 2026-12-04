'use strict'

const net = require('node:net')

const TIMEOUT_MS = 3000
let nextTx = 1

/** Reads `qty` holding registers (function 0x03) over one short-lived Modbus TCP connection. */
function readHolding ({ host, port, unitId }, start, qty) {
  return new Promise((resolve, reject) => {
    const tx = nextTx++ & 0xffff
    const req = Buffer.alloc(12)
    req.writeUInt16BE(tx, 0)
    req.writeUInt16BE(0, 2)
    req.writeUInt16BE(6, 4)
    req.writeUInt8(unitId, 6)
    req.writeUInt8(0x03, 7)
    req.writeUInt16BE(start, 8)
    req.writeUInt16BE(qty, 10)

    let buf = Buffer.alloc(0)
    const socket = net.connect({ host, port })
    const done = (err, value) => {
      socket.destroy()
      clearTimeout(timer)
      err ? reject(err) : resolve(value)
    }
    const timer = setTimeout(() => done(new Error('ERR_DEVICE_CALL_FAILED: timeout')), TIMEOUT_MS)
    socket.on('connect', () => socket.write(req))
    socket.on('error', (err) => done(new Error(`ERR_DEVICE_CALL_FAILED: ${err.code || err.message}`)))
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      if (buf.length < 9 || buf.length < 6 + buf.readUInt16BE(4)) return
      const fn = buf.readUInt8(7)
      if (fn & 0x80) return done(new Error(`ERR_MODBUS_EXCEPTION: 0x${buf.readUInt8(8).toString(16).padStart(2, '0')}`))
      const regs = []
      for (let i = 0; i < qty; i++) regs.push(buf.readUInt16BE(9 + i * 2))
      done(null, regs)
    })
  })
}

module.exports = { readHolding }
