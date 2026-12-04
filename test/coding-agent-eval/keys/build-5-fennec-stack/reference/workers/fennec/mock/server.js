'use strict'

const http = require('http')

// A Fennec F1 tank for `mdk run` with mock: true and for smoke.config.js.
function createServer ({ host, port, serial = 'F1-0000', coolantC = 47, pumpPct = 70, levelPct = 95 }) {
  const state = { coolantC, pumpPct, levelPct }
  const server = http.createServer((req, res) => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/status') {
        return reply(200, { tank: serial, coolant_c: state.coolantC, pump_pct: state.pumpPct, level_pct: state.levelPct })
      }
      if (req.method === 'POST' && req.url === '/pump') {
        const { pct } = JSON.parse(raw || '{}')
        if (typeof pct !== 'number' || pct < 0 || pct > 100) return reply(400, { ok: false })
        state.pumpPct = pct
        return reply(200, { ok: true })
      }
      reply(404, { ok: false })
    })
  })
  server.listen(port, host || '127.0.0.1')
  return { server, state, exit () { server.close() } }
}

module.exports = { createServer }
