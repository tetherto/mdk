'use strict'

const net = require('net')

// A Volta VM-3 answering function 0x03 from its register map, for `mdk run` with mock: true and smoke.config.js.
function createServer ({ host, port, unitId = 1 }) {
  const regs = new Map([[100, 2200], [101, 0], [102, 2300], [103, 950], [104, 5000], [110, 1]])
  const server = net.createServer((socket) => {
    socket.on('error', () => {})
    socket.on('data', (frame) => {
      const head = Buffer.from(frame.subarray(0, 7))
      const fn = frame.readUInt8(7)
      const start = frame.readUInt16BE(8)
      const qty = frame.readUInt16BE(10)
      let body
      if (frame.readUInt8(6) !== unitId || fn !== 0x03) body = Buffer.from([fn | 0x80, 0x02])
      else {
        body = Buffer.alloc(2 + qty * 2)
        body.writeUInt8(fn, 0)
        body.writeUInt8(qty * 2, 1)
        for (let i = 0; i < qty; i++) {
          if (!regs.has(start + i)) { body = Buffer.from([fn | 0x80, 0x02]); break }
          body.writeUInt16BE(regs.get(start + i), 2 + i * 2)
        }
      }
      head.writeUInt16BE(body.length + 1, 4)
      socket.write(Buffer.concat([head, body]))
    })
  })
  server.listen(port, host || '127.0.0.1')
  return { server, exit () { server.close() } }
}

module.exports = { createServer }
