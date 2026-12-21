'use strict'

const test = require('brittle')
const { createRouteAuthz } = require('../../../workers/lib/authz')
const { createAuthRoutes } = require('../../../workers/lib/auth-routes')

function fakeReq (headers = {}, extra = {}) {
  const logs = []
  return { headers, log: { info: (obj) => logs.push(obj.authz) }, logs, params: {}, query: {}, body: {}, protocol: 'http', ...extra }
}
function fakeRep () {
  const headers = {}
  return { headers, header (k, v) { headers[k] = v; return this } }
}
const fakeAuthority = (over = {}) => ({
  verify: async (t) => { if (t !== 'good') throw Object.assign(new Error('ERR_IDENTITY_TOKEN_SIGNATURE'), { code: 'ERR_IDENTITY_TOKEN_SIGNATURE' }); return { kind: 'user', sub: 'u' } },
  evaluate: (id, r) => ({ allowed: r.resourceName === 'ok', reason: r.resourceName === 'ok' ? 'matched' : 'ERR_RBAC_NO_MATCHING_RULE', role: r.resourceName === 'ok' ? 'r' : undefined, policyVersion: 'v1' }),
  ...over
})

test('authz: 401 without or with a bad token, logged; the identity is set from a good one', async (t) => {
  const authz = createRouteAuthz({ name: 'ops' }, { id: 'cmd', method: 'POST', path: '/miners/command', resourceName: { body: 'target' } }, fakeAuthority())
  t.alike(authz.access, { resource: 'ops/miners/command', verb: 'create', nameFrom: { from: 'body', field: 'target' } })

  const none = fakeReq()
  await t.exception(authz.preParsing(none, fakeRep()), /ERR_AUTH_UNAUTHORIZED/)
  t.is(none.logs[0].reason, 'no-token')
  const bad = fakeReq({ authorization: 'Bearer nope' })
  const rep = fakeRep()
  await t.exception(authz.preParsing(bad, rep), /ERR_AUTH_UNAUTHORIZED/)
  t.alike([bad.logs[0].decision, bad.logs[0].reason, rep.headers['www-authenticate']], ['unauthenticated', 'ERR_IDENTITY_TOKEN_SIGNATURE', 'Bearer error="invalid_token"'])
  await t.exception(authz.preParsing(fakeReq({ authorization: 'Basic good' }), fakeRep()), /ERR_AUTH_UNAUTHORIZED/, 'bearer only')

  const good = fakeReq({ authorization: 'bearer  good ' })
  await authz.preParsing(good, fakeRep())
  t.alike(good._info, { kind: 'user', sub: 'u' })
})

test('authz: a user token is kept for the forward as the actor, a service-account token as the account, never as the identity', async (t) => {
  const route = { id: 'cmd', method: 'POST', path: '/miners/command' }
  const user = fakeReq({ authorization: 'Bearer good' })
  await createRouteAuthz({ name: 'ops' }, route, fakeAuthority()).preParsing(user, fakeRep())
  t.is(user._actorToken, 'good')
  t.absent(JSON.stringify(user._info).includes('good'), 'the identity never carries the token')

  const agent = fakeReq({ authorization: 'Bearer good' })
  await createRouteAuthz({ name: 'ops' }, route, fakeAuthority({ verify: async () => ({ kind: 'serviceaccount', sub: 'agent:x' }) })).preParsing(agent, fakeRep())
  t.absent(agent._actorToken, 'a service account is never an actor')
  t.is(agent._accountToken, 'good', 'its token goes on as the account')
  t.absent(user._accountToken)
  t.absent(JSON.stringify(agent._info).includes('good'))
})

test('authz: 403 when no rule matches; every decision is logged with caller, app, route and policy', async (t) => {
  const authz = createRouteAuthz({ name: 'ops' }, { id: 'cmd', method: 'POST', path: '/miners/command', resourceName: { body: 'target' } }, fakeAuthority())
  const allow = fakeReq({ authorization: 'Bearer good' }, { body: { target: 'ok' } })
  await authz.preParsing(allow, fakeRep())
  await authz.preValidation(allow)
  t.alike(allow.logs[0], {
    app: 'ops',
    route: 'cmd',
    method: 'POST',
    path: '/miners/command',
    resource: 'ops/miners/command',
    verb: 'create',
    kind: 'user',
    sub: 'u',
    resourceName: 'ok',
    decision: 'allow',
    reason: 'matched',
    role: 'r',
    policyVersion: 'v1'
  })

  const deny = fakeReq({ authorization: 'Bearer good' }, { body: { target: 'rack-9' } })
  await authz.preParsing(deny, fakeRep())
  const err = await authz.preValidation(deny).catch((e) => e)
  t.alike([err.statusCode, err.message], [403, 'ERR_AUTH_FORBIDDEN: u may not create ops/miners/command rack-9'])
  t.is(deny.logs[0].decision, 'deny')
})

test('auth routes: issuer refusals map to 401, 429, 400 and 503', async (t) => {
  const refuse = (message) => fakeAuthority({ login: async () => { throw Object.assign(new Error(message), { code: message.split(':')[0] }) } })
  const loginWith = async (authority) => {
    const [login] = createAuthRoutes(authority)
    return login.handler(fakeReq({}, { body: { username: 'u', password: 'p' } }), fakeRep()).catch((e) => e)
  }
  t.is((await loginWith(refuse('ERR_IDENTITY_INVALID_CREDENTIALS'))).statusCode, 401)
  t.is((await loginWith(refuse('ERR_IDENTITY_LOGIN_THROTTLED: retry in 30s'))).statusCode, 429)
  t.is((await loginWith(refuse('ERR_IDENTITY_USER_NAME_INVALID'))).statusCode, 400)
  const down = await loginWith(refuse('socket hang up'))
  t.alike([down.statusCode, down.message], [503, 'ERR_AUTH_UNAVAILABLE'], 'internals are not echoed')
})

test('auth routes: Secure cookie over https; cookie parsing; logout without a session', async (t) => {
  const tokens = { tokenType: 'Bearer', accessToken: 'a', expiresIn: 600, refreshToken: 'id.secret', refreshExpiresIn: 100 }
  const seen = []
  const authority = fakeAuthority({ login: async () => tokens, refresh: async (r) => { seen.push(r.refreshToken); return tokens }, logout: async () => ({ revoked: true }) })
  const [login, , refresh, logout, me] = createAuthRoutes(authority)

  const rep = fakeRep()
  t.alike(await login.handler(fakeReq({}, { body: { username: 'u', password: 'p' }, protocol: 'https' }), rep), { tokenType: 'Bearer', accessToken: 'a', expiresIn: 600 })
  t.ok(rep.headers['set-cookie'].endsWith('Max-Age=100; Secure'))

  await refresh.handler(fakeReq({ cookie: 'other=1; mdk_refresh=id.secret%3D; x=y' }, { body: {} }), fakeRep())
  t.alike(seen, ['id.secret='], 'the cookie is found among others and decoded')

  const out = fakeRep()
  t.alike(await logout.handler(fakeReq({}, { body: {} }), out), { revoked: false })
  t.ok(/Max-Age=0/.test(out.headers['set-cookie']))
  t.alike(await logout.handler(fakeReq({ cookie: 'mdk_refresh=x' }, { body: {} }), fakeRep()), { revoked: true })

  t.alike(await me.handler(fakeReq({ authorization: 'Bearer good' })), { kind: 'user', sub: 'u' })
  await t.exception(me.handler(fakeReq({ authorization: 'Bearer bad' })), /ERR_AUTH_UNAUTHORIZED/)
})

// ==================== additionalRoutes under spec.rbac ====================

const { createAdditionalRouteAuthz, additionalRouteResource } = require('../../../workers/lib/authz')
const { compilePolicy } = require('@tetherto/mdk-rbac')
const Fastify = require('fastify')
const { errorResponse } = require('../../../workers/lib/plugin-adapter')

// A Fastify app with startGateway's additionalRoutes mounted as the Gateway mounts them under an authority.
async function extraRoutes (routes, authority) {
  const app = Fastify()
  for (const r of routes) app.route(createAdditionalRouteAuthz(r, authority))
  app.setErrorHandler((err, req, reply) => {
    const body = errorResponse(err)
    reply.status(body.statusCode).send(body)
  })
  await app.ready()
  return app
}

test('additionalRoutes: a token and a rule are required, the resource is route: and the URL, and the verb follows the method', async (t) => {
  const seen = []
  const authority = fakeAuthority({ evaluate: (id, r) => { seen.push(r); return { allowed: r.resource === 'route:custom/report' && r.verb === 'get', reason: 'x', policyVersion: 'v1' } } })
  let ownHook = 0
  const app = await extraRoutes([
    { method: ['GET', 'POST'], url: '/custom/report', preValidation: async () => { ownHook++ }, handler: async (req) => ({ who: req._info.sub }) }
  ], authority)
  t.teardown(() => app.close())

  const none = await app.inject({ url: '/custom/report' })
  t.is(none.statusCode, 401, 'no token')
  t.is(none.json().message, 'ERR_AUTH_UNAUTHORIZED')
  t.is(none.headers['www-authenticate'], 'Bearer')
  t.is((await app.inject({ url: '/custom/report', headers: { authorization: 'Bearer bad' } })).statusCode, 401, 'a bad token')

  const ok = await app.inject({ url: '/custom/report', headers: { authorization: 'Bearer good' } })
  t.is(ok.statusCode, 200)
  t.alike(ok.json(), { who: 'u' }, 'the handler sees the verified identity')
  t.is(ownHook, 1, 'the route\'s own preValidation runs after the check')

  const post = await app.inject({ method: 'POST', url: '/custom/report', headers: { authorization: 'Bearer good' }, payload: {} })
  t.is(post.statusCode, 403, 'POST is checked as create, which no rule grants')
  t.ok(/^ERR_AUTH_FORBIDDEN: u may not create route:custom\/report/.test(post.json().message))
  t.is(ownHook, 1, 'a refused request never reaches the route\'s own hooks')
  t.alike(seen.map(r => r.verb), ['get', 'create'])
})

test('additionalRoutes: config.rbac names the resource, verb and instance; config.public opts out', async (t) => {
  const seen = []
  const authority = fakeAuthority({ evaluate: (id, r) => { seen.push(r); return { allowed: true, reason: 'x', policyVersion: 'v1' } } })
  const app = await extraRoutes([
    { method: 'POST', url: '/x/:rack/reboot', config: { rbac: { resource: 'site/racks', verb: 'update', resourceName: { param: 'rack' } } }, handler: async () => ({ ok: true }) },
    { method: 'GET', url: '/healthz', config: { public: true }, handler: async (req) => ({ ok: true, authenticated: req._authenticated === true }) }
  ], authority)
  t.teardown(() => app.close())

  t.is((await app.inject({ method: 'POST', url: '/x/r1/reboot', headers: { authorization: 'Bearer good' }, payload: {} })).statusCode, 200)
  t.alike(seen[0], { resource: 'site/racks', verb: 'update', resourceName: 'r1' })

  const health = await app.inject({ url: '/healthz' })
  t.is(health.statusCode, 200, 'a public route needs no token')
  t.alike(health.json(), { ok: true, authenticated: false })
})

test('additionalRoutes: the route\'s own early hooks cannot answer before the checks', async (t) => {
  const authority = fakeAuthority({ evaluate: () => ({ allowed: false, reason: 'x', policyVersion: 'v1' }) })
  let early = 0
  const answer = async (req, reply) => { early++; return reply.send({ leaked: true }) }
  const app = await extraRoutes([
    { method: 'GET', url: '/pre-parsing', preParsing: answer, handler: async () => ({ ok: true }) },
    { method: 'POST', url: '/by-body', config: { rbac: { resourceName: { body: 'id' } } }, preValidation: answer, handler: async () => ({ ok: true }) }
  ], authority)
  t.teardown(() => app.close())

  for (const url of ['/pre-parsing']) {
    t.is((await app.inject({ url })).statusCode, 401, `${url}: no token`)
    t.is((await app.inject({ url, headers: { authorization: 'Bearer good' } })).statusCode, 403, `${url}: no rule`)
  }
  t.is((await app.inject({ method: 'POST', url: '/by-body', payload: { id: 'a' } })).statusCode, 401, 'body-named route: no token')
  t.is((await app.inject({ method: 'POST', url: '/by-body', headers: { authorization: 'Bearer good' }, payload: { id: 'a' } })).statusCode, 403, 'body-named route: no rule')
  t.is(early, 0, 'no hook of the route\'s own ran')

  const a = fakeAuthority()
  const byBody = (hooks) => ({ method: 'POST', url: '/b', config: { rbac: { resourceName: { body: 'id' } } }, handler () {}, ...hooks })
  t.exception(() => createAdditionalRouteAuthz(byBody({ onRequest: answer }), a), /ERR_GATEWAY_ROUTE_INVALID: additional route \/b: a onRequest hook would run before the access check/)
  t.exception(() => createAdditionalRouteAuthz(byBody({ preParsing: [answer] }), a), /a preParsing hook would run before the access check/)
  // The checks run at preParsing, after the rate limit; an onRequest hook of the route's own would run before them.
  t.exception(() => createAdditionalRouteAuthz({ method: 'GET', url: '/o', onRequest: answer, handler () {} }, a), /ERR_GATEWAY_ROUTE_INVALID: additional route \/o: a onRequest hook would run before the access check, which runs at preParsing, after the rate limit/)
  t.execution(() => createAdditionalRouteAuthz({ method: 'GET', url: '/o', config: { public: true }, onRequest: answer, handler () {} }, a), 'a public route is mounted as given')
})

test('additionalRoutes: a refused token is counted by the rate limit, so a burst of 401s ends in 429', async (t) => {
  const app = Fastify()
  await app.register(require('@fastify/rate-limit'), { max: 3, timeWindow: '1 minute' })
  app.route(createAdditionalRouteAuthz({ method: 'GET', url: '/custom/report', handler: async () => ({ ok: true }) }, fakeAuthority()))
  app.setErrorHandler((err, req, reply) => {
    const body = errorResponse(err)
    reply.status(body.statusCode).send(body)
  })
  await app.ready()
  t.teardown(() => app.close())
  const codes = []
  for (let i = 0; i < 5; i++) codes.push((await app.inject({ url: '/custom/report', headers: { authorization: 'Bearer bad' } })).statusCode)
  t.alike(codes, [401, 401, 401, 429, 429])
})

test('additionalRoutes: a malformed config is refused up front', (t) => {
  const a = fakeAuthority()
  const r = (config) => ({ method: 'GET', url: '/c', config, handler: async () => ({}) })
  t.exception(() => createAdditionalRouteAuthz(r({ public: 'yes' }), a), /ERR_GATEWAY_ROUTE_INVALID: additional route \/c: config.public must be a boolean/)
  t.exception(() => createAdditionalRouteAuthz(r({ public: true, rbac: {} }), a), /exclude each other/)
  t.exception(() => createAdditionalRouteAuthz(r({ rbac: { verb: 'read' } }), a), /config.rbac "verb" must be one of get, list, create, update, delete/)
  t.exception(() => createAdditionalRouteAuthz(r({ rbac: { resource: '' } }), a), /resource must be a non-empty string/)
  t.exception(() => createAdditionalRouteAuthz(r({ rbac: { role: 'admin' } }), a), /takes resource, verb and resourceName/)
  t.exception(() => createAdditionalRouteAuthz(r({ rbac: { resourceName: { header: 'x' } } }), a), /resourceName/)
  t.exception(() => createAdditionalRouteAuthz({ method: 'GET', handler () {} }, a), /must be a Fastify route object with a url/)
  for (const resource of ['devices', 'workers', 'commands', 'actions', 'policy', 'identities']) {
    t.exception(() => createAdditionalRouteAuthz(r({ rbac: { resource } }), a), new RegExp(`config.rbac.resource "${resource}" is a Kernel resource`), resource)
  }
  t.execution(() => createAdditionalRouteAuthz(r({ rbac: { resource: 'site/devices' } }), a), 'a resource of the route\'s own')
  const plain = r({ public: true })
  t.is(createAdditionalRouteAuthz(plain, a), plain, 'a public route is mounted as given')
})

test('additionalRoutes: a Gateway with an authority refuses to boot with a malformed one; without one they are not checked', (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const base = Object.getPrototypeOf(WrkServerHttp.prototype)
  const realInit = base.init
  base.init = function () {}
  t.teardown(() => { base.init = realInit })

  const bad = [{ method: 'GET', url: '/c', config: { rbac: { verb: 'read' } }, handler: async () => ({}) }]
  const boot = (ctx) => WrkServerHttp.prototype.init.call({ conf: {}, ctx: { port: 3000, additionalRoutes: bad, ...ctx }, setInitFacs () {} })
  t.exception(() => boot({ authority: fakeAuthority() }), /ERR_GATEWAY_ROUTE_INVALID: additional route \/c/)
  t.execution(() => boot({}), 'no authority: mounted as given, with a boot warning')
})

test('additionalRoutes: the derived resource can be neither a Kernel resource nor an app route', async (t) => {
  t.is(additionalRouteResource('/custom/report'), 'route:custom/report')
  t.is(additionalRouteResource('/custom/:id'), 'route:custom/:id')
  t.is(additionalRouteResource('/devices'), 'route:devices')
  t.is(additionalRouteResource('/'), 'route:')

  // A real policy: the Kernel's devices/policy rules, and an app's routes, do
  // not reach routes mounted at /devices, /policy or /ops/x; a rule naming
  // route:devices does.
  const rbac = compilePolicy({
    roles: [
      { name: 'kernel-admin', rules: [{ resources: ['devices', 'policy'], verbs: ['*'] }] },
      { name: 'ops-user', rules: [{ resources: ['ops/*'], verbs: ['*'] }] },
      { name: 'extra', rules: [{ resources: ['route:devices'], verbs: ['get'] }] }
    ],
    bindings: [
      { role: 'kernel-admin', subjects: [{ kind: 'User', name: 'k' }] },
      { role: 'ops-user', subjects: [{ kind: 'User', name: 'o' }] },
      { role: 'extra', subjects: [{ kind: 'User', name: 'e' }] }
    ]
  })
  const authority = fakeAuthority({
    verify: async (token) => ({ kind: 'user', sub: token, roles: [] }),
    evaluate: (id, r) => rbac.evaluate(id, r)
  })
  const app = await extraRoutes(['/devices', '/policy', '/ops/x'].map(url => ({ method: 'GET', url, handler: async () => ({ ok: true }) })), authority)
  t.teardown(() => app.close())
  const status = async (url, who) => (await app.inject({ url, headers: { authorization: `Bearer ${who}` } })).statusCode
  t.is(await status('/devices', 'k'), 403, 'a devices rule does not reach /devices')
  t.is(await status('/policy', 'k'), 403, 'a policy rule does not reach /policy')
  t.is(await status('/ops/x', 'o'), 403, 'an app\'s route rule does not reach /ops/x')
  t.is(await status('/devices', 'e'), 200, 'a route: rule does')
})
