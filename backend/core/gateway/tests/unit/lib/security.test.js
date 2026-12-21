'use strict'

const test = require('brittle')
const path = require('path')
const os = require('os')
const fs = require('fs')
const Fastify = require('fastify')
const {
  resolveSecurityOptions,
  trustProxyWarning,
  buildHostAllowlist,
  isHostAllowed,
  createHostCheck,
  createAuthHook,
  DEFAULT_BODY_LIMIT
} = require('../../../workers/lib/security')
const { loadPlugin } = require('../../../workers/lib/plugin-loader')
const { buildFastifyRoutes, errorResponse } = require('../../../workers/lib/plugin-adapter')
const { compilePolicy } = require('@tetherto/mdk-rbac')

const FIXTURES_DIR = path.join(os.tmpdir(), 'mdk-gateway-security-test-' + Date.now())

// ==================== resolveSecurityOptions ====================

test('resolveSecurityOptions - safe defaults', (t) => {
  const o = resolveSecurityOptions({}, {})
  t.is(o.authVerifier, null, 'no verifier')
  t.alike(o.allowedHosts, [], 'no extra hosts')
  t.is(o.trustProxy, false, 'proxy headers are not trusted')
  t.is(o.bodyLimit, DEFAULT_BODY_LIMIT, '1 MiB body limit')
  t.is(o.rateLimit.max, 300, 'rate limit on')
  t.ok(o.helmet, 'security headers on')
})

test('resolveSecurityOptions - ctx wins over common.json, false switches a layer off', (t) => {
  const verifier = async () => ({})
  const o = resolveSecurityOptions(
    { trustProxy: true, bodyLimit: 10, rateLimit: { max: 5 }, helmet: false },
    { authVerifier: verifier, bodyLimit: 20, rateLimit: false, allowedHosts: ['mdk.local'] }
  )
  t.is(o.authVerifier, verifier)
  t.is(o.trustProxy, true, 'from common.json')
  t.is(o.bodyLimit, 20, 'ctx overrides common.json')
  t.is(o.rateLimit, false)
  t.is(o.helmet, false)
  t.alike(o.allowedHosts, ['mdk.local'])
})

test('resolveSecurityOptions - CLI strings and invalid values', (t) => {
  const o = resolveSecurityOptions({}, { allowedHosts: 'a.local, b.local:8080', bodyLimit: '2048', trustProxy: 'false' })
  t.alike(o.allowedHosts, ['a.local', 'b.local:8080'])
  t.is(o.bodyLimit, 2048)
  t.is(o.trustProxy, false)
  t.exception(() => resolveSecurityOptions({}, { authVerifier: 'yes' }), /ERR_GATEWAY_AUTH_VERIFIER_INVALID/)
  t.exception(() => resolveSecurityOptions({ bodyLimit: -1 }, {}), /ERR_GATEWAY_BODY_LIMIT_INVALID/)
  t.exception(() => resolveSecurityOptions({ allowedHosts: { a: 1 } }, {}), /ERR_GATEWAY_ALLOWED_HOSTS_INVALID/)
})

// Fastify 5 turns a numeric trustProxy into "trust nothing", so a hop count
// would quietly put every client in the proxy's rate-limit bucket.
test('resolveSecurityOptions - a trustProxy hop count is refused; addresses, lists and true pass', (t) => {
  for (const hops of [1, 2, 0, '1', ' 2 ']) {
    t.exception(() => resolveSecurityOptions({}, { trustProxy: hops }), /ERR_GATEWAY_TRUST_PROXY_INVALID/, `ctx ${JSON.stringify(hops)}`)
    t.exception(() => resolveSecurityOptions({ trustProxy: hops }, {}), /ERR_GATEWAY_TRUST_PROXY_INVALID/, `common.json ${JSON.stringify(hops)}`)
  }
  const fn = () => true
  for (const ok of [true, 'true', '10.0.0.1', '10.0.0.0/8', '10.0.0.1, 10.0.0.2', ['10.0.0.1', '127.0.0.1'], 'loopback', fn]) {
    t.is(resolveSecurityOptions({}, { trustProxy: ok }).trustProxy, ok === 'true' ? true : ok, JSON.stringify(String(ok)))
  }
})

test('trustProxyWarning - only true, which lets a client choose its own IP, is warned about', (t) => {
  t.ok(/X-Forwarded-For/.test(trustProxyWarning(true)))
  t.ok(/X-Forwarded-For/.test(trustProxyWarning(resolveSecurityOptions({}, { trustProxy: 'true' }).trustProxy)), 'the CLI string too')
  for (const quiet of [false, '10.0.0.1', ['10.0.0.0/8'], () => true]) t.is(trustProxyWarning(quiet), null)
})

// With true, a client that forges the left-most X-Forwarded-For entry picks its
// own IP; with the proxy's address it gets the entry the proxy appended.
test('trustProxy - true takes the client-written entry, the proxy address the proxy-written one', async (t) => {
  const Fastify = require('fastify')
  const ipFor = async (tp) => {
    const app = Fastify({ trustProxy: resolveSecurityOptions({}, { trustProxy: tp }).trustProxy })
    app.get('/', (req) => ({ ip: req.ip }))
    const res = await app.inject({ url: '/', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '6.6.6.6, 1.1.1.1' } })
    await app.close()
    return res.json().ip
  }
  t.is(await ipFor(true), '6.6.6.6', 'forged')
  t.is(await ipFor('127.0.0.1'), '1.1.1.1', 'appended by the proxy')
})

// What each accepted value does in Fastify itself: the client IP behind a proxy
// at 10.0.0.1 that appended the real client to X-Forwarded-For.
test('trustProxy - an accepted value gives the client IP behind the proxy', async (t) => {
  const Fastify = require('fastify')
  for (const tp of [true, '10.0.0.1', ['10.0.0.1']]) {
    const app = Fastify({ trustProxy: resolveSecurityOptions({}, { trustProxy: tp }).trustProxy })
    app.get('/', (req) => ({ ip: req.ip }))
    const res = await app.inject({ url: '/', remoteAddress: '10.0.0.1', headers: { 'x-forwarded-for': '1.1.1.1' } })
    await app.close()
    t.is(res.json().ip, '1.1.1.1', JSON.stringify(tp))
  }
})

test('resolveSecurityOptions - there are no built-in verifiers; a name is refused', (t) => {
  t.exception(() => resolveSecurityOptions({}, { authVerifier: 'loopback' }), /ERR_GATEWAY_AUTH_VERIFIER_INVALID: there are no built-in verifiers \("loopback" was removed\)/)
  t.exception(() => resolveSecurityOptions({ authVerifier: 'loopback' }, {}), /ERR_GATEWAY_AUTH_VERIFIER_INVALID/)
  t.exception(() => resolveSecurityOptions({}, { authVerifier: 42 }), /authVerifier must be a function/)
  const fn = async () => false
  t.is(resolveSecurityOptions({}, { authVerifier: fn }).authVerifier, fn)
})

test('buildHostAllowlist - loopback on the bound port by default', (t) => {
  const list = buildHostAllowlist([], { port: '3000' })
  t.ok(isHostAllowed(list, 'localhost:3000'))
  t.ok(isHostAllowed(list, '127.0.0.1:3000'))
  t.ok(isHostAllowed(list, '[::1]:3000'))
  t.ok(isHostAllowed(list, 'LOCALHOST:3000'), 'case-insensitive')
  t.absent(isHostAllowed(list, 'localhost:3001'), 'other port')
  t.absent(isHostAllowed(list, 'localhost'), 'no port means :80')
  t.absent(isHostAllowed(list, 'attacker.example:3000'), 'a rebound name')
  t.absent(isHostAllowed(list, undefined), 'missing Host')
})

test('buildHostAllowlist - bound address and configured hosts', (t) => {
  const list = buildHostAllowlist(['mdk.example.com', '10.0.0.4:3000'], { port: '3000', host: '192.168.1.5' })
  t.ok(isHostAllowed(list, '192.168.1.5:3000'), 'a specific bind address is allowed')
  t.ok(isHostAllowed(list, 'mdk.example.com'), 'a host without a port matches any port')
  t.ok(isHostAllowed(list, 'mdk.example.com:443'))
  t.ok(isHostAllowed(list, '10.0.0.4:3000'))
  t.absent(isHostAllowed(list, '10.0.0.4:3001'), 'a host with a port matches only that port')

  const wildcard = buildHostAllowlist([], { port: '3000', host: '0.0.0.0' })
  t.absent(isHostAllowed(wildcard, '0.0.0.0:3000'), 'a wildcard bind adds nothing')

  t.is(buildHostAllowlist(['*'], { port: '3000' }), null, '* turns the check off')
  t.ok(isHostAllowed(null, 'anything'))
})

// ==================== createAuthHook ====================

test('createAuthHook - fails closed', async (t) => {
  const route = { id: 'r' }
  await t.exception(() => createAuthHook(null, route)({}), /ERR_AUTH_UNAUTHORIZED/, 'no verifier')
  await t.exception(() => createAuthHook(async () => null, route)({}), /ERR_AUTH_UNAUTHORIZED/, 'falsy identity')
  await t.exception(() => createAuthHook(async () => { throw new Error('db down') }, route)({}), /ERR_AUTH_UNAUTHORIZED/, 'unexpected throw')

  const denied = Object.assign(new Error('ERR_AUTH_PERM_DENIED'), { statusCode: 403 })
  const err = await createAuthHook(async () => { throw denied }, route)({}).catch(e => e)
  t.is(err, denied, 'a verifier may answer 403 with its own ERR_* code')

  const req = {}
  await createAuthHook(async () => true, route)(req)
  t.alike(req._info, {}, 'true is an anonymous identity')
})

// ==================== end to end over Fastify ====================

// Mirrors what http.node.wrk.js hands lib/http-server.js: helmet and rate-limit as
// plugins, the Host check as a root onRequest hook, app routes, the error filter.
// The routes are mounted as app "p" at "/", with a runtime client that answers
// from the plugin's own handlers.
async function buildServer (manifestRoutes, sec, { port = '3000', ctx: ctxOverride, invoke, authority } = {}) {
  const dir = path.join(FIXTURES_DIR, 'srv-' + Math.random().toString(36).slice(2))
  fs.mkdirSync(path.join(dir, 'controllers'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'mdk-plugin.json'), JSON.stringify({ name: '@test/p', version: '1.0.0', routes: manifestRoutes }))
  fs.writeFileSync(path.join(dir, 'controllers/c.js'), '\'use strict\'\nmodule.exports = async function (req) { return { info: req._info, body: req.body } }')

  const o = resolveSecurityOptions({}, sec)
  const app = Fastify({ bodyLimit: o.bodyLimit, trustProxy: o.trustProxy })
  if (o.helmet) app.register(require('@fastify/helmet'), o.helmet)
  if (o.rateLimit) app.register(require('@fastify/rate-limit'), o.rateLimit)
  const allow = buildHostAllowlist(o.allowedHosts, { port })
  if (allow) app.addHook('onRequest', createHostCheck(allow))
  const ctx = ctxOverride || { conf: { cacheTiming: {} }, queuedRequests: new Map(), lru_30s: { get: () => undefined, set: () => {} } }
  const plugin = loadPlugin(dir)
  const handlers = new Map(plugin.routes.map(r => [r.id, r._handler]))
  const keyFile = path.join(dir, 'runtime.key')
  fs.writeFileSync(keyFile, 'ab'.repeat(32))
  const mounted = { name: 'p', mount: '/', keyFile, routes: plugin.routes }
  const client = { invoke: invoke || (async (key, routeId, req, { identity } = {}) => handlers.get(routeId)({ ...req, _info: identity || {} })) }
  app.register(async () => {
    for (const r of buildFastifyRoutes(mounted, client, ctx, { authVerifier: o.authVerifier, authority })) app.route(r)
  })
  app.setErrorHandler((err, request, reply) => {
    const body = errorResponse(err)
    reply.status(body.statusCode).send(body)
  })
  await app.ready()
  return app
}

const HOST = { host: '127.0.0.1:3000' }

test('gateway http - auth: true is 401 without a verifier, other routes stay open', async (t) => {
  const app = await buildServer([
    { id: 'open', method: 'GET', path: '/open', handler: './controllers/c.js' },
    { id: 'closed', method: 'GET', path: '/closed', handler: './controllers/c.js', auth: true }
  ], {})
  t.teardown(() => app.close())

  const open = await app.inject({ url: '/open', headers: HOST })
  t.is(open.statusCode, 200)
  const closed = await app.inject({ url: '/closed', headers: { ...HOST, authorization: 'Bearer x' } })
  t.is(closed.statusCode, 401)
  t.is(closed.json().message, 'ERR_AUTH_UNAUTHORIZED')
})

test('gateway http - verifier identity reaches the controller; auth runs before body validation', async (t) => {
  let calls = 0
  const authVerifier = async (req) => { calls++; return req.headers.authorization === 'Bearer ok' && { user: { userId: 'op' } } }
  const app = await buildServer([{
    id: 'write',
    handler: './controllers/c.js',
    auth: true,
    http: {
      method: 'POST',
      path: '/write',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['a'], properties: { a: { type: 'string' } } } } } }
    }
  }], { authVerifier })
  t.teardown(() => app.close())

  const anon = await app.inject({ method: 'POST', url: '/write', headers: HOST, payload: { nope: 1 } })
  t.is(anon.statusCode, 401, 'unauthenticated bodies are refused before validation')

  const bad = await app.inject({ method: 'POST', url: '/write', headers: { ...HOST, authorization: 'Bearer ok' }, payload: { nope: 1 } })
  t.is(bad.statusCode, 400, 'requestBody is validated')

  const ok = await app.inject({ method: 'POST', url: '/write', headers: { ...HOST, authorization: 'Bearer ok' }, payload: { a: 'x' } })
  t.is(ok.statusCode, 200)
  t.alike(ok.json().info, { user: { userId: 'op' } }, '_info is the verified identity')
  t.is(calls, 3)
})

test('gateway http - with an authority, 403 runs before body validation; the body still names the instance', async (t) => {
  // A real spec.rbac: `op` may create ops-style commands on rack-3-* only; `nobody` has no rule.
  const rbac = compilePolicy({
    roles: [{ name: 'op', rules: [{ resources: ['p/cmd'], verbs: ['create'], resourceNames: ['rack-3-*'] }] }],
    bindings: [{ role: 'op', subjects: [{ kind: 'User', name: 'op' }] }]
  })
  const authority = {
    verify: async (token) => ({ kind: 'user', sub: token }),
    evaluate: (identity, request) => rbac.evaluate(identity, request),
    // A user is forwarded as their token delegated to the app.
    delegate: async (token, to) => ({ accessToken: `${token}@${to}`, expiresIn: 60 })
  }
  const app = await buildServer([{
    id: 'cmd',
    handler: './controllers/c.js',
    resourceName: { body: 'target' },
    http: {
      method: 'POST',
      path: '/cmd',
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { type: 'object', required: ['target', 'mode'], properties: { target: { type: 'string' }, mode: { type: 'string', enum: ['low', 'high'] } } } } }
      }
    }
  }], {}, { authority })
  t.teardown(() => app.close())
  const post = (token, payload) => app.inject({ method: 'POST', url: '/cmd', headers: { ...HOST, authorization: `Bearer ${token}` }, payload })

  const noRuleBadBody = await post('nobody', {})
  t.is(noRuleBadBody.statusCode, 403, 'a caller with no rule gets 403, not the body schema')
  t.absent(JSON.stringify(noRuleBadBody.json()).includes('required property'), 'no schema detail leaks to it')
  t.is((await post('nobody', { target: 'rack-3-01', mode: 'low' })).statusCode, 403)

  t.is((await post('op', { target: 'rack-3-01' })).statusCode, 400, 'an allowed caller still gets body validation')
  t.is((await post('op', { target: 'rack-3-01', mode: 'low' })).statusCode, 200)
  t.is((await post('op', { target: 'rack-4-01', mode: 'low' })).statusCode, 403, 'the instance name is read from the parsed body')
  t.is((await post('op', { mode: 'low' })).statusCode, 403, 'no instance name fails closed against a name-scoped rule')
})

test('gateway http - Host allowlist, security headers, body limit, rate limit', async (t) => {
  const app = await buildServer([{ id: 'p', method: 'POST', path: '/p', handler: './controllers/c.js' }], {
    bodyLimit: 64,
    rateLimit: { max: 2, timeWindow: '1 minute' }
  })
  t.teardown(() => app.close())

  const rebound = await app.inject({ method: 'POST', url: '/p', headers: { host: 'evil.example:3000' }, payload: {} })
  t.is(rebound.statusCode, 403, 'foreign Host is refused')
  t.is(rebound.json().message, 'ERR_GATEWAY_HOST_NOT_ALLOWED')

  const ok = await app.inject({ method: 'POST', url: '/p', headers: HOST, payload: { a: 1 } })
  t.is(ok.statusCode, 200)
  t.is(ok.headers['x-content-type-options'], 'nosniff', 'helmet headers are set')
  t.ok(ok.headers['content-security-policy'], 'a CSP is set')
  t.absent(/upgrade-insecure-requests/.test(ok.headers['content-security-policy']), 'plain-http LAN UIs keep working')

  const big = await app.inject({ method: 'POST', url: '/p', headers: HOST, payload: { a: 'x'.repeat(200) } })
  t.is(big.statusCode, 413, 'bodyLimit is enforced')

  const limited = await app.inject({ method: 'POST', url: '/p', headers: HOST, payload: {} })
  t.is(limited.statusCode, 429, 'rate limit kicks in')
  t.is(limited.json().message, 'ERR_RATE_LIMITED')
})

test('gateway http - failed auth attempts count against the rate limit', async (t) => {
  let calls = 0
  const app = await buildServer([{ id: 'c', method: 'GET', path: '/c', handler: './controllers/c.js', auth: true }], {
    authVerifier: async () => { calls++; return false },
    rateLimit: { max: 2, timeWindow: '1 minute' }
  })
  t.teardown(() => app.close())

  const codes = []
  for (let i = 0; i < 4; i++) codes.push((await app.inject({ url: '/c', headers: HOST })).statusCode)
  t.alike(codes, [401, 401, 429, 429])
  t.is(calls, 2, 'the verifier is not reached once the caller is throttled')
})

test('gateway http - with an authority, missing and bad tokens count against the rate limit', async (t) => {
  let verified = 0
  const authority = {
    verify: async () => { verified++; throw Object.assign(new Error('bad token'), { code: 'ERR_TOKEN_INVALID' }) },
    evaluate: () => ({ allowed: true })
  }
  const app = await buildServer([{ id: 'c', method: 'GET', path: '/c', handler: './controllers/c.js' }], {
    rateLimit: { max: 2, timeWindow: '1 minute' }
  }, { authority })
  t.teardown(() => app.close())

  const codes = []
  for (const authorization of [undefined, 'Bearer bad', undefined, 'Bearer bad']) {
    codes.push((await app.inject({ url: '/c', headers: { ...HOST, ...(authorization ? { authorization } : {}) } })).statusCode)
  }
  t.alike(codes, [401, 401, 429, 429])
  t.is(verified, 1, 'the token is not verified once the caller is throttled')
})

test('WrkServerHttp - the HTTP server gets the hardened options', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const facs = []
  const fake = { conf: {}, ctx: { port: 3000, bodyLimit: 4096 }, setInitFacs (f) { facs.push(...f) } }
  WrkServerHttp.prototype.init.call(fake)
  const httpdOpts = fake.httpServer.opts

  t.absent(facs.some(f => /httpd/.test(f[1])), 'no httpd facility')
  t.is(httpdOpts.port, 3000)
  t.is(httpdOpts.host, undefined, 'Fastify\'s default bind unless configured')
  t.is(httpdOpts.trustProxy, false, 'trustProxy off by default')
  t.is(httpdOpts.bodyLimit, 4096, 'bodyLimit passed through')
  t.is(httpdOpts.staticRootPath, undefined, 'no static serving unless configured')
  t.is(httpdOpts.staticOn404File, 'index.html', 'an SPA fallback once static serving is on')
})

test('WrkServerHttp - bind host from ctx, then common.json', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const fromConf = { conf: { host: '0.0.0.0', staticRootPath: '/srv/ui' }, ctx: { port: 3000 }, setInitFacs () {} }
  WrkServerHttp.prototype.init.call(fromConf)
  t.is(fromConf.httpServer.opts.host, '0.0.0.0')
  t.is(fromConf.httpServer.opts.staticRootPath, '/srv/ui')

  const fromCtx = { conf: { host: '0.0.0.0' }, ctx: { port: 3000, host: '127.0.0.1' }, setInitFacs () {} }
  WrkServerHttp.prototype.init.call(fromCtx)
  t.is(fromCtx.httpServer.opts.host, '127.0.0.1', 'ctx wins')
})

test('WrkServerHttp - a malformed appTimeoutMs fails the boot', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const fake = { conf: { appTimeoutMs: '60s' }, ctx: { port: 3000 }, setInitFacs () {} }
  t.exception(() => WrkServerHttp.prototype.init.call(fake), /ERR_GATEWAY_APP_TIMEOUT_INVALID/)
})

test('WrkServerHttp - maxStreamBufferBytes is read from common.json, and a malformed one fails the boot', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const bad = { conf: { maxStreamBufferBytes: '16MiB' }, ctx: { port: 3000 }, setInitFacs () {} }
  t.exception(() => WrkServerHttp.prototype.init.call(bad), /ERR_GATEWAY_STREAM_BUFFER_INVALID/)

  const good = { conf: { maxStreamBufferBytes: '4194304' }, ctx: { port: 3000 }, setInitFacs () {} }
  WrkServerHttp.prototype.init.call(good)
  t.is(good._maxStreamBufferBytes, 4194304)
})

test('WrkServerHttp - a trustProxy hop count fails the boot', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const fake = { conf: {}, ctx: { port: 3000, trustProxy: '1' }, setInitFacs () {} }
  t.exception(() => WrkServerHttp.prototype.init.call(fake), /ERR_GATEWAY_TRUST_PROXY_INVALID/)
})

// ==================== cache and identity ====================

function memoryCacheCtx () {
  const store = new Map()
  return { store, conf: { cacheTiming: {} }, queuedRequests: new Map(), lru_30s: { get: k => store.get(k), set: (k, v) => store.set(k, v) } }
}

test('gateway http - an auth: true cached route never shares entries across identities', async (t) => {
  const ctx = memoryCacheCtx()
  let calls = 0
  const invoke = async (key, routeId, req, { identity } = {}) => { calls++; return { who: identity.user.userId, n: calls } }
  const authVerifier = async (req) => ({ user: { userId: req.headers['x-user'] }, perms: ['read'] })
  const app = await buildServer([{ id: 'me', method: 'GET', path: '/me', handler: './controllers/c.js', auth: true, cache: ['query.q'] }], { authVerifier }, { ctx, invoke })
  t.teardown(() => app.close())

  const get = (user) => app.inject({ url: '/me?q=1', headers: { ...HOST, 'x-user': user } }).then(r => r.json())
  const a1 = await get('alice')
  const b1 = await get('bob')
  const a2 = await get('alice')
  t.is(a1.who, 'alice')
  t.is(b1.who, 'bob', 'bob does not get alice\'s cached response')
  t.alike(a2, a1, 'the same identity still hits its own cache entry')
  t.is(calls, 2)
  t.is(ctx.store.size, 2)
  for (const k of ctx.store.keys()) t.ok(/"id:[0-9a-f]{64}"\]$/.test(k), 'key ends with an identity hash')

  // In-flight dedup is per identity too.
  calls = 0
  ctx.store.clear()
  const [c, d] = await Promise.all([get('carol'), get('dave')])
  t.is(c.who, 'carol')
  t.is(d.who, 'dave')
  t.is(calls, 2)
})

test('gateway http - an open cached route keeps the shared key', async (t) => {
  const ctx = memoryCacheCtx()
  let calls = 0
  const invoke = async () => ({ n: ++calls })
  const app = await buildServer([{ id: 'pub', method: 'GET', path: '/pub', handler: './controllers/c.js', cache: ['query.q'] }], {}, { ctx, invoke })
  t.teardown(() => app.close())

  await app.inject({ url: '/pub?q=1', headers: HOST })
  await app.inject({ url: '/pub?q=1', headers: HOST })
  t.is(calls, 1)
  t.alike([...ctx.store.keys()], ['["p","pub","1"]'])
})

// ==================== gateway key file ====================

test('writeGatewayKeyFile - private directory, file not group/other-writable, no temp left behind', { skip: process.platform === 'win32' }, (t) => {
  const { writeGatewayKeyFile } = require('../../../workers/http.node.wrk')
  const dir = path.join(FIXTURES_DIR, 'keys-' + Math.random().toString(36).slice(2), 'nested')
  const file = path.join(dir, 'gateway.key')
  const umask = process.umask(0)
  t.teardown(() => process.umask(umask))

  writeGatewayKeyFile(file, 'ab'.repeat(32))
  t.is(fs.statSync(dir).mode & 0o777, 0o700)
  t.is(fs.statSync(file).mode & 0o777, 0o644)
  t.is(fs.readFileSync(file, 'utf8'), 'ab'.repeat(32))

  fs.chmodSync(file, 0o666)
  writeGatewayKeyFile(file, 'cd'.repeat(32))
  t.is(fs.statSync(file).mode & 0o777, 0o644, 'a replaced file gets the new mode')
  t.is(fs.readFileSync(file, 'utf8'), 'cd'.repeat(32))
  t.alike(fs.readdirSync(dir), ['gateway.key'])
})

// ==================== the sign-in routes' own rate limit ====================

const { rateLimitPluginOptions, authRateLimitProxyWarning, DEFAULT_AUTH_RATE_LIMIT, AUTH_RATE_LIMIT_ACCOUNT_FACTOR: DEFAULT_ACCOUNT_FACTOR } = require('../../../workers/lib/security')
const { createAuthRoutes } = require('../../../workers/lib/auth-routes')

test('resolveSecurityOptions - authRateLimit: 10 a minute by default, merged, false, or refused', (t) => {
  t.alike(resolveSecurityOptions({}, {}).authRateLimit, { max: 10, timeWindow: '1 minute' })
  t.alike(DEFAULT_AUTH_RATE_LIMIT, { max: 10, timeWindow: '1 minute' })
  t.alike(resolveSecurityOptions({ authRateLimit: { max: 3 } }, {}).authRateLimit, { max: 3, timeWindow: '1 minute' }, 'from common.json, over the default')
  t.alike(resolveSecurityOptions({ authRateLimit: { max: 3 } }, { authRateLimit: { timeWindow: 30000 } }).authRateLimit, { max: 10, timeWindow: 30000 }, 'ctx wins')
  t.is(resolveSecurityOptions({ authRateLimit: false }, {}).authRateLimit, false)
  t.is(resolveSecurityOptions({}, { authRateLimit: 'false' }).authRateLimit, false)
  t.alike(resolveSecurityOptions({ authRateLimit: { max: 3, maxPerAddress: 50 } }, {}).authRateLimit, { max: 3, timeWindow: '1 minute', maxPerAddress: 50 })
  for (const bad of [5, 'x', [], { max: 0 }, { max: 1.5 }, { max: '10' }, { timeWindow: '' }, { timeWindow: -1 }, { timeWindow: 0 }, { timeWindow: Infinity }, { timeWindow: 'garbage' }, { timeWindow: '-1 minute' }, { timeWindow: '0 ms' }, { timeWindow: ' 1 minute ' }, { timeWindow: '1 fortnight' }, { max: 5, keyGenerator: () => 'k' }, { max: 5, maxPerAddress: 4 }, { maxPerAddress: 1.5 }, { max: 5, maxPerAccount: 4 }, { maxPerAccount: '50' }]) {
    t.exception(() => resolveSecurityOptions({ authRateLimit: bad }, {}), /ERR_GATEWAY_AUTH_RATE_LIMIT_INVALID/, JSON.stringify(bad))
  }
  for (const good of ['1 minute', '30s', '1.5 hours', '2 h', 500]) {
    t.is(resolveSecurityOptions({ authRateLimit: { timeWindow: good } }, {}).authRateLimit.timeWindow, good, `a window @fastify/rate-limit reads: ${good}`)
  }
})

test('rateLimitPluginOptions - the global limit, else the plugin alone for the sign-in routes, else none', (t) => {
  const on = resolveSecurityOptions({}, {})
  t.is(rateLimitPluginOptions(on), on.rateLimit)
  const perRouteOnly = rateLimitPluginOptions(resolveSecurityOptions({ rateLimit: false }, {}))
  t.is(perRouteOnly.global, false)
  t.is(typeof perRouteOnly.errorResponseBuilder, 'function')
  t.is(rateLimitPluginOptions(resolveSecurityOptions({ rateLimit: false, authRateLimit: false }, {})), null)
})

// The sign-in routes as the worker mounts them, behind the rate-limit plugin as the worker registers it.
async function signInServer ({ slowLogin = false, ...sec }) {
  const o = resolveSecurityOptions({}, sec)
  const app = Fastify()
  const plugin = rateLimitPluginOptions(o)
  if (plugin) app.register(require('@fastify/rate-limit'), plugin)
  const tokens = async () => ({ tokenType: 'Bearer', accessToken: 'a', expiresIn: 1, refreshToken: 'r', refreshExpiresIn: 1 })
  const refuse = (code) => { throw Object.assign(new Error(code), { code }) }
  // A password 'bad' is wrong; an assertion signed 'bad' does not verify; 'busy' is an issuer refusal that is no failure.
  const login = async ({ password }) => {
    if (slowLogin) await new Promise(resolve => setTimeout(resolve, 20))
    if (password === 'bad') refuse('ERR_IDENTITY_INVALID_CREDENTIALS')
    if (password === 'busy') refuse('ERR_IDENTITY_LOGIN_BUSY')
    // eslint-disable-next-line prefer-promise-reject-errors
    if (password === 'null') return Promise.reject(null)
    return tokens()
  }
  const token = async ({ assertion }) => {
    if (slowLogin) await new Promise(resolve => setTimeout(resolve, 20))
    if (assertion.endsWith('.bad')) refuse('ERR_IDENTITY_ASSERTION_INVALID')
    return tokens()
  }
  const authority = { login, token, refresh: tokens, logout: async () => ({ revoked: true }) }
  app.register(async () => {
    for (const r of createAuthRoutes(authority, { rateLimit: o.authRateLimit, keyGenerator: o.rateLimit?.keyGenerator, allowList: o.rateLimit?.allowList, ipv6Subnet: o.rateLimit?.ipv6Subnet })) app.route(r)
    app.get('/other', async () => ({ ok: true }))
  })
  app.setErrorHandler((err, request, reply) => {
    const body = errorResponse(err)
    reply.status(body.statusCode).send(body)
  })
  await app.ready()
  return app
}

async function codes (app, url, n, payload, remoteAddress) {
  const out = []
  for (let i = 0; i < n; i++) out.push((await app.inject({ method: url === '/other' ? 'GET' : 'POST', url, payload, ...(remoteAddress ? { remoteAddress } : {}) })).statusCode)
  return out
}

// An unsigned assertion naming `sub`: the limit reads the name before the issuer verifies anything.
const assertionFor = (sub) => `${Buffer.from('{"alg":"EdDSA"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub, iss: sub })).toString('base64url')}.sig`

const LOGIN = { username: 'u', password: 'p' }
const BAD = (username = 'u') => ({ username, password: 'bad' })
const badAssertionFor = (sub) => assertionFor(sub).replace(/\.sig$/, '.bad')

test('gateway http - failed sign-ins are limited per address and account; successful ones are not', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 3 }, rateLimit: { max: 100, timeWindow: '1 minute' } })
  t.teardown(() => app.close())

  t.alike(await codes(app, '/auth/login', 5, BAD()), [401, 401, 401, 429, 429], 'guessing is cut off at authRateLimit.max failures')
  const limited = await app.inject({ method: 'POST', url: '/auth/login', payload: LOGIN })
  t.is(limited.json().message, 'ERR_RATE_LIMITED', 'the right password too, until the window ends')
  t.is(limited.headers['x-ratelimit-limit'], '3')
  t.ok(Number(limited.headers['retry-after']) >= 1)
  t.alike(await codes(app, '/auth/login', 6, { username: 'kiosk', password: 'p' }), Array(6).fill(200), 'successful sign-ins do not count')
  t.alike(await codes(app, '/auth/login', 3, { username: 'kiosk', password: 'busy' }), [503, 503, 503], 'nor does a busy issuer')
  t.alike(await codes(app, '/auth/token', 4, { assertion: badAssertionFor('agent') }), [401, 401, 401, 429], '/auth/token counts its own failures')
  t.alike(await codes(app, '/auth/refresh', 5, { refreshToken: 'r' }), Array(5).fill(200), '/auth/refresh stays on the global limit')
  t.alike(await codes(app, '/other', 2), [200, 200], 'other routes are unaffected')
})

test('gateway http - the per-address ceiling counts every sign-in request, and holds with the global rate limit off', async (t) => {
  const app = await signInServer({ rateLimit: false, authRateLimit: { max: 2, maxPerAddress: 4 } })
  t.teardown(() => app.close())
  t.alike(await codes(app, '/auth/login', 5, LOGIN), [200, 200, 200, 200, 429], 'maxPerAddress bounds the issuer\'s work from one address')
  t.alike(await codes(app, '/auth/refresh', 6, { refreshToken: 'r' }), Array(6).fill(200), 'nothing else is limited')
})

test('gateway http - the default sign-in limit is 10 failures a minute', async (t) => {
  const app = await signInServer({})
  t.teardown(() => app.close())
  t.alike(await codes(app, '/auth/login', 11, BAD()), [...Array(10).fill(401), 429])
})

test('gateway http - authRateLimit: false leaves sign-in under the global limit only', async (t) => {
  const app = await signInServer({ authRateLimit: false, rateLimit: { max: 12, timeWindow: '1 minute' } })
  t.teardown(() => app.close())
  t.alike(await codes(app, '/auth/login', 12, BAD()), Array(12).fill(401))
})

test('gateway http - /auth/login failures count per address and username: one client\'s failures lock out no one else', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2 } })
  t.teardown(() => app.close())
  t.alike(await codes(app, '/auth/login', 3, BAD('mallory')), [401, 401, 429], 'one username is cut off at max failures')
  t.alike(await codes(app, '/auth/login', 1, BAD(' MALLORY ')), [429], 'a spelling variant of it shares the bucket')
  t.alike(await codes(app, '/auth/login', 1, { username: 'alice', password: 'p' }), [200], 'another user on the same address still signs in')
  t.alike(await codes(app, '/auth/login', 2, BAD('mallory'), '10.0.0.2'), [401, 401], 'another address has its own bucket')
})

test('gateway http - /auth/login: one username has a failure ceiling over every address, maxPerAccount', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2, maxPerAccount: 3 } })
  t.teardown(() => app.close())
  const as = (payload, ip, n) => codes(app, '/auth/login', n, payload, ip)
  t.alike(await as(BAD('alice'), '10.0.0.1', 2), [401, 401], 'max failures from one address')
  t.alike(await as(BAD('alice'), '10.0.0.2', 2), [401, 429], 'a second address reaches the account ceiling')
  t.alike(await as(BAD('ALICE '), '10.0.0.3', 1), [429], 'a third address too, under any spelling')
  t.alike(await as({ username: 'bob', password: 'p' }, '10.0.0.3', 1), [200], 'other accounts are not affected')
  t.is(DEFAULT_ACCOUNT_FACTOR, 5, 'five times max by default')

  const fresh = await signInServer({ authRateLimit: { max: 2, maxPerAccount: 3 } })
  t.teardown(() => fresh.close())
  const ok = []
  for (let i = 0; i < 6; i++) ok.push((await fresh.inject({ method: 'POST', url: '/auth/login', payload: { username: 'alice', password: 'p' }, remoteAddress: `10.0.1.${i}` })).statusCode)
  t.alike(ok, Array(6).fill(200), 'successful sign-ins from many addresses never reach it')
})

test('gateway http - /auth/token: no account-wide count, so a forged name keeps no agent out', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2, maxPerAccount: 2 } })
  t.teardown(() => app.close())
  for (const ip of ['10.0.0.1', '10.0.0.2', '10.0.0.3']) {
    t.alike(await codes(app, '/auth/token', 3, { assertion: badAssertionFor('agent-a') }, ip), [401, 401, 429], `junk naming agent-a from ${ip} fills only that address's bucket`)
  }
  t.alike(await codes(app, '/auth/token', 3, { assertion: assertionFor('agent-a') }, '10.0.0.9'), [200, 200, 200], 'the real agent still signs in, as often as it needs')
  t.alike(await codes(app, '/auth/token', 1, { assertion: badAssertionFor('agent-b') }, '10.0.0.1'), [401], 'another name from the same address has its own bucket')
})

test('gateway http - an issuer that rejects with null answers an error and gives the failure slot back', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 1 } })
  t.teardown(() => app.close())
  const odd = await app.inject({ method: 'POST', url: '/auth/login', payload: { username: 'u', password: 'null' } })
  t.is(odd.json().message, 'ERR_AUTH_UNAVAILABLE', 'no TypeError from the refusal itself')
  t.alike(await codes(app, '/auth/login', 2, BAD()), [401, 429], 'the odd refusal took no failure slot')
})

test('gateway http - a username too long or missing gets no bucket of its own', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2, maxPerAddress: 4 } })
  t.teardown(() => app.close())
  // The body schema refuses both before the per-account count; the per-address one still counts them.
  t.alike(await codes(app, '/auth/login', 2, { username: 'x'.repeat(129), password: 'p' }), [400, 400])
  t.alike(await codes(app, '/auth/login', 1, { password: 'p' }), [400])
  t.alike(await codes(app, '/auth/login', 2, { username: 'alice', password: 'p' }), [200, 429], 'the address ceiling counted them')
})

test('gateway http - /auth/token: an assertion with no readable name shares one failure bucket per address', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2 } })
  t.teardown(() => app.close())
  const bad = ['a.bad', 'a.b.bad', `x.${Buffer.from('[]').toString('base64url')}.bad`, `x.${Buffer.from('{"sub":1}').toString('base64url')}.bad`]
  const got = []
  for (const assertion of bad) got.push((await app.inject({ method: 'POST', url: '/auth/token', payload: { assertion } })).statusCode)
  t.alike(got, [401, 401, 429, 429])
})

test('gateway http - a client the global rateLimit allowList exempts is neither checked nor counted', async (t) => {
  for (const allowList of [['10.9.9.9'], (req, key) => key === '10.9.9.9']) {
    const app = await signInServer({ authRateLimit: { max: 2 }, rateLimit: { max: 100, timeWindow: '1 minute', allowList } })
    t.teardown(() => app.close())
    t.alike(await codes(app, '/auth/token', 4, { assertion: badAssertionFor('agent') }, '10.9.9.9'), [401, 401, 401, 401], `${typeof allowList}: failures do not count`)
    t.alike(await codes(app, '/auth/token', 1, { assertion: assertionFor('agent') }, '10.9.9.9'), [200], 'and a valid assertion is served')
    t.alike(await codes(app, '/auth/login', 3, BAD('op'), '10.0.0.1'), [401, 401, 429], 'other clients are still limited')
  }
})

test('gateway http - the per-account key extends the global rateLimit keyGenerator', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 1 }, rateLimit: { max: 100, timeWindow: '1 minute', keyGenerator: (req) => req.headers['x-client'] || req.ip } })
  t.teardown(() => app.close())
  const login = (client) => app.inject({ method: 'POST', url: '/auth/login', payload: BAD(), headers: { 'x-client': client } })
  t.is((await login('a')).statusCode, 401)
  t.is((await login('a')).statusCode, 429)
  t.is((await login('b')).statusCode, 401, 'a client the keyGenerator tells apart has its own bucket')
})

test('FailureCounter - windows end, slots are given back, and the map stays bounded without a scan', (t) => {
  const { FailureCounter } = require('../../../workers/lib/auth-routes')
  const c = new FailureCounter(1000, 3)
  const first = c.add('a', 0)
  t.is(c.add('a', 0), first, 'one entry per window')
  t.is(c.waitFor('a', 2, 500), 1, 'at the limit: wait until the window ends')
  t.is(c.waitFor('a', 3, 500), 0, 'under a higher limit')
  c.remove('a', first, 500)
  t.is(c.count('a', 500), 1, 'a slot given back')
  t.is(c.waitFor('a', 2, 1000), 0, 'the window ended')

  // A reply that lands after its window ended gives nothing back from the next one.
  const late = new FailureCounter(1000, 10)
  const old = late.add('k', 0)
  const next = late.add('k', 1500)
  late.add('k', 1600)
  late.remove('k', old, 1700)
  t.is(late.count('k', 1700), 2, 'the newer window keeps both its counts')
  late.remove('k', next, 1700)
  t.is(late.count('k', 1700), 1, 'its own entry is given back')

  // evict: false keeps every live key when full, and admits new ones once keys expire.
  const kept = new FailureCounter(1000, 2, { evict: false })
  kept.add('target', 0); kept.add('target', 0); kept.add('junk1', 10)
  t.is(kept.add('junk2', 20), null, 'full of live keys: a new name is not admitted')
  t.is(kept.count('target', 20), 2, 'and the live count is not evicted')
  t.ok(kept.add('junk3', 1005), 'once a key expires there is room again')
  t.is(kept.count('junk1', 1005), 1)
  c.add('b', 0); c.add('c', 10); c.add('d', 20); c.add('e', 30)
  t.ok(c._entries.size <= 3, 'never more keys than the bound')
  t.ok(c._entries.has('e'), 'the newest key is kept')
  t.absent(c._entries.has('b'), 'the key closest to expiry went first')
  c.add('f', 1015)
  t.alike([...c._entries.keys()], ['d', 'e', 'f'], 'expired keys are swept from the front, up to the first live one')
})

test('gateway http - requests in flight together cannot all pass the check before a failure is counted', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 3 }, slowLogin: true })
  t.teardown(() => app.close())
  const all = await Promise.all(Array.from({ length: 10 }, () => app.inject({ method: 'POST', url: '/auth/login', payload: BAD() })))
  const got = all.map(r => r.statusCode).sort()
  t.alike(got, [...Array(3).fill(401), ...Array(7).fill(429)], 'only max of them reach the issuer')
})

test('gateway http - the trusted-address exemption is tied to the exact username', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2, maxPerAccount: 3 } })
  t.teardown(() => app.close())
  t.alike(await codes(app, '/auth/login', 1, { username: 'Alice', password: 'p' }, '10.0.0.9'), [200], 'Alice signs in from 10.0.0.9')
  for (const ip of ['10.0.0.1', '10.0.0.2']) await codes(app, '/auth/login', 2, BAD('alice'), ip)
  t.alike(await codes(app, '/auth/login', 1, BAD('alice'), '10.0.0.9'), [429], 'guesses at alice from that address are not exempt')
  t.alike(await codes(app, '/auth/login', 1, { username: 'Alice', password: 'p' }, '10.0.0.9'), [200], 'Alice herself still is')
})

test('gateway http - /auth/token reserves no slot: a fleet sharing one service account may sign in together', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 3 }, slowLogin: true })
  t.teardown(() => app.close())
  const fleet = await Promise.all(Array.from({ length: 12 }, () => app.inject({ method: 'POST', url: '/auth/token', payload: { assertion: assertionFor('agent') } })))
  t.alike(fleet.map(r => r.statusCode), Array(12).fill(200), 'more than max valid sign-ins at once, all served')
  t.alike(await codes(app, '/auth/token', 4, { assertion: badAssertionFor('agent') }), [401, 401, 401, 429], 'failures still count, once the issuer refuses them')
})

test('gateway http - an address that recently signed an account in is exempt from its account-wide count', async (t) => {
  const app = await signInServer({ authRateLimit: { max: 2, maxPerAccount: 3 } })
  t.teardown(() => app.close())
  t.alike(await codes(app, '/auth/login', 1, { username: 'op', password: 'p' }, '10.0.0.9'), [200], 'the operator signs in from their usual address')
  for (const ip of ['10.0.0.1', '10.0.0.2']) await codes(app, '/auth/login', 2, BAD('op'), ip)
  t.alike(await codes(app, '/auth/login', 1, BAD('op'), '10.0.0.3'), [429], 'the account-wide count is reached for everyone else')
  t.alike(await codes(app, '/auth/login', 1, { username: 'op', password: 'p' }, '10.0.0.9'), [200], 'the operator\'s address still gets in')
  t.alike(await codes(app, '/auth/login', 3, BAD('op'), '10.0.0.9'), [401, 401, 429], 'still under max failures per address')
})

test('gateway http - the per-account count keys an IPv6 client by the global rateLimit\'s ipv6Subnet', async (t) => {
  // Two addresses in one /64: by the plugin's default /64 they are one client.
  const shared = await signInServer({ authRateLimit: { max: 2 } })
  t.teardown(() => shared.close())
  await codes(shared, '/auth/login', 2, BAD(), '2001:db8::1')
  t.alike(await codes(shared, '/auth/login', 1, BAD(), '2001:db8::2'), [429], 'one /64 shares the count by default')

  // With ipv6Subnet: 128 the plugin keys each address apart, and so does the per-account count.
  const apart = await signInServer({ authRateLimit: { max: 2 }, rateLimit: { ipv6Subnet: 128 } })
  t.teardown(() => apart.close())
  await codes(apart, '/auth/login', 2, BAD(), '2001:db8::1')
  t.alike(await codes(apart, '/auth/login', 1, BAD(), '2001:db8::2'), [401], 'each /128 has its own count')
})

test('authRateLimitProxyWarning - only with the sign-in limit on and trustProxy off', (t) => {
  const warning = authRateLimitProxyWarning(resolveSecurityOptions({}, {}))
  t.ok(/trustProxy is off/.test(warning) && /100 attempts per window/.test(warning), warning)
  t.ok(/40 attempts/.test(authRateLimitProxyWarning(resolveSecurityOptions({}, { authRateLimit: { max: 4 } }))))
  t.ok(/7 attempts/.test(authRateLimitProxyWarning(resolveSecurityOptions({}, { authRateLimit: { max: 4, maxPerAddress: 7 } }))))
  t.is(authRateLimitProxyWarning(resolveSecurityOptions({}, { trustProxy: '10.0.0.1' })), null)
  t.is(authRateLimitProxyWarning(resolveSecurityOptions({}, { authRateLimit: false })), null)
})
