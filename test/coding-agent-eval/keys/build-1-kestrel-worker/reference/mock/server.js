'use strict'

const http = require('http')

// A Kestrel K9 on firmware 4.2.1, for `mdk run` with mock: true and for smoke.config.js.
function createServer ({ host, port, key = 'dev-key' }) {
  const state = { profile: 'std' }
  const server = http.createServer((req, res) => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.headers['x-kestrel-key'] !== key) return reply(401, { err: 'auth' })
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/k/v4/stats') {
        return reply(200, { fw: '4.2.1', rate_ghs: 98000, chips_c: [60, 64.5], fans_rpm: [5300, 5410], profile: state.profile })
      }
      if (req.method === 'POST' && req.url === '/k/v4/profile') {
        const { profile } = JSON.parse(raw || '{}')
        if (!['eco', 'std', 'max'].includes(profile)) return reply(422, { err: 'bad profile' })
        state.profile = profile
        return reply(200, { ok: true })
      }
      if (req.method === 'POST' && req.url === '/k/v4/restart') return reply(200, { ok: true })
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('no route')
    })
  })
  server.listen(port, host || '127.0.0.1')
  return { server, state, exit () { server.close() } }
}

module.exports = { createServer }
