'use strict'

const test = require('brittle')
const { ACTIONS, MESSAGE_TYPES } = require('../../lib/protocol/actions')
const { build } = require('../../lib/protocol/envelope')
const { createTestAuth, mintToken } = require('../../lib/testing')
const { generateCredential, createAssertion } = require('@tetherto/mdk-identity')

// Two antminer workers and one avalon worker, as the registry names them.
const WORKERS = {
  'antminer-a': { family: 'miner', brand: 'antminer', devices: ['AM-001', 'AM-002'] },
  'antminer-b': { family: 'miner', brand: 'antminer', devices: ['AM-101'] },
  'avalon-a': { family: 'miner', brand: 'avalon', devices: ['AV-001', 'bad id!'] },
  'not-ready': { family: null, brand: null, devices: ['NR-1'] },
  'odd/worker': { family: 'miner', brand: 'avalon', devices: [] }
}
const registry = {
  resolveWorkerForDevice (deviceId) {
    for (const [workerId, w] of Object.entries(WORKERS)) if (w.devices.includes(deviceId)) return { workerId }
    return null
  },
  nameParts (workerId) {
    const w = WORKERS[workerId]
    return w && w.family ? { family: w.family, brand: w.brand, worker: workerId } : null
  },
  devicesOf (workerId) { return WORKERS[workerId] ? [...WORKERS[workerId].devices] : [] }
}
const COMMANDS = {
  'cmd-dev': { scope: 'device', deviceId: 'AM-001', workerId: 'antminer-a' },
  'cmd-worker': { scope: 'worker', workerId: 'antminer-a' }
}
const stateMachine = { async getState (id) { return COMMANDS[id] || null } }

const POLICY = {
  roles: [
    { name: 'tuner', rules: [{ resources: ['devices'], verbs: ['read', 'write'], resourceNames: ['miner/antminer/*'] }] },
    { name: 'sentinel', rules: [{ resources: ['devices'], verbs: ['read'], resourceNames: ['miner/antminer/antminer-a/*'] }, { resources: ['workers'], verbs: ['list'] }] },
    { name: 'janitor', rules: [{ resources: ['workers'], verbs: ['delete', 'read'], resourceNames: ['miner/avalon/*'] }] },
    { name: 'voter', rules: [{ resources: ['actions'], verbs: ['delegate'] }] },
    { name: 'auditor', rules: [{ resources: ['devices'], verbs: ['read'] }] }
  ],
  bindings: [
    { role: 'tuner', subjects: [{ kind: 'ServiceAccount', name: 'app:tuner' }] },
    { role: 'sentinel', subjects: [{ kind: 'ServiceAccount', name: 'app:sentinel' }] },
    { role: 'janitor', subjects: [{ kind: 'ServiceAccount', name: 'app:sentinel' }] },
    { role: 'voter', subjects: [{ kind: 'ServiceAccount', name: 'app:tuner' }] },
    { role: 'auditor', subjects: [{ kind: 'ServiceAccount', name: 'app:auditor' }] }
  ]
}

async function setup (t) {
  const auth = await createTestAuth({ registry, stateMachine, name: 'app:tuner', policy: POLICY })
  t.teardown(() => auth.close())
  const sentinel = generateCredential()
  await auth.identity.upsertServiceAccount({ name: 'app:sentinel', publicKey: sentinel.publicKey })
  const auditor = generateCredential()
  await auth.identity.upsertServiceAccount({ name: 'app:auditor', publicKey: auditor.publicKey })
  const outsider = generateCredential()
  await auth.identity.upsertServiceAccount({ name: 'app:outsider', publicKey: outsider.publicKey })
  const tokens = {
    tuner: await auth.token(),
    sentinel: await mintToken(auth.identity, { name: 'app:sentinel', privateKey: sentinel.privateKeyPem }),
    auditor: await mintToken(auth.identity, { name: 'app:auditor', privateKey: auditor.privateKeyPem }),
    outsider: await mintToken(auth.identity, { name: 'app:outsider', privateKey: outsider.privateKeyPem })
  }
  const decisions = []
  auth.authorizer.on('decision', (d) => decisions.push(d))
  const ask = (who, action, { deviceId, payload } = {}, caller = { publicKey: 'ab'.repeat(32) }) =>
    auth.authorizer.authorize(build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId, payload, auth: tokens[who] }), caller)
  return { auth, tokens, ask, decisions, sentinel }
}

test('device rules by family/brand/worker/device', async (t) => {
  const { ask } = await setup(t)
  t.ok((await ask('tuner', ACTIONS.COMMAND_REQUEST, { deviceId: 'AM-101', payload: { command: 'reboot' } })).allowed)
  const avalon = await ask('tuner', ACTIONS.COMMAND_REQUEST, { deviceId: 'AV-001', payload: { command: 'reboot' } })
  t.absent(avalon.allowed)
  t.is(avalon.error, 'ERR_KERNEL_ACTION_FORBIDDEN: app:tuner may not write devices miner/avalon/avalon-a/AV-001')

  t.ok((await ask('sentinel', ACTIONS.TELEMETRY_PULL, { deviceId: 'AM-002' })).allowed)
  t.absent((await ask('sentinel', ACTIONS.TELEMETRY_PULL, { deviceId: 'AM-101' })).allowed, 'antminer-b is out of scope')
  t.absent((await ask('sentinel', ACTIONS.COMMAND_REQUEST, { deviceId: 'AM-001', payload: { command: 'reboot' } })).allowed, 'read only')
})

test('a worker recovered from the store keeps its name: scoped rules match before it reconnects', async (t) => {
  const { WorkerRegistry } = require('../../lib/modules/worker-registry')
  const mockStore = () => {
    const data = new Map()
    return {
      async get (key) { const v = data.get(key); return v ? { value: v } : null },
      async put (key, value) { data.set(key, value) },
      async del (key) { data.delete(key) },
      createReadStream () { return (async function * () { for (const [key, value] of data) yield { key, value } })() }
    }
  }
  const store = mockStore()
  const capabilityStore = mockStore()
  const live = new WorkerRegistry({ store, capabilityStore })
  await live.register({ workerId: 'antminer-a', deviceIds: ['AM-001'], rpcKey: 'aa', channel: 'ch' })
  await live.setReady('antminer-a', { metadata: { deviceFamily: 'miner', brand: 'Antminer' }, capabilities: {} })
  const recovered = new WorkerRegistry({ store, capabilityStore })
  await recovered.recover()

  const auth = await createTestAuth({ registry: recovered, stateMachine, name: 'app:tuner', policy: POLICY })
  t.teardown(() => auth.close())
  const token = await auth.token()
  const ask = (deviceId) => auth.authorizer.authorize(build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId, auth: token }), { publicKey: 'ab'.repeat(32) })
  t.ok((await ask('AM-001')).allowed, 'miner/antminer/* matches the recovered device name')
  t.absent(recovered.isRoutable('antminer-a'), 'allowed is not routable: the read still answers ERR_WORKER_NOT_ROUTABLE')
})

test('unknown devices, unready workers and odd ids never match a scoped rule', async (t) => {
  const { ask } = await setup(t)
  for (const deviceId of ['ghost', 'NR-1', 'bad id!', undefined]) {
    t.absent((await ask('tuner', ACTIONS.STATE_PULL, { deviceId })).allowed, String(deviceId))
  }
})

test('a worker- or rack-scoped command is checked for every device the worker owns', async (t) => {
  const { ask } = await setup(t)
  t.ok((await ask('tuner', ACTIONS.COMMAND_REQUEST, { payload: { command: 'reboot', scope: 'worker', workerId: 'antminer-a' } })).allowed)
  t.absent((await ask('tuner', ACTIONS.COMMAND_REQUEST, { payload: { command: 'reboot', scope: 'rack', workerId: 'avalon-a' } })).allowed)
  t.absent((await ask('tuner', ACTIONS.COMMAND_REQUEST, { payload: { command: 'reboot', scope: 'worker', workerId: 'nobody' } })).allowed, 'no devices: unscoped rules only')
})

test('a command to a list of devices is allowed only when every device is', async (t) => {
  const { ask } = await setup(t)
  const batch = (deviceIds) => ask('tuner', ACTIONS.COMMAND_REQUEST_BATCH, { payload: { command: 'reboot', deviceIds } })
  t.ok((await batch(['AM-001', 'AM-101'])).allowed)
  const refused = await batch(['AM-001', 'AV-001'])
  t.absent(refused.allowed)
  t.is(refused.error, 'ERR_KERNEL_ACTION_FORBIDDEN: app:tuner may not write devices miner/avalon/avalon-a/AV-001')
  t.absent((await batch(['AM-001', 'ghost'])).allowed, 'an unknown device: unscoped rules only')
})

test('a worker-level telemetry read is checked for every device of every listed worker', async (t) => {
  const { ask } = await setup(t)
  const read = (who, workers, type = 'snapshot') => ask(who, ACTIONS.TELEMETRY_PULL, { payload: { query: { type, workers } } })
  t.ok((await read('sentinel', ['antminer-a'])).allowed)
  t.ok((await read('sentinel', ['antminer-a'], 'list')).allowed, 'any type with workers is checked the same way')
  t.absent((await read('sentinel', ['antminer-b'], 'list')).allowed)
  const refused = await read('sentinel', ['antminer-a', 'antminer-b'])
  t.absent(refused.allowed)
  t.is(refused.error, 'ERR_KERNEL_ACTION_FORBIDDEN: app:sentinel may not read devices miner/antminer/antminer-b/AM-101')
  t.absent((await read('sentinel', ['antminer-a', 'nobody'])).allowed, 'an unknown worker: unscoped rules only')
  t.ok((await read('auditor', ['antminer-a', 'antminer-b'])).allowed, 'an unscoped read rule allows both')
  t.ok((await read('auditor', ['antminer-a', 'nobody'])).allowed)
})

test('a worker-level telemetry read resolves each listed worker once', async (t) => {
  const { auth } = await setup(t)
  let lookups = 0
  const devicesOf = registry.devicesOf
  registry.devicesOf = (workerId) => { lookups++; return devicesOf(workerId) }
  t.teardown(() => { registry.devicesOf = devicesOf })
  const envelope = { action: ACTIONS.TELEMETRY_PULL, payload: { query: { type: 'snapshot', workers: ['antminer-a', 'antminer-a', 'antminer-b', 'antminer-a'] } } }
  const names = await auth.authorizer._names({ name: 'device' }, envelope)
  t.alike(names, ['miner/antminer/antminer-a/AM-001', 'miner/antminer/antminer-a/AM-002', 'miner/antminer/antminer-b/AM-101'])
  t.is(lookups, 2, 'a repeated worker is not looked up again')
})

test('an oversized or repeated query.workers is refused before authorization', async (t) => {
  const { validateFull } = require('../../lib/protocol/envelope')
  const env = (workers) => build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { query: { type: 'snapshot', workers } } })
  t.ok(validateFull(env(['antminer-a'])).valid)
  t.ok(validateFull(env(Array.from({ length: 1001 }, (_, i) => `w-${i}`))).error.startsWith('ERR_PAYLOAD_WORKER_IDS_TOO_MANY'))
  t.ok(validateFull(env(['antminer-a', 'antminer-a'])).error.startsWith('ERR_PAYLOAD_WORKER_ID_DUPLICATE'))
})

test('command status and cancel are checked against the command target', async (t) => {
  const { ask } = await setup(t)
  t.ok((await ask('sentinel', ACTIONS.COMMAND_STATUS, { payload: { commandId: 'cmd-dev' } })).allowed)
  t.absent((await ask('sentinel', ACTIONS.COMMAND_CANCEL, { payload: { commandId: 'cmd-dev' } })).allowed, 'cancel is a write')
  t.ok((await ask('tuner', ACTIONS.COMMAND_CANCEL, { payload: { commandId: 'cmd-worker' } })).allowed)
  t.absent((await ask('tuner', ACTIONS.COMMAND_STATUS, { payload: { commandId: 'gone' } })).allowed)
})

test('a status read of many commands is checked against every command target', async (t) => {
  const { ask } = await setup(t)
  const read = (who, commandIds) => ask(who, ACTIONS.COMMAND_STATUS_BATCH, { payload: { commandIds } })
  t.ok((await read('sentinel', ['cmd-dev', 'cmd-worker'])).allowed)
  t.absent((await read('sentinel', ['cmd-dev', 'gone'])).allowed, 'an unknown command: unscoped rules only')
  t.ok((await read('auditor', ['cmd-dev', 'gone'])).allowed)
})

test('worker rules by family/brand/worker; unscoped actions', async (t) => {
  const { ask } = await setup(t)
  t.ok((await ask('sentinel', ACTIONS.WORKER_TERMINATE, { payload: { workerId: 'avalon-a' } })).allowed)
  t.absent((await ask('sentinel', ACTIONS.WORKER_TERMINATE, { payload: { workerId: 'antminer-a' } })).allowed)
  t.ok((await ask('sentinel', ACTIONS.WORKER_LIST)).allowed)
  t.absent((await ask('tuner', ACTIONS.WORKER_LIST)).allowed)
  t.absent((await ask('tuner', ACTIONS.RBAC_APPLY, { payload: { rbac: null } })).allowed)
})

test('worker reads (the RPC key in worker.list) by family/brand/worker', async (t) => {
  const { auth } = await setup(t)
  const sentinel = { kind: 'serviceaccount', sub: 'app:sentinel' }
  t.ok(auth.authorizer.canReadWorker(sentinel, 'avalon-a'))
  t.absent(auth.authorizer.canReadWorker(sentinel, 'antminer-a'), 'out of scope')
  t.absent(auth.authorizer.canReadWorker(sentinel, 'not-ready'), 'unnamed: unscoped rules only')
  t.absent(auth.authorizer.canReadWorker(sentinel, 'odd/worker'), 'an id that cannot be a name segment')
  t.absent(auth.authorizer.canReadWorker({ kind: 'serviceaccount', sub: 'app:tuner' }, 'avalon-a'), 'list is not read')
  t.absent(auth.authorizer.canReadWorker(sentinel, 'avalon-a', { kind: 'user', sub: 'bob' }), 'the operator must be allowed too')
})

test('device.query needs some device read rule up front; each device it returns is checked by family/brand/worker/device', async (t) => {
  const { auth, ask, decisions } = await setup(t)
  t.ok((await ask('sentinel', ACTIONS.DEVICE_QUERY, { payload: {} })).allowed, 'a scoped reader may query')
  t.ok((await ask('tuner', ACTIONS.DEVICE_QUERY, { payload: {} })).allowed)
  t.ok((await ask('auditor', ACTIONS.DEVICE_QUERY, { payload: {} })).allowed, 'an unscoped reader may query')
  const outsider = await ask('outsider', ACTIONS.DEVICE_QUERY, { payload: {} })
  t.absent(outsider.allowed, 'no device read rule at all')
  t.is(outsider.error, 'ERR_KERNEL_ACTION_FORBIDDEN: app:outsider may not read devices')
  t.alike([decisions.at(-1).allowed, decisions.at(-1).resource], [false, 'devices'], 'the decision log says deny')

  const sentinel = { kind: 'serviceaccount', sub: 'app:sentinel' }
  t.ok(auth.authorizer.canReadDevice(sentinel, 'AM-001'))
  t.absent(auth.authorizer.canReadDevice(sentinel, 'AM-101'), 'antminer-b is out of scope')
  t.absent(auth.authorizer.canReadDevice(sentinel, 'NR-1'), 'unnamed: unscoped rules only')
  t.ok(auth.authorizer.canReadDevice({ kind: 'serviceaccount', sub: 'app:auditor' }, 'NR-1'), 'an unscoped read rule')
  t.absent(auth.authorizer.canReadDevice(sentinel, 'AM-001', { kind: 'user', sub: 'bob' }), 'the operator must be allowed too')
})

test('tokens: required, verified, bound to the caller', async (t) => {
  const { auth, ask } = await setup(t)
  t.ok((await ask('nobody', ACTIONS.WORKER_LIST)).error.startsWith('ERR_KERNEL_TOKEN_REQUIRED'))
  t.ok((await ask('tuner', ACTIONS.AUTH_JWKS)).allowed, 'sign-in needs none')

  const caller = 'cd'.repeat(32)
  const assertion = createAssertion({ name: auth.credential.name, privateKey: auth.credential.privateKey })
  const bound = (await auth.identity.token({ assertion, cnf: caller })).accessToken
  const env = (token) => build({ action: ACTIONS.STATE_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'AM-001', auth: token })
  t.ok((await auth.authorizer.authorize(env(bound), { publicKey: caller })).allowed)
  const stolen = await auth.authorizer.authorize(env(bound), { publicKey: 'ef'.repeat(32) })
  t.is(stolen.error, 'ERR_KERNEL_TOKEN_INVALID: ERR_IDENTITY_TOKEN_BINDING', 'a bound token used from another key')
  t.ok((await auth.authorizer.authorize(env('x.y.z'), { publicKey: caller })).error.startsWith('ERR_KERNEL_TOKEN_INVALID'))
})

test('delegation and device checks for action pushes; decisions are emitted', async (t) => {
  const { auth, ask, decisions } = await setup(t)
  const tuner = { kind: 'serviceaccount', sub: 'app:tuner' }
  const sentinel = { kind: 'serviceaccount', sub: 'app:sentinel' }
  t.ok(auth.authorizer.canDelegate(tuner))
  t.absent(auth.authorizer.canDelegate(sentinel))
  t.ok(auth.authorizer.canWriteDevice(tuner, 'AM-001'))
  t.absent(auth.authorizer.canWriteDevice(tuner, 'AV-001'))

  await ask('tuner', ACTIONS.STATE_PULL, { deviceId: 'AV-001' })
  const last = decisions.at(-1)
  t.alike({ allowed: last.allowed, sub: last.sub, action: last.action, resourceName: last.resourceName }, {
    allowed: false, sub: 'app:tuner', action: 'state.pull', resourceName: 'miner/avalon/avalon-a/AV-001'
  })
  t.ok(last.policyVersion)
})

// An app acting for operators: alice may tune antminers, bob may only read
// antminer-a. The app's own grant and the operator's must both allow a call.
const ACTOR_POLICY = {
  roles: POLICY.roles,
  bindings: [
    { role: 'tuner', subjects: [{ kind: 'ServiceAccount', name: 'app:tuner' }, { kind: 'User', name: 'alice' }] },
    { role: 'sentinel', subjects: [{ kind: 'ServiceAccount', name: 'app:sentinel' }, { kind: 'User', name: 'bob' }] }
  ]
}
const PASSWORD = 'correct-horse-battery'

async function setupActors (t) {
  const auth = await createTestAuth({ registry, stateMachine, name: 'app:tuner', policy: ACTOR_POLICY })
  t.teardown(() => auth.close())
  const sentinel = generateCredential()
  await auth.identity.upsertServiceAccount({ name: 'app:sentinel', publicKey: sentinel.publicKey })
  for (const name of ['alice', 'bob', 'carol']) await auth.identity.upsertUser({ name, password: PASSWORD })
  const login = async (username) => (await auth.identity.login({ username, password: PASSWORD })).accessToken
  const tokens = {
    tuner: await auth.token(),
    sentinel: await mintToken(auth.identity, { name: 'app:sentinel', privateKey: sentinel.privateKeyPem }),
    alice: await login('alice'),
    bob: await login('bob'),
    carol: await login('carol')
  }
  const APPS = { tuner: 'app:tuner', sentinel: 'app:sentinel' }
  // What a Gateway forwards for an operator: their token, delegated to the app.
  const delegated = async (user, app) => (await auth.identity.delegate({ token: tokens[user], to: APPS[app] })).accessToken
  const decisions = []
  auth.authorizer.on('decision', (d) => decisions.push(d))
  // `actor`: a user's name (delegated to `who`) or a raw token.
  const ask = async (who, actor, action, { deviceId, payload } = {}) => {
    const actorToken = ['alice', 'bob', 'carol'].includes(actor) ? await delegated(actor, who) : actor
    return auth.authorizer.authorize(build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId, payload, auth: tokens[who], actor: actorToken }), { publicKey: 'ab'.repeat(32) })
  }
  return { auth, tokens, ask, decisions, login, delegated }
}

test('actor: allowed only when both the app and the operator are', async (t) => {
  const { ask, decisions } = await setupActors(t)
  const reboot = (deviceId) => ({ deviceId, payload: { command: 'reboot' } })

  const ok = await ask('tuner', 'alice', ACTIONS.COMMAND_REQUEST, reboot('AM-101'))
  t.ok(ok.allowed)
  t.alike(ok.identity, { kind: 'serviceaccount', sub: 'app:tuner' })
  t.alike(ok.actor, { kind: 'user', sub: 'alice' })
  t.alike([decisions.at(-1).actorSub, decisions.at(-1).actorRoles], ['alice', ['tuner']], 'the decision names the operator')

  const bob = await ask('tuner', 'bob', ACTIONS.COMMAND_REQUEST, reboot('AM-001'))
  t.absent(bob.allowed, 'the app may, the operator may not')
  t.is(bob.error, 'ERR_KERNEL_ACTION_FORBIDDEN: bob (via app:tuner) may not write devices miner/antminer/antminer-a/AM-001')
  t.is(decisions.at(-1).actorSub, 'bob')

  const app = await ask('sentinel', 'alice', ACTIONS.COMMAND_REQUEST, reboot('AM-001'))
  t.absent(app.allowed, 'the operator may, the app may not')
  t.is(app.error, 'ERR_KERNEL_ACTION_FORBIDDEN: app:sentinel may not write devices miner/antminer/antminer-a/AM-001')

  t.ok((await ask('sentinel', 'bob', ACTIONS.TELEMETRY_PULL, { deviceId: 'AM-002' })).allowed)
  t.absent((await ask('sentinel', 'bob', ACTIONS.TELEMETRY_PULL, { deviceId: 'AM-101' })).allowed)

  t.ok((await ask('tuner', 'bob', ACTIONS.DEVICE_QUERY, { payload: {} })).allowed, 'a scoped operator may query')
  const carol = await ask('tuner', 'carol', ACTIONS.DEVICE_QUERY, { payload: {} })
  t.is(carol.error, 'ERR_KERNEL_ACTION_FORBIDDEN: carol (via app:tuner) may not read devices', 'an operator with no device read rule')
})

test('actor: only a current user token from this issuer, delegated to the calling app', async (t) => {
  const { auth, tokens, ask, delegated } = await setupActors(t)
  const pull = { deviceId: 'AM-001' }

  t.is((await ask('tuner', tokens.alice, ACTIONS.STATE_PULL, pull)).error, 'ERR_KERNEL_ACTOR_INVALID: ERR_IDENTITY_TOKEN_CLAIMS', 'the operator\'s own access token is refused')
  t.is((await ask('tuner', await delegated('alice', 'sentinel'), ACTIONS.STATE_PULL, pull)).error, 'ERR_KERNEL_ACTOR_INVALID: ERR_IDENTITY_TOKEN_BINDING', 'a token delegated to another app is refused')
  const aliceForTuner = await delegated('alice', 'tuner')
  t.is((await auth.authorizer.authorize(build({ action: ACTIONS.STATE_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'AM-001', auth: aliceForTuner }), { publicKey: 'ab'.repeat(32) })).error,
    'ERR_KERNEL_TOKEN_INVALID: ERR_IDENTITY_TOKEN_BINDING', 'a delegated token is never a caller\'s own token')

  t.is((await ask('tuner', tokens.sentinel, ACTIONS.STATE_PULL, pull)).error, 'ERR_KERNEL_ACTOR_INVALID: ERR_IDENTITY_TOKEN_CLAIMS', 'a service account is no operator')
  const assertion = createAssertion({ name: auth.credential.name, privateKey: auth.credential.privateKey })
  const bound = (await auth.identity.token({ assertion, cnf: 'ab'.repeat(32) })).accessToken
  t.ok((await ask('tuner', bound, ACTIONS.STATE_PULL, pull)).error.startsWith('ERR_KERNEL_ACTOR_INVALID'), 'nor is a bound token')
  t.ok((await ask('tuner', 'x.y.z', ACTIONS.STATE_PULL, pull)).error.startsWith('ERR_KERNEL_ACTOR_INVALID'))

  t.ok((await ask('tuner', aliceForTuner, ACTIONS.STATE_PULL, pull)).allowed)
  await auth.identity.upsertUser({ name: 'alice', password: 'a-brand-new-password' })
  t.is((await ask('tuner', aliceForTuner, ACTIONS.STATE_PULL, pull)).error, 'ERR_KERNEL_ACTOR_INVALID: ERR_IDENTITY_TOKEN_REVOKED', 'revoked with the password change')

  const alone = await auth.authorizer.authorize(build({ action: ACTIONS.STATE_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'AM-001', actor: tokens.bob }), { publicKey: 'ab'.repeat(32) })
  t.ok(alone.error.startsWith('ERR_KERNEL_TOKEN_REQUIRED'), 'an operator token is never enough on its own')
})

test('actor: device writes for action pushes need both', async (t) => {
  const { auth } = await setupActors(t)
  const tuner = { kind: 'serviceaccount', sub: 'app:tuner' }
  t.ok(auth.authorizer.canWriteDevice(tuner, 'AM-001', { kind: 'user', sub: 'alice' }))
  t.absent(auth.authorizer.canWriteDevice(tuner, 'AM-001', { kind: 'user', sub: 'bob' }))
  t.absent(auth.authorizer.canWriteDevice({ kind: 'serviceaccount', sub: 'app:sentinel' }, 'AM-001', { kind: 'user', sub: 'alice' }))
})

// An app serving an agent's MCP call: the agent's service account rides as
// `account`. Spec.rbac binds it to no device rule (only app routes), and it
// is recorded, never evaluated.
async function setupAccounts (t) {
  const ctx = await setupActors(t)
  const agent = generateCredential()
  await ctx.auth.identity.upsertServiceAccount({ name: 'operator-agent', publicKey: agent.publicKey })
  const credential = { name: 'operator-agent', privateKey: agent.privateKeyPem }
  ctx.tokens.agent = await mintToken(ctx.auth.identity, credential)
  // The operator's token reaches an app delegated to it (auth.delegate), never raw:
  // 0.15 made that a requirement, so the fixture has to mint what a Gateway forwards.
  // A service account's is delegated the same way (1.0), so a named account is
  // handed to the asking app too; any other value is sent as given.
  const delegate = async (token, who) => (await ctx.auth.identity.delegate({ token, to: `app:${who}` })).accessToken
  const askFor = async (who, account, action, { deviceId, payload, actor } = {}) => {
    const actorToken = actor ? await delegate(ctx.tokens[actor], who) : undefined
    const accountToken = ctx.tokens[account] ? await delegate(ctx.tokens[account], who) : account
    return ctx.auth.authorizer.authorize(build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId, payload, auth: ctx.tokens[who], account: accountToken, actor: actorToken }), { publicKey: 'ab'.repeat(32) })
  }
  return { ...ctx, credential, askFor, delegate }
}

test('account: verified and named, never evaluated; the app alone is authorized', async (t) => {
  const { askFor, decisions } = await setupAccounts(t)
  const reboot = (deviceId) => ({ deviceId, payload: { command: 'reboot' } })

  const ok = await askFor('tuner', 'agent', ACTIONS.COMMAND_REQUEST, reboot('AM-101'))
  t.ok(ok.allowed, 'an account with no device rule passes when the app may')
  t.alike(ok.identity, { kind: 'serviceaccount', sub: 'app:tuner' })
  t.absent('actor' in ok, 'never an actor')
  t.alike([decisions.at(-1).accountSub, decisions.at(-1).accountRoles, decisions.at(-1).roles], ['operator-agent', [], ['tuner']])

  const refused = await askFor('sentinel', 'agent', ACTIONS.COMMAND_REQUEST, reboot('AM-001'))
  t.is(refused.error, 'ERR_KERNEL_ACTION_FORBIDDEN: app:sentinel may not write devices miner/antminer/antminer-a/AM-001', 'the app is refused as itself')
  t.alike([decisions.at(-1).accountSub, decisions.at(-1).accountRoles], ['operator-agent', []], 'a refusal names the account too')

  t.ok((await askFor('tuner', 'sentinel', ACTIONS.COMMAND_REQUEST, reboot('AM-101'))).allowed)
  t.alike([decisions.at(-1).accountSub, decisions.at(-1).accountRoles.length > 0], ['app:sentinel', true], 'an account bound to roles reports them')
})

test('account: read only on a command request, so a read outlives the account token', async (t) => {
  const { askFor, decisions } = await setupAccounts(t)
  for (const account of ['agent', 'alice', 'x.y.z']) {
    t.ok((await askFor('sentinel', account, ACTIONS.TELEMETRY_PULL, { deviceId: 'AM-002' })).allowed, account)
    t.absent('accountSub' in decisions.at(-1), 'and names no account')
  }
  t.ok((await askFor('sentinel', 'agent', ACTIONS.TELEMETRY_PULL, { deviceId: 'AM-002', actor: 'alice' })).allowed, 'nor is it refused beside an actor')
  t.is(decisions.at(-1).actorSub, 'alice')
})

test('account: only a current, unbound service account token from this issuer, delegated to the caller, never beside an actor', async (t) => {
  const { auth, tokens, askFor, credential, delegate } = await setupAccounts(t)
  const pull = { deviceId: 'AM-001', payload: { command: 'reboot' } }

  t.is((await askFor('tuner', tokens.agent, ACTIONS.COMMAND_REQUEST, pull)).error, 'ERR_KERNEL_ACCOUNT_INVALID: ERR_IDENTITY_TOKEN_CLAIMS', 'the account\'s own access token is refused: it never reaches an app')
  const toSentinel = await delegate(tokens.agent, 'sentinel')
  t.is((await askFor('tuner', toSentinel, ACTIONS.COMMAND_REQUEST, pull)).error, 'ERR_KERNEL_ACCOUNT_INVALID: ERR_IDENTITY_TOKEN_BINDING', 'nor one handed to another app')

  t.is((await askFor('tuner', 'alice', ACTIONS.COMMAND_REQUEST, pull)).error, 'ERR_KERNEL_ACCOUNT_INVALID: ERR_IDENTITY_TOKEN_CLAIMS', 'a user is no account')
  const assertion = createAssertion({ name: credential.name, privateKey: credential.privateKey })
  const bound = (await auth.identity.token({ assertion, cnf: 'ab'.repeat(32) })).accessToken
  t.ok((await askFor('tuner', bound, ACTIONS.COMMAND_REQUEST, pull)).error.startsWith('ERR_KERNEL_ACCOUNT_INVALID'), 'nor is a bound token, even to the caller\'s own key')
  t.ok((await askFor('tuner', 'x.y.z', ACTIONS.COMMAND_REQUEST, pull)).error.startsWith('ERR_KERNEL_ACCOUNT_INVALID'))

  // Issued two hours ago: the assertion and the issuer both read the shifted clock.
  const realNow = Date.now
  const issuerNow = auth.identity.now
  Date.now = auth.identity.now = () => realNow() - 2 * 3600 * 1000
  const stale = await mintToken(auth.identity, credential).finally(() => { Date.now = realNow; auth.identity.now = issuerNow })
  t.is((await askFor('tuner', stale, ACTIONS.COMMAND_REQUEST, pull)).error, 'ERR_KERNEL_ACCOUNT_INVALID: ERR_IDENTITY_TOKEN_EXPIRED')

  const both = await askFor('tuner', 'agent', ACTIONS.COMMAND_REQUEST, { ...pull, actor: 'alice' })
  t.is(both.error, 'ERR_KERNEL_ACCOUNT_INVALID: actor and account together', 'one request is served for one identity')

  const alone = await auth.authorizer.authorize(build({ action: ACTIONS.STATE_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'AM-001', account: tokens.agent }), { publicKey: 'ab'.repeat(32) })
  t.ok(alone.error.startsWith('ERR_KERNEL_TOKEN_REQUIRED'), 'an account token is never enough on its own')

  const handed = await delegate(tokens.agent, 'tuner')
  await auth.identity.upsertServiceAccount({ name: 'operator-agent', publicKey: generateCredential().publicKey })
  t.is((await askFor('tuner', handed, ACTIONS.COMMAND_REQUEST, pull)).error, 'ERR_KERNEL_ACCOUNT_INVALID: ERR_IDENTITY_TOKEN_REVOKED', 'revoked with the key change')
})
