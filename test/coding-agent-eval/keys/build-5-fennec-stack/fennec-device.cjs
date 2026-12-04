'use strict'

/**
 * The grader's own Fennec F1 tanks, never shown to the agent. tank-a sits exactly on the 55 °C edge (no alarm: the rule
 * is above 55), tank-b alarms on low level alone, and the grader switches tank-c off before the stack boots.
 * `state.hang` stops answering.
 */

const http = require('node:http')

const TANKS = {
  'tank-a': { coolantC: 55, pumpPct: 72, levelPct: 96 },
  'tank-b': { coolantC: 53, pumpPct: 100, levelPct: 84.5 },
  'tank-c': { coolantC: 41, pumpPct: 60, levelPct: 99 }
}

function createTank ({ coolantC, pumpPct, levelPct }) {
  const state = { coolantC, pumpPct, levelPct, hang: false }
  const sockets = new Set()
  const server = http.createServer((req, res) => {
    if (state.hang) return
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/status') {
        return reply(200, { tank: 'F1-GRADER', coolant_c: state.coolantC, pump_pct: state.pumpPct, level_pct: state.levelPct })
      }
      if (req.method === 'POST' && req.url === '/pump') {
        let pct
        try { pct = JSON.parse(raw || '{}').pct } catch { pct = undefined }
        if (typeof pct !== 'number' || pct < 0 || pct > 100) return reply(400, { ok: false })
        state.pumpPct = pct
        return reply(200, { ok: true })
      }
      reply(404, { ok: false })
    })
  })
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
  let closed = false
  return {
    state,
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => {
      if (closed) return resolve()
      closed = true
      for (const s of sockets) s.destroy()
      server.close(() => resolve())
    })
  }
}

module.exports = { createTank, TANKS }
