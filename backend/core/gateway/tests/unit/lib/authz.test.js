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

test('authz: a user token is kept for the forward, never as the identity; a service-account token is not', async (t) => {
  const route = { id: 'cmd', method: 'POST', path: '/miners/command' }
  const user = fakeReq({ authorization: 'Bearer good' })
  await createRouteAuthz({ name: 'ops' }, route, fakeAuthority()).preParsing(user, fakeRep())
  t.is(user._actorToken, 'good')
  t.absent(JSON.stringify(user._info).includes('good'), 'the identity never carries the token')

  const agent = fakeReq({ authorization: 'Bearer good' })
  await createRouteAuthz({ name: 'ops' }, route, fakeAuthority({ verify: async () => ({ kind: 'serviceaccount', sub: 'agent:x' }) })).preParsing(agent, fakeRep())
  t.absent(agent._actorToken)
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
