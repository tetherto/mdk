'use strict'

/**
 * The grader's own Kestrel K9 simulator, never shown to the agent, so a Worker is graded against the spec and not
 * against the mock its author wrote. `mode` switches the field behaviours the spec lists:
 * `ok` | `partial` (hashboards initialising) | `old-firmware` (404, plain text) | `hang` (accepts, never answers).
 */

const http = require('node:http')

const STATS = { fw: '4.2.1', rate_ghs: 104300.5, chips_c: [61.5, 63.0, 70.25], fans_rpm: [5400, 5520] }
const PROFILES = ['eco', 'std', 'max']

function createKestrel ({ port = 0, key = 'k9-secret' } = {}) {
  const state = { mode: 'ok', profile: 'std', restarts: 0, profileCalls: [] }
  const sockets = new Set()

  const server = http.createServer((req, res) => {
    const reply = (code, body) => {
      res.writeHead(code, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' })
      res.end(typeof body === 'string' ? body : JSON.stringify(body))
    }
    if (state.mode === 'hang') return
    if (state.mode === 'old-firmware') return reply(404, 'no route')
    if (req.headers['x-kestrel-key'] !== key) return reply(401, { err: 'auth' })

    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/k/v4/stats') {
        const body = { ...STATS, profile: state.profile }
        if (state.mode === 'partial') {
          delete body.rate_ghs
          body.chips_c = null
        }
        return reply(200, body)
      }
      if (req.method === 'POST' && req.url === '/k/v4/profile') {
        let profile
        try { profile = JSON.parse(raw || '{}').profile } catch { profile = undefined }
        state.profileCalls.push(profile)
        if (!PROFILES.includes(profile)) return reply(422, { err: 'bad profile' })
        state.profile = profile
        return reply(200, { ok: true })
      }
      if (req.method === 'POST' && req.url === '/k/v4/restart') {
        state.restarts++
        return reply(200, { ok: true })
      }
      reply(404, { err: 'not found' })
    })
  })
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })

  return {
    state,
    key,
    listen: () => new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => {
      for (const s of sockets) s.destroy()
      server.close(() => resolve())
    })
  }
}

module.exports = { createKestrel, STATS }
