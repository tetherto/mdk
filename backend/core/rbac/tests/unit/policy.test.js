'use strict'

const test = require('brittle')
const { compilePolicy, kernelRequest, IDENTITY_KIND, IDENTITY_KINDS, DENY_IDENTITY, DENY_REQUEST, DENY_NO_RULE } = require('../../index')
const stackRbac = require('../fixtures/stack-rbac')

const user = (sub, extra = {}) => ({ kind: 'user', sub, ...extra })
const sa = (sub) => ({ kind: 'serviceaccount', sub })
const ANTMINER_A = 'miner/antminer/antminer-a/AM-001'
const ANTMINER_B = 'miner/antminer/antminer-b/AM-101'
const AVALON_A = 'miner/avalon/avalon-a/AV-001'

test('admin is an ordinary wildcard role: routes and devices alike', (t) => {
  const rbac = compilePolicy(stackRbac())
  const admin = user('u-1', { email: 'qa-user@example.com' })
  const d = rbac.evaluate(admin, { resource: 'sentinel/settings', verb: 'delete' })
  t.ok(d.allowed)
  t.is(d.role, 'admin')
  t.ok(rbac.allows(admin, kernelRequest('command.request', AVALON_A)))
  t.ok(rbac.allows(admin, kernelRequest('worker.terminate', 'miner/avalon/avalon-a')))
})

test('viewer reads every route, including ones installed later, and no device', (t) => {
  const rbac = compilePolicy(stackRbac())
  const viewer = user('u-2', { groups: ['ops-team'] })
  t.ok(rbac.allows(viewer, { resource: 'ops-center/miners', verb: 'list' }))
  t.ok(rbac.allows(viewer, { resource: 'some-future-app/reports/daily', verb: 'get' }))
  t.absent(rbac.allows(viewer, { resource: 'ops-center/miners/command', verb: 'create' }))
  t.absent(rbac.allows(viewer, kernelRequest('telemetry.pull', ANTMINER_A)), 'get/list are not Kernel verbs')
})

test('an agent service account gets exactly its role', (t) => {
  const rbac = compilePolicy(stackRbac())
  const agent = sa('operator-agent')
  t.ok(rbac.allows(agent, { resource: 'ops-center/miners/command', verb: 'create' }))
  t.absent(rbac.allows(agent, { resource: 'ops-center/miners', verb: 'delete' }))
  t.absent(rbac.allows(agent, { resource: 'sentinel/settings', verb: 'get' }))
  t.absent(rbac.allows(agent, kernelRequest('telemetry.pull', ANTMINER_A)))
})

test('resourceNames scope a rule to instances; a request without a name never matches it', (t) => {
  const rbac = compilePolicy(stackRbac())
  const tech = user('u-3', { email: 'tech@example.com' })
  const route = { resource: 'ops-center/miners/command', verb: 'create' }
  t.ok(rbac.allows(tech, { ...route, resourceName: 'rack-3-07' }))
  t.absent(rbac.allows(tech, { ...route, resourceName: 'rack-4-01' }))
  t.absent(rbac.allows(tech, route))
})

test('allowsSome: a rule scoped to instances covers the resource for listing, not the call', (t) => {
  const rbac = compilePolicy(stackRbac())
  const tech = user('u-3', { email: 'tech@example.com' })
  const route = { resource: 'ops-center/miners/command', verb: 'create' }
  t.ok(rbac.allowsSome(tech, route), 'some instance is allowed, so the tool is listed')
  t.absent(rbac.allows(tech, route), 'and the call itself still needs a matching name')
  t.absent(rbac.allowsSome(tech, { ...route, verb: 'delete' }), 'a verb no rule grants')
  t.absent(rbac.allowsSome(user('nobody'), route), 'an unbound subject')
  t.absent(rbac.allowsSome(null, route))
})

test('app device rules by family/brand/worker/device', (t) => {
  const rbac = compilePolicy(stackRbac())
  const ops = sa('app:ops-center')
  const tuner = sa('app:antminer-tuner')
  const sentinel = sa('app:sentinel')

  for (const dev of [ANTMINER_A, ANTMINER_B, AVALON_A]) t.ok(rbac.allows(ops, kernelRequest('command.request', dev)), `ops-center → ${dev}`)

  t.ok(rbac.allows(tuner, kernelRequest('command.request', ANTMINER_B)))
  t.absent(rbac.allows(tuner, kernelRequest('command.request', AVALON_A)))

  t.ok(rbac.allows(sentinel, kernelRequest('state.pull', ANTMINER_A)))
  t.absent(rbac.allows(sentinel, kernelRequest('state.pull', ANTMINER_B)))

  t.absent(rbac.allows(ops, kernelRequest('worker.list')), 'devices rules do not cover workers')
  t.absent(rbac.allows(ops, { resource: 'ops-center/miners', verb: 'list' }), 'an app has no route access by default')
})

test('subject kinds do not cross: a user cannot match a service account binding or vice versa', (t) => {
  const rbac = compilePolicy(stackRbac())
  t.absent(rbac.allows(user('app:ops-center'), kernelRequest('state.pull', ANTMINER_A)))
  t.absent(rbac.allows(sa('qa-user@example.com'), { resource: 'ops-center/miners', verb: 'list' }))
})

test('no bypass: claims outside the bindings grant nothing', (t) => {
  const rbac = compilePolicy(stackRbac())
  const claims = user('mallory', { admin: true, superadmin: true, roles: ['admin'], perms: ['*'], scope: '*' })
  const d = rbac.evaluate(claims, { resource: 'ops-center/miners', verb: 'get' })
  t.absent(d.allowed)
  t.is(d.reason, DENY_NO_RULE)
})

test('absent or empty policy denies everything', (t) => {
  for (const rbac of [compilePolicy(undefined), compilePolicy(null), compilePolicy({}), compilePolicy({ roles: [], bindings: [] })]) {
    t.absent(rbac.allows(user('anyone'), { resource: 'ops-center/miners', verb: 'get' }))
    t.absent(rbac.allows(sa('app:ops-center'), kernelRequest('state.pull', ANTMINER_A)))
  }
})

test('malformed identities and requests are denied, never thrown', (t) => {
  const rbac = compilePolicy(stackRbac())
  const admin = user('u-1', { email: 'qa-user@example.com' })

  for (const id of [null, undefined, {}, { kind: 'root', sub: 'x' }, user(''), user('*'), { kind: 'user' }]) {
    t.is(rbac.evaluate(id, { resource: 'ops-center/miners', verb: 'get' }).reason, DENY_IDENTITY)
  }
  const bad = [
    null,
    { resource: '*', verb: 'get' },
    { resource: 'ops-center/*', verb: 'get' },
    { resource: 'ops-center/miners', verb: '*' },
    { resource: 'ops-center/miners', verb: 'read' },
    { resource: 'devices', verb: 'get', resourceName: ANTMINER_A },
    { resource: 'ops-center//miners', verb: 'get' },
    { resource: 'devices', verb: 'write', resourceName: 'miner/*' },
    { resource: 'devices', verb: 'write', resourceName: '' }
  ]
  for (const req of bad) t.is(rbac.evaluate(admin, req).reason, DENY_REQUEST, JSON.stringify(req))
})

test('unknown Kernel actions have no request to evaluate', (t) => {
  t.is(kernelRequest('identity.request'), null)
  t.is(kernelRequest('something.new', ANTMINER_A), null)
})

test('decisions are frozen and carry a stable policy version', (t) => {
  const a = compilePolicy(stackRbac())
  const b = compilePolicy(stackRbac())
  const changed = stackRbac()
  changed.roles[0].rules[0].verbs = ['get']
  const d = a.evaluate(user('u-1', { email: 'qa-user@example.com' }), { resource: 'x/y', verb: 'get' })
  t.ok(Object.isFrozen(d))
  t.is(d.policyVersion, a.version)
  t.is(a.version, b.version)
  t.not(a.version, compilePolicy(changed).version)
})

test('rolesFor lists bound roles in policy order', (t) => {
  const rbac = compilePolicy(stackRbac())
  t.alike(rbac.rolesFor(user('u-9', { email: 'qa-user@example.com', groups: ['ops-team'] })), ['viewer', 'admin'])
  t.alike(rbac.rolesFor(sa('nobody')), [])
  t.alike(rbac.rolesFor(null), [])
})

test('IDENTITY_KIND names every identity kind the evaluator accepts', (t) => {
  t.is(IDENTITY_KIND.USER, 'user')
  t.is(IDENTITY_KIND.SERVICEACCOUNT, 'serviceaccount')
  t.alike([...IDENTITY_KINDS].sort(), Object.values(IDENTITY_KIND).sort())
  t.ok(Object.isFrozen(IDENTITY_KIND))
})

test('a wildcard does not reach a Kernel resource through a Gateway verb', (t) => {
  const crud = ['get', 'list', 'create', 'update', 'delete']
  const policy = (rules) => compilePolicy({
    roles: [{ name: 'r', rules }],
    bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u-1' }] }]
  })
  const u = user('u-1')
  const WORKER = 'miner/antminer/antminer-a'

  const routes = policy([{ resources: ['*'], verbs: crud }])
  t.ok(routes.allows(u, { resource: 'ops-center/miners', verb: 'delete' }), 'still every route')
  t.absent(routes.allows(u, kernelRequest('worker.terminate', WORKER)), 'no workers: delete')
  t.absent(routes.allows(u, kernelRequest('worker.list')), 'no workers: list')
  t.absent(routes.allows(u, kernelRequest('command.request', ANTMINER_A)), 'no devices: write')
  t.absent(routes.allowsSome(u, { resource: 'workers', verb: 'delete' }), 'allowsSome agrees')

  const globbed = policy([{ resources: ['work*'], verbs: ['list', 'delete'] }])
  t.absent(globbed.allows(u, kernelRequest('worker.list')), 'a partial glob is a wildcard too')

  const literal = policy([{ resources: ['workers'], verbs: ['list', 'delete'] }])
  t.ok(literal.allows(u, kernelRequest('worker.terminate', WORKER)), 'naming workers grants delete')
  t.ok(literal.allows(u, kernelRequest('worker.list')), 'naming workers grants list')

  const mixed = policy([{ resources: ['*', 'workers'], verbs: ['delete'] }])
  t.ok(mixed.allows(u, kernelRequest('worker.terminate', WORKER)), 'a literal beside a wildcard counts')

  const admin = policy([{ resources: ['*'], verbs: ['*'] }])
  t.ok(admin.allows(u, kernelRequest('worker.terminate', WORKER)), '`*` verbs on `*` still reach everything')
  t.ok(admin.allows(u, kernelRequest('worker.list')))

  const kernelOnly = policy([{ resources: ['*'], verbs: ['read'] }])
  t.ok(kernelOnly.allows(u, kernelRequest('telemetry.pull', ANTMINER_A)), 'Kernel-only verbs still match a wildcard')
})

test('resource and resourceName longer than 512 characters are refused', (t) => {
  const rbac = compilePolicy(stackRbac())
  const admin = user('u-1', { email: 'qa-user@example.com' })
  t.ok(rbac.allows(admin, { resource: 'a/' + 'x'.repeat(510), verb: 'get' }), '512 is allowed')
  t.is(rbac.evaluate(admin, { resource: 'a/' + 'x'.repeat(511), verb: 'get' }).reason, DENY_REQUEST)
  t.is(rbac.evaluate(admin, { resource: 'a/b', verb: 'get', resourceName: 'x'.repeat(513) }).reason, DENY_REQUEST)
})

test('resourceNames globs match in linear time on adversarial input', (t) => {
  const rbac = compilePolicy({
    roles: [{ name: 'r', rules: [{ resources: ['app/*'], verbs: ['get'], resourceNames: ['site-*-rack-*-m*z'] }] }],
    bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u-1' }] }]
  })
  const u = user('u-1')
  const near = 'site-' + '-rack-m'.repeat(73) // 516 chars would be refused; stay under the cap
  const start = process.hrtime.bigint()
  for (let i = 0; i < 2000; i++) rbac.evaluate(u, { resource: 'app/x', verb: 'get', resourceName: near.slice(0, 512) })
  const ms = Number(process.hrtime.bigint() - start) / 1e6
  t.ok(ms < 1000, `2000 near-miss evaluations took ${ms.toFixed(1)} ms`)
  t.ok(rbac.allows(u, { resource: 'app/x', verb: 'get', resourceName: 'site-1-rack-2-m3z' }))
  t.absent(rbac.allows(u, { resource: 'app/x', verb: 'get', resourceName: 'site-1-rack-2-m3' }))
})
