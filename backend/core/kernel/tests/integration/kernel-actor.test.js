'use strict'

// An app acting for an operator, through the Kernel's own issuer, authorizer,
// router, dispatcher and write-command log: the app's token in `auth`, the
// operator's in `actor` — delegated to the app (auth.delegate), as the Gateway
// forwards it. Both must be allowed, and the log names the operator via the app.

const test = require('brittle')
const path = require('path')
const fs = require('fs')
const os = require('os')
const KernelManager = require('../../lib/kernel.manager')
const { ACTIONS, MESSAGE_TYPES } = require('../../lib/protocol/actions')
const { build } = require('../../lib/protocol/envelope')
const { routeEnvelope } = require('../../lib/transport/envelope-router')
const { generateCredential } = require('@tetherto/mdk-identity')
const { mintToken } = require('../../lib/testing')

const PASSWORD = 'correct horse battery'
const FAST = { scryptParams: { N: 1024, r: 8, p: 1 } }
const CALLER = { publicKey: 'ab'.repeat(32) }
const RBAC = {
  roles: [
    { name: 'app-console', rules: [{ resources: ['devices'], verbs: ['read', 'write'] }, { resources: ['commands'], verbs: ['read'] }] },
    { name: 'operator', rules: [{ resources: ['devices'], verbs: ['read', 'write'] }, { resources: ['commands'], verbs: ['read'] }] },
    { name: 'observer', rules: [{ resources: ['devices'], verbs: ['read'] }] }
  ],
  bindings: [
    { role: 'app-console', subjects: [{ kind: 'ServiceAccount', name: 'app:console' }] },
    { role: 'operator', subjects: [{ kind: 'User', name: 'alice' }] },
    { role: 'observer', subjects: [{ kind: 'User', name: 'bob' }] }
  ]
}

function createTmpDir (t) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-kernel-actor-'))
  fs.mkdirSync(path.join(tmpDir, 'store'), { recursive: true })
  t.teardown(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
  return tmpDir
}

test('kernel-actor - the operator is authorized and logged, via the app', async (t) => {
  const tmpDir = createTmpDir(t)
  const kernel = new KernelManager({ kernel: { hrpc: false, identity: FAST } }, { storeDir: path.join(tmpDir, 'store'), root: tmpDir, loadConf: () => {}, rbac: RBAC })
  await kernel.init()
  await kernel.start()
  t.teardown(() => kernel.stop())

  const app = generateCredential()
  await kernel.identity.upsertServiceAccount({ name: 'app:console', publicKey: app.publicKey })
  const appToken = await mintToken(kernel.identity, { name: 'app:console', privateKey: app.privateKeyPem })
  for (const name of ['alice', 'bob']) await kernel.identity.upsertUser({ name, password: PASSWORD })
  const login = async (username) => (await kernel.identity.login({ username, password: PASSWORD })).accessToken

  const deps = { dispatcher: kernel.dispatcher, registry: kernel.registry, actionManager: kernel.actionManager, rbac: kernel.rbac, identity: kernel.identity, authorizer: kernel.authorizer }
  const send = (action, { deviceId, payload, actor } = {}) =>
    routeEnvelope(build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', deviceId, payload, auth: appToken, ...(actor ? { actor } : {}) }), deps, CALLER)

  // What the Gateway does before forwarding: a public action, authorized by the
  // operator's token itself, sent with no caller token.
  const delegated = async (username) => {
    const res = await routeEnvelope(build({ action: ACTIONS.AUTH_DELEGATE, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', payload: { token: await login(username), to: 'app:console' } }), deps, CALLER)
    t.ok(res.accessToken, `delegated ${username}`)
    return res.accessToken
  }
  // A service account's token can be delegated too (for envelope.account), but
  // it stays a service account: it never stands in for an operator.
  const handedSa = await routeEnvelope(build({ action: ACTIONS.AUTH_DELEGATE, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', payload: { token: appToken, to: 'app:console' } }), deps, CALLER)
  t.ok(handedSa.accessToken, 'a service account token can be delegated')

  // No worker owns the device, so the dispatcher rejects it, but only after the
  // authorizer allowed both; the attempt is logged either way.
  const alice = await send(ACTIONS.COMMAND_REQUEST, { deviceId: 'AM-001', payload: { command: 'reboot' }, actor: await delegated('alice') })
  t.ok(alice.error.startsWith('ERR_DEVICE_NOT_FOUND'), 'past the authorizer, to the dispatcher')

  const raw = await send(ACTIONS.COMMAND_REQUEST, { deviceId: 'AM-001', payload: { command: 'reboot' }, actor: await login('alice') })
  t.ok(raw.error.startsWith('ERR_KERNEL_ACTOR_INVALID'), 'the operator\'s own access token is not accepted from an app')

  const bob = await send(ACTIONS.COMMAND_REQUEST, { deviceId: 'AM-001', payload: { command: 'reboot' }, actor: await delegated('bob') })
  t.is(bob.error, 'ERR_KERNEL_ACTION_FORBIDDEN: bob (via app:console) may not write devices')

  const forged = await send(ACTIONS.COMMAND_REQUEST, { deviceId: 'AM-001', payload: { command: 'reboot' }, actor: handedSa.accessToken })
  t.ok(forged.error.startsWith('ERR_KERNEL_ACTOR_INVALID'), 'a service account token, even delegated to the app, is not an operator')

  const { entries } = await send(ACTIONS.COMMAND_LOG, { payload: { limit: 10 } })
  const attempts = entries.map((e) => e.value || e).filter((e) => e.event === 'attempt').map((e) => [e.caller.key, e.via && e.via.key, e.caller.roles, e.error && e.error.split(':')[0]])
  t.alike(attempts.sort(), [
    ['alice', 'app:console', ['operator'], 'ERR_DEVICE_NOT_FOUND'],
    ['bob', 'app:console', ['observer'], 'ERR_KERNEL_ACTION_FORBIDDEN'],
    // An unverifiable operator is never named: the attempt is the app's own.
    ['app:console', undefined, ['app-console'], 'ERR_KERNEL_ACTOR_INVALID'],
    ['app:console', undefined, ['app-console'], 'ERR_KERNEL_ACTOR_INVALID']
  ].sort())
})

test('kernel-actor - an agent served by the app is logged via the app, with the approver it reported', async (t) => {
  const tmpDir = createTmpDir(t)
  // The agent's service account is bound to no Kernel rule: it only calls app routes.
  const kernel = new KernelManager({ kernel: { hrpc: false, identity: FAST } }, { storeDir: path.join(tmpDir, 'store'), root: tmpDir, loadConf: () => {}, rbac: RBAC })
  await kernel.init()
  await kernel.start()
  t.teardown(() => kernel.stop())

  const app = generateCredential()
  await kernel.identity.upsertServiceAccount({ name: 'app:console', publicKey: app.publicKey })
  const appToken = await mintToken(kernel.identity, { name: 'app:console', privateKey: app.privateKeyPem })
  const agent = generateCredential()
  await kernel.identity.upsertServiceAccount({ name: 'operator-agent', publicKey: agent.publicKey })
  const agentToken = await mintToken(kernel.identity, { name: 'operator-agent', privateKey: agent.privateKeyPem })

  const deps = { dispatcher: kernel.dispatcher, registry: kernel.registry, actionManager: kernel.actionManager, rbac: kernel.rbac, identity: kernel.identity, authorizer: kernel.authorizer }
  const send = (action, extra = {}) =>
    routeEnvelope(build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', auth: appToken, ...extra }), deps, CALLER)
  const reboot = { deviceId: 'AM-001', payload: { command: 'reboot' } }

  // What the Gateway and the MCP server do before forwarding: the agent's token
  // is delegated to the app (auth.delegate), never sent raw.
  const handed = await routeEnvelope(build({ action: ACTIONS.AUTH_DELEGATE, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', payload: { token: agentToken, to: 'app:console' } }), deps, CALLER)
  t.ok(handed.accessToken, 'the agent\'s token delegated to the app')

  const served = await send(ACTIONS.COMMAND_REQUEST, { ...reboot, account: handed.accessToken, approvedBy: 'ops@example.com' })
  t.ok(served.error.startsWith('ERR_DEVICE_NOT_FOUND'), 'past the authorizer on the app\'s grant alone')
  await send(ACTIONS.COMMAND_REQUEST, reboot)
  await send(ACTIONS.COMMAND_REQUEST, { ...reboot, approvedBy: 'ops@example.com' })

  const { entries } = await send(ACTIONS.COMMAND_LOG, { payload: { limit: 10 } })
  // Entries in the same millisecond come back in any order.
  const attempts = entries.filter((e) => e.event === 'attempt')
  const agentEntry = attempts.find((e) => e.caller.key === 'operator-agent')
  const others = attempts.filter((e) => e !== agentEntry)
  t.is(others.length, 2)
  t.alike(agentEntry.caller, { key: 'operator-agent', roles: [] })
  t.alike(agentEntry.via, { key: 'app:console', roles: ['app-console'] })
  t.alike(agentEntry.approvedBy, { key: 'ops@example.com', reportedBy: 'operator-agent' })
  t.alike(Object.keys(agentEntry), ['ts', 'event', 'commandId', 'caller', 'via', 'approvedBy', 'command', 'scope', 'deviceId', 'workerId', 'targets', 'params', 'outcome', 'error'])

  // Without an account, the entry is what it always was; an approver alone is not recorded.
  for (const entry of others) {
    t.alike({ ...entry, ts: 0 }, {
      ts: 0,
      event: 'attempt',
      commandId: null,
      caller: { key: 'app:console', roles: ['app-console'] },
      command: 'reboot',
      scope: 'device',
      deviceId: 'AM-001',
      workerId: null,
      targets: null,
      params: {},
      outcome: 'REJECTED',
      error: 'ERR_DEVICE_NOT_FOUND'
    })
  }

  // Checked last, so the refused attempt is not among the entries above.
  const raw = await send(ACTIONS.COMMAND_REQUEST, { ...reboot, account: agentToken })
  t.ok(raw.error.startsWith('ERR_KERNEL_ACCOUNT_INVALID'), 'the agent\'s own token is refused as an account')
})
