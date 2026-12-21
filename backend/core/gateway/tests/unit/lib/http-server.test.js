'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { HttpServer, readLegacyHttpdConf, resolveHost } = require('../../../lib/http-server')
const { buildHostAllowlist, createHostCheck } = require('../../../workers/lib/security')
const { errorResponse } = require('../../../workers/lib/plugin-adapter')

function tmpDir (t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function uiDir (t) {
  const dir = tmpDir(t, 'mdk-gateway-http-static-')
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root"></div>')
  fs.mkdirSync(path.join(dir, 'assets'))
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log(1)')
  return dir
}

const HOST = { host: '127.0.0.1:3000' }

test('HttpServer - routes, and the default 404 when static serving is off', async (t) => {
  const srv = new HttpServer({ port: 0 })
  srv.addRoute({ method: 'GET', url: '/ping', handler: async () => ({ ok: true }) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const ok = await app.inject({ url: '/ping' })
  t.is(ok.statusCode, 200)
  t.alike(ok.json(), { ok: true })

  const missing = await app.inject({ url: '/nope' })
  t.is(missing.statusCode, 404)
  t.is(missing.json().error, 'Not Found', 'Fastify\'s own JSON 404')

  const echo = await app.inject({ url: '/echo?value=x' })
  t.is(echo.statusCode, 404, 'no GET /echo default route')
})

test('HttpServer - static files and the SPA 404 fallback', async (t) => {
  const root = uiDir(t)
  const srv = new HttpServer({ port: 0, staticRootPath: root, staticOn404File: 'index.html' })
  srv.addRoute({ method: 'GET', url: '/api/x', handler: async () => ({ x: 1 }) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const index = await app.inject({ url: '/' })
  t.is(index.statusCode, 200)
  t.ok(index.body.includes('id="root"'))

  const asset = await app.inject({ url: '/assets/app.js' })
  t.is(asset.statusCode, 200)
  t.is(asset.body, 'console.log(1)')

  const deep = await app.inject({ url: '/miners/42' })
  t.is(deep.statusCode, 404, 'an unknown path keeps its 404 status')
  t.ok(deep.headers['content-type'].startsWith('text/html'))
  t.ok(deep.body.includes('id="root"'), 'and answers index.html so the SPA can route it')

  const api = await app.inject({ url: '/api/x' })
  t.alike(api.json(), { x: 1 }, 'routes still win over the fallback')

  const traversal = await app.inject({ url: '/../../etc/passwd' })
  t.absent(traversal.body.includes('root:'), 'no path traversal out of the root')
})

test('HttpServer - static serving without a 404 file keeps the JSON 404', async (t) => {
  const srv = new HttpServer({ port: 0, staticRootPath: uiDir(t) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const res = await app.inject({ url: '/missing' })
  t.is(res.statusCode, 404)
  t.is(res.json().error, 'Not Found')
})

test('HttpServer - the Host allowlist covers routes, static files and the 404 page', async (t) => {
  const srv = new HttpServer({ port: 0, staticRootPath: uiDir(t), staticOn404File: 'index.html' })
  srv.addHook('onRequest', createHostCheck(buildHostAllowlist([], { port: '3000' })))
  srv.addRoute({ method: 'GET', url: '/r', handler: async () => ({ ok: true }) })
  srv.setErrorHandler((err, request, reply) => {
    const body = errorResponse(err)
    reply.status(body.statusCode).send(body)
  })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  for (const url of ['/r', '/', '/spa/page']) {
    const bad = await app.inject({ url, headers: { host: 'evil.example:3000' } })
    t.is(bad.statusCode, 403, `${url}: foreign Host refused`)
    t.is(bad.json().message, 'ERR_GATEWAY_HOST_NOT_ALLOWED')
  }
  t.is((await app.inject({ url: '/r', headers: HOST })).statusCode, 200)
  t.is((await app.inject({ url: '/', headers: HOST })).statusCode, 200)
})

test('HttpServer - plugins apply to every route', async (t) => {
  const srv = new HttpServer({ port: 0 })
  srv.addPlugin(require('@fastify/helmet'), {})
  srv.addRoute({ method: 'GET', url: '/r', handler: async () => ({ ok: true }) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const res = await app.inject({ url: '/r' })
  t.is(res.headers['x-content-type-options'], 'nosniff')
})

test('HttpServer - the error handler shapes thrown errors', async (t) => {
  const srv = new HttpServer({ port: 0, bodyLimit: 16 })
  srv.addRoute({ method: 'GET', url: '/known', handler: async () => { throw Object.assign(new Error('ERR_THING_MISSING'), { statusCode: 404 }) } })
  srv.addRoute({ method: 'GET', url: '/boom', handler: async () => { throw new Error('secret internals') } })
  srv.addRoute({ method: 'POST', url: '/body', handler: async (req) => req.body })
  srv.setErrorHandler((err, request, reply) => {
    const body = errorResponse(err)
    reply.status(body.statusCode).send(body)
  })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const known = await app.inject({ url: '/known' })
  t.is(known.statusCode, 404)
  t.is(known.json().message, 'ERR_THING_MISSING')

  const boom = await app.inject({ url: '/boom' })
  t.is(boom.statusCode, 400, 'errorResponse\'s status for an error without one')
  t.absent(boom.body.includes('secret internals'), 'an unexpected error is masked')

  const big = await app.inject({ method: 'POST', url: '/body', payload: { a: 'x'.repeat(64) } })
  t.is(big.statusCode, 413, 'bodyLimit is applied')
})

test('HttpServer - start listens, close is graceful and idempotent', async (t) => {
  const srv = new HttpServer({ port: 0, host: '127.0.0.1' })
  let release
  const gate = new Promise(resolve => { release = resolve })
  srv.addRoute({ method: 'GET', url: '/slow', handler: async () => { await gate; return { done: true } } })
  srv.addRoute({ method: 'GET', url: '/fast', handler: async () => ({ ok: true }) })
  const address = await srv.start()
  t.ok(address.startsWith('http://127.0.0.1:'))
  t.ok(srv.port > 0)

  const base = `http://127.0.0.1:${srv.port}`
  t.alike(await (await fetch(`${base}/fast`)).json(), { ok: true })

  t.exception(() => srv.addRoute({ method: 'GET', url: '/late', handler: async () => ({}) }), /ERR_GATEWAY_HTTP_SERVER_ALREADY_STARTED/)
  await t.exception(srv.start(), /ERR_GATEWAY_HTTP_SERVER_ALREADY_STARTED/)

  const inFlight = fetch(`${base}/slow`).then(r => r.json())
  await new Promise(resolve => setTimeout(resolve, 50))
  const closing = srv.close()
  release()
  t.alike(await inFlight, { done: true }, 'an in-flight request completes')
  await closing
  await srv.close()

  const after = await fetch(`${base}/fast`).then(() => null, err => err)
  t.ok(after, 'no longer listening')
})

test('HttpServer - close before start is a no-op', async (t) => {
  await new HttpServer({ port: 0 }).close()
  t.pass()
})

test('resolveHost - ctx, then common.json, then the legacy httpd.config.json', (t) => {
  const root = tmpDir(t, 'mdk-gateway-http-legacy-')
  t.is(resolveHost({}, { root, env: 'test' }), undefined, 'unset without any config')

  fs.mkdirSync(path.join(root, 'config', 'facs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'config', 'facs', 'httpd.config.json'), JSON.stringify({ h0: { host: '10.0.0.4' } }))
  t.is(resolveHost({}, { root, env: 'test' }), '10.0.0.4', 'legacy h0.host')
  t.is(resolveHost({ host: '0.0.0.0' }, { root, env: 'test' }), '0.0.0.0', 'common.json wins')
  t.is(resolveHost({ host: '0.0.0.0' }, { root, env: 'test', host: '127.0.0.1' }), '127.0.0.1', 'ctx wins')

  fs.writeFileSync(path.join(root, 'config', 'facs', 'test.httpd.config.json'), JSON.stringify({ h0: { host: '10.0.0.5' } }))
  t.is(resolveHost({}, { root, env: 'test' }), '10.0.0.5', 'the env-prefixed file first')
})

test('readLegacyHttpdConf - empty or malformed files', (t) => {
  const root = tmpDir(t, 'mdk-gateway-http-legacy-')
  t.alike(readLegacyHttpdConf(undefined, 'test'), {})
  fs.mkdirSync(path.join(root, 'config', 'facs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'config', 'facs', 'httpd.config.json'), JSON.stringify({ h0: {} }))
  t.alike(readLegacyHttpdConf(root, 'test'), {})
  fs.writeFileSync(path.join(root, 'config', 'facs', 'httpd.config.json'), '{')
  t.exception(() => readLegacyHttpdConf(root, 'test'), /ERR_GATEWAY_HTTPD_CONFIG_INVALID/)
})

test('HttpServer - dotfiles under the static root are never served', async (t) => {
  const root = uiDir(t)
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1')
  fs.mkdirSync(path.join(root, '.git'))
  fs.writeFileSync(path.join(root, '.git', 'config'), '[core]')
  fs.writeFileSync(path.join(root, 'assets', '.npmrc'), '//registry/:_authToken=x')
  const srv = new HttpServer({ port: 0, staticRootPath: root, staticOn404File: 'index.html' })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  for (const url of ['/.env', '/.git/config', '/assets/.npmrc', '/%2Eenv']) {
    const res = await app.inject({ url, headers: HOST })
    t.is(res.statusCode, 404, `${url} is not served`)
    t.absent(/SECRET|core|_authToken/.test(res.body), `${url} leaks nothing`)
  }
  t.is((await app.inject({ url: '/assets/app.js', headers: HOST })).statusCode, 200, 'ordinary files still served')
})

test('HttpServer - the rate limit covers static files and the SPA 404 page', async (t) => {
  const srv = new HttpServer({ port: 0, staticRootPath: uiDir(t), staticOn404File: 'index.html' })
  srv.addPlugin(require('@fastify/rate-limit'), { max: 2, timeWindow: '1 minute' })
  srv.addRoute({ method: 'GET', url: '/api/x', handler: async () => ({ ok: true }) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  for (const url of ['/assets/app.js', '/spa/page', '/api/x']) {
    const codes = []
    for (let i = 0; i < 3; i++) {
      codes.push((await app.inject({ url, headers: HOST, remoteAddress: `10.0.0.${url.length}` })).statusCode)
    }
    t.is(codes[2], 429, `${url}: ${codes.join(',')}`)
  }
})

test('HttpServer - rateLimitNotFound: false leaves the SPA 404 page unlimited (the plugin is there for per-route limits only)', async (t) => {
  const srv = new HttpServer({ port: 0, staticRootPath: uiDir(t), staticOn404File: 'index.html', rateLimitNotFound: false })
  srv.addPlugin(require('@fastify/rate-limit'), { global: false })
  srv.addRoute({ method: 'GET', url: '/limited', config: { rateLimit: { max: 1, timeWindow: '1 minute' } }, handler: async () => ({ ok: true }) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const codes = async (url) => { const out = []; for (let i = 0; i < 3; i++) out.push((await app.inject({ url, headers: HOST })).statusCode); return out }
  t.alike(await codes('/spa/page'), [404, 404, 404])
  t.alike(await codes('/limited'), [200, 429, 429])
})

test('HttpServer - an mdk status probe of / with the token logs nothing; other requests still log', async (t) => {
  const { createStatusProbeCheck, STATUS_PROBE_HEADER } = require('../../../workers/lib/logger')
  const TOKEN = 'a'.repeat(64)
  const lines = []
  const stream = { write: (line) => lines.push(JSON.parse(line).msg) }
  const srv = new HttpServer({ port: 0, logger: { level: 'info', stream }, disableRequestLogging: createStatusProbeCheck(TOKEN) })
  const app = await srv.ready()
  t.teardown(() => srv.close())

  const probe = await app.inject({ url: '/', headers: { [STATUS_PROBE_HEADER]: TOKEN } })
  t.is(probe.statusCode, 404, 'the probe still gets the 404 mdk status reads as "up"')
  t.alike(lines, [], 'no "Route GET:/ not found" or "request completed" line')

  const logs = async (opts, msg) => {
    lines.length = 0
    await app.inject(opts)
    t.ok(lines.includes(`Route GET:${opts.url} not found`), msg)
  }
  await logs({ url: '/' }, 'an untagged GET / still logs')
  await logs({ url: '/', headers: { [STATUS_PROBE_HEADER]: '1' } }, 'a wrong token still logs: a caller behind a loopback proxy cannot hide its request')
  await logs({ url: '/', headers: { [STATUS_PROBE_HEADER]: TOKEN.slice(1) } }, 'a token of another length still logs')
  await logs({ url: '/other', headers: { [STATUS_PROBE_HEADER]: TOKEN } }, 'the token silences only GET /')
  await logs({ url: '/', headers: { [STATUS_PROBE_HEADER]: TOKEN }, remoteAddress: '10.0.0.5' }, 'the token silences only a loopback caller')
})

test('createStatusProbeCheck - no token, no predicate', (t) => {
  const { createStatusProbeCheck } = require('../../../workers/lib/logger')
  t.is(createStatusProbeCheck(null), undefined)
  t.is(createStatusProbeCheck(''), undefined)
})

test('Gateway stop - removes its own status probe token, and leaves a newer Gateway\'s', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const file = path.join(tmpDir(t, 'mdk-probe-token-'), 'status-probe.token')
  const wrk = Object.create(WrkServerHttp.prototype)
  Object.assign(wrk, { ctx: { statusProbeTokenFile: file }, _statusProbeToken: 'a'.repeat(64) })

  fs.writeFileSync(file, 'b'.repeat(64))
  wrk._removeStatusProbeToken()
  t.is(fs.readFileSync(file, 'utf8'), 'b'.repeat(64), 'another Gateway\'s token stays')

  fs.writeFileSync(file, 'a'.repeat(64))
  wrk._removeStatusProbeToken()
  t.absent(fs.existsSync(file), 'its own token is removed')

  wrk._removeStatusProbeToken()
  t.pass('a missing file is not an error')
})
