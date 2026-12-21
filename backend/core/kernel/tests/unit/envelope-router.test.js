'use strict'

const test = require('brittle')
const { ACTIONS, MESSAGE_TYPES } = require('../../lib/protocol/actions')
const { build } = require('../../lib/protocol/envelope')
const { routeEnvelope } = require('../../lib/transport/envelope-router')
const { fakeAuthorizer } = require('../helpers/fake-authorizer')

function createDeps (actionManagerOverrides = {}) {
  const calls = { push: [], vote: [], query: [], cancel: [] }
  const actionManager = {
    pushAction: async (payload) => {
      calls.push.push(payload)
      return { id: 123, data: { id: 123 }, errors: [] }
    },
    pushActionsBatch: async (payload) => {
      calls.push.push(payload)
      return [{ id: 124 }]
    },
    getAction: async (payload) => ({ id: payload.id, type: payload.type }),
    getActionsBatch: async (payload) => [{ id: payload.ids[0], type: 'voting' }],
    queryActions: async (payload) => {
      calls.query.push(payload)
      return { voting: [] }
    },
    voteAction: async (payload) => {
      calls.vote.push(payload)
      return 1
    },
    cancelActionsBatch: async (payload) => {
      calls.cancel.push(payload)
      return ['cancelled']
    },
    ...actionManagerOverrides
  }

  calls.logged = []
  return {
    calls,
    deps: {
      dispatcher: {
        dispatch: async () => ({ status: 'QUEUED' }),
        recordAttempt: async (envelope, requester, result) => { calls.logged.push({ envelope, requester, result }) },
        splitBatch: (envelope) => envelope.payload.deviceIds.map((deviceId) => ({ ...envelope, action: ACTIONS.COMMAND_REQUEST, deviceId })),
        getLog: async (query) => ({ entries: [{ query }] })
      },
      telemetryCollector: { pull: async () => ({}), pullState: async () => ({}) },
      registry: {
        listWorkers: () => [{ workerId: 'w-1' }],
        getCapabilities: () => ({ commands: [] }),
        terminate: async () => {}
      },
      deviceMetadata: {
        schemaOf: () => null,
        delete: async () => {}
      },
      actionManager
    }
  }
}

test('envelope router - routes action.push to action manager', async (t) => {
  const { calls, deps } = createDeps()
  const envelope = build({
    action: ACTIONS.ACTION_PUSH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: {
      query: { id: 'dev-1' },
      action: 'reboot',
      params: [],
      voter: 'user@example.com'
    }
  })

  const result = await routeEnvelope(envelope, deps)
  t.is(calls.push.length, 1)
  t.is(calls.push[0].action, 'reboot')
  t.is(result.id, 123)
})

test('envelope router - routes all action lifecycle envelopes', async (t) => {
  const { calls, deps } = createDeps()

  await routeEnvelope(build({
    action: ACTIONS.ACTION_PUSH_BATCH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { batchActionsPayload: [], voter: 'user@example.com' }
  }), deps)
  t.is(calls.push.length, 1)

  const getRes = await routeEnvelope(build({
    action: ACTIONS.ACTION_GET,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { id: 7, type: 'voting' }
  }), deps)
  t.is(getRes.id, 7)

  const batchRes = await routeEnvelope(build({
    action: ACTIONS.ACTION_GET_BATCH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { ids: [8] }
  }), deps)
  t.is(batchRes[0].id, 8)

  await routeEnvelope(build({
    action: ACTIONS.ACTION_QUERY,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { queries: [{ type: 'voting' }] }
  }), deps)
  t.is(calls.query.length, 1)

  const voteRes = await routeEnvelope(build({
    action: ACTIONS.ACTION_VOTE,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { id: 9, voter: 'user@example.com', approve: true }
  }), deps)
  t.is(voteRes, 1)
  t.is(calls.vote[0].id, 9)

  const cancelRes = await routeEnvelope(build({
    action: ACTIONS.ACTION_CANCEL_BATCH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { ids: [10], voter: 'user@example.com' }
  }), deps)
  t.alike(cancelRes, ['cancelled'])
})

test('envelope router - still routes worker and command envelopes', async (t) => {
  const { deps } = createDeps()
  let terminated = null
  deps.registry.terminate = async (workerId) => { terminated = workerId }
  let forgotten = null
  deps.deviceMetadata.delete = async (workerId) => { forgotten = workerId }

  const workers = await routeEnvelope(build({
    action: ACTIONS.WORKER_LIST,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway'
  }), deps)
  t.is(workers.workers.length, 1)

  const terminateRes = await routeEnvelope(build({
    action: ACTIONS.WORKER_TERMINATE,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { workerId: 'w-1' }
  }), deps)
  t.is(terminated, 'w-1')
  t.is(forgotten, 'w-1', 'its device metadata goes with it')
  t.is(terminateRes.status, 'TERMINATED')
})

const CALLER_KEY = 'ab'.repeat(32)

test('envelope router - rejects a payload that fails its schema (validateFull)', async (t) => {
  const { calls, deps } = createDeps()
  const res = await routeEnvelope(build({
    action: ACTIONS.ACTION_PUSH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { action: 'reboot', voter: 'u', params: [] }
  }), deps)
  t.is(res.error, 'ERR_PAYLOAD_QUERY_REQUIRED')
  t.is(calls.push.length, 0, 'action manager never reached')
})

test('envelope router - rejects oversized arrays', async (t) => {
  const { deps } = createDeps()
  const res = await routeEnvelope(build({
    action: ACTIONS.ACTION_GET_BATCH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: { ids: new Array(5000).fill(1) }
  }), deps)
  t.ok(/ERR_PAYLOAD_IDS_TOO_MANY/.test(res.error))
})

test('envelope router - a batch needs a command and distinct devices', async (t) => {
  const { deps } = createDeps()
  const send = (payload) => routeEnvelope(build({ action: ACTIONS.COMMAND_REQUEST_BATCH, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', payload }), deps)
  t.is((await send({ deviceIds: ['d1'] })).error, 'ERR_PAYLOAD_COMMAND_REQUIRED')
  t.is((await send({ command: 'reboot', deviceIds: [] })).error, 'ERR_PAYLOAD_DEVICE_IDS_REQUIRED')
  t.is((await send({ command: 'reboot', deviceIds: ['d1', ''] })).error, 'ERR_PAYLOAD_DEVICE_ID_INVALID at index 1')
  t.is((await send({ command: 'reboot', deviceIds: ['d1', 'd1'] })).error, 'ERR_PAYLOAD_DEVICE_ID_DUPLICATE at index 1', 'a device listed twice would get it twice')
  t.ok(/ERR_PAYLOAD_DEVICE_IDS_TOO_MANY/.test((await send({ command: 'reboot', deviceIds: Array.from({ length: 1001 }, (_, i) => `d${i}`) })).error))
  const status = (payload) => routeEnvelope(build({ action: ACTIONS.COMMAND_STATUS_BATCH, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', payload }), deps)
  t.is((await status({})).error, 'ERR_PAYLOAD_COMMAND_IDS_REQUIRED')
  t.is((await status({ commandIds: [] })).error, 'ERR_PAYLOAD_COMMAND_IDS_REQUIRED', 'an empty list would answer settled: true')
})

test('envelope router - a caller is authorized per request; a denial never reaches the module', async (t) => {
  const { calls, deps } = createDeps()
  deps.authorizer = fakeAuthorizer({ allow: (a) => a === ACTIONS.WORKER_LIST })
  const caller = { publicKey: CALLER_KEY }

  const list = await routeEnvelope(build({ action: ACTIONS.WORKER_LIST, type: MESSAGE_TYPES.REQUEST, sender: 'x' }), deps, caller)
  t.is(list.workers.length, 1, 'allowed')

  const cmd = await routeEnvelope(build({
    action: ACTIONS.COMMAND_REQUEST, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'd', payload: { command: 'reboot' }
  }), deps, caller)
  t.ok(/ERR_KERNEL_ACTION_FORBIDDEN/.test(cmd.error))
  t.is(calls.logged.length, 1, 'the refused command is logged')
  t.alike(calls.logged[0].requester, { requesterId: 'app:test', roles: ['test'] })
  t.is(calls.logged[0].result.error, cmd.error)

  const vote = await routeEnvelope(build({
    action: ACTIONS.ACTION_VOTE, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { id: 1, voter: 'v', approve: true }
  }), deps, caller)
  t.ok(/ERR_KERNEL_ACTION_FORBIDDEN/.test(vote.error))
  t.is(calls.vote.length, 0)
  t.alike(deps.authorizer.calls.map((c) => c.caller), [CALLER_KEY, CALLER_KEY, CALLER_KEY], 'each request checked')
})

test('envelope router - worker.list hands a worker RPC key only to callers that may read that worker', async (t) => {
  const { deps } = createDeps()
  deps.registry.listWorkers = () => [{ workerId: 'w-1', rpcKey: 'aa', deviceFamily: 'miner', brand: 'Avalon' }, { workerId: 'w-2', rpcKey: 'bb', deviceFamily: 'miner', brand: 'Antminer' }]
  const asked = []
  deps.authorizer = fakeAuthorizer({ canRead: (workerId, actor) => { asked.push([workerId, actor && actor.sub]); return workerId === 'w-1' } })
  const list = (extra, caller = { publicKey: CALLER_KEY }) => routeEnvelope(build({ action: ACTIONS.WORKER_LIST, type: MESSAGE_TYPES.REQUEST, sender: 'x', ...extra }), deps, caller)

  t.alike((await list()).workers, [
    { workerId: 'w-1', rpcKey: 'aa', deviceFamily: 'miner', brand: 'Avalon' },
    { workerId: 'w-2', deviceFamily: 'miner', brand: 'Antminer' }
  ], 'deviceFamily and brand go to every lister; only the key is gated')
  await list({ actor: 'alice' })
  t.alike(asked.slice(2), [['w-1', 'alice'], ['w-2', 'alice']], 'the operator is checked too')
  t.alike((await list({}, null)).workers.map((w) => w.rpcKey), ['aa', 'bb'], 'in-process callers keep every key')
  deps.deviceMetadata.schemaOf = (workerId) => workerId === 'w-2' ? { container: { type: 'string' } } : null
  t.alike((await list({}, null)).workers.map((w) => w.metadataSchema), [undefined, { container: { type: 'string' } }], 'the schema a worker declared')
})

test('envelope router - device.query answers only with devices the caller may read', async (t) => {
  const { WorkerRegistry } = require('../../lib/modules/worker-registry')
  const { DeviceMetadataStore } = require('../../lib/modules/device-metadata/store')
  const store = { async put () {}, async del () {} }
  const registry = new WorkerRegistry({ store, capabilityStore: store })
  await registry.register({ workerId: 'w-1', deviceIds: ['m1', 'm2', 'm3'], rpcKey: 'aa', channel: null })
  const deviceMetadata = new DeviceMetadataStore({ store, registry })
  await deviceMetadata.set('w-1', {
    metadataSchema: { container: { type: 'string' } },
    metadata: { m1: { container: 'c1' }, m2: { container: 'c1' }, m3: { container: 'c2' } }
  })
  const { deps } = createDeps()
  deps.registry = registry
  deps.deviceMetadata = deviceMetadata
  const asked = []
  deps.authorizer = fakeAuthorizer({ canReadDevice: (deviceId, actor) => { asked.push([deviceId, actor && actor.sub]); return deviceId !== 'm2' } })
  const query = (payload, extra, caller = { publicKey: CALLER_KEY }) =>
    routeEnvelope(build({ action: ACTIONS.DEVICE_QUERY, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload, ...extra }), deps, caller)

  const res = await query({ query: { 'metadata.container': 'c1' } })
  t.alike(res.devices, [{ deviceId: 'm1', workerId: 'w-1', metadata: { container: 'c1' } }], 'm2 is left out, not refused')
  await query({}, { actor: 'alice' })
  t.alike(asked.slice(3), [['m1', 'alice'], ['m2', 'alice'], ['m3', 'alice']], 'the operator is checked too')
  t.alike((await query({ fields: { deviceId: 1 } }, {}, null)).devices, [{ deviceId: 'm1' }, { deviceId: 'm2' }, { deviceId: 'm3' }], 'in-process callers read every device')

  t.ok((await query({ query: { $where: 'true' } })).error.startsWith('ERR_QUERY_INVALID'), 'an unsafe operator is an error reply')
  t.is((await query({ query: [] })).error, 'ERR_PAYLOAD_QUERY_INVALID')
})

test('envelope router - a caller with no authorizer is refused', async (t) => {
  const { deps } = createDeps()
  const res = await routeEnvelope(build({ action: ACTIONS.WORKER_LIST, type: MESSAGE_TYPES.REQUEST, sender: 'x' }), deps, { publicKey: CALLER_KEY })
  t.is(res.error, 'ERR_KERNEL_NO_AUTHORIZER')
})

test('envelope router - a caller votes and requests as its token identity', async (t) => {
  const { calls, deps } = createDeps()
  let dispatchOpts = null
  deps.dispatcher.dispatch = async (_env, opts) => { dispatchOpts = opts; return { status: 'QUEUED' } }
  deps.authorizer = fakeAuthorizer({ sub: 'app:ops-center', roles: ['operator'] })
  const caller = { publicKey: CALLER_KEY }

  await routeEnvelope(build({
    action: ACTIONS.ACTION_VOTE, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { id: 1, voter: 'someone-else', approve: true }
  }), deps, caller)
  t.is(calls.vote[0].voter, 'app:ops-center', 'self-asserted voter replaced')

  await routeEnvelope(build({
    action: ACTIONS.COMMAND_REQUEST, type: MESSAGE_TYPES.REQUEST, sender: 'spoofed', deviceId: 'd', payload: { command: 'reboot' }
  }), deps, caller)
  t.is(dispatchOpts.requesterId, 'app:ops-center', 'requester is the token subject, not envelope.sender')
  t.alike(dispatchOpts.roles, ['operator'], 'and its spec.rbac roles go to the write-command log')
})

test('envelope router - an app acting for an operator requests and votes as the operator, via the app', async (t) => {
  const { calls, deps } = createDeps()
  let dispatchOpts = null
  deps.dispatcher.dispatch = async (_env, opts) => { dispatchOpts = opts; return { status: 'QUEUED' } }
  const writes = []
  deps.authorizer = fakeAuthorizer({ sub: 'app:ops-center', roles: ['app-ops-center'], delegate: true, canWrite: (deviceId, actor) => { writes.push([deviceId, actor && actor.sub]); return true } })
  const caller = { publicKey: CALLER_KEY }
  const req = (action, payload, deviceId) => build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId, payload, auth: 'app-token', actor: 'alice' })

  await routeEnvelope(req(ACTIONS.COMMAND_REQUEST, { command: 'reboot' }, 'd'), deps, caller)
  t.alike(dispatchOpts, { requesterId: 'alice', roles: ['operator'], via: { requesterId: 'app:ops-center', roles: ['app-ops-center'] } })

  await routeEnvelope(req(ACTIONS.ACTION_VOTE, { id: 1, voter: 'someone-else', approve: true }), deps, caller)
  t.is(calls.vote[0].voter, 'alice', 'the operator votes, even for an app that may delegate')

  deps.actionManager.pushAction = async (payload, opts) => { calls.push.push(payload); opts.canWrite('d-1'); return { id: 1 } }
  await routeEnvelope(req(ACTIONS.ACTION_PUSH, { query: { id: 'd-1' }, action: 'reboot', params: [], voter: 'v' }), deps, caller)
  t.is(calls.push[0].voter, 'alice')
  t.alike(writes, [['d-1', 'alice']], 'device writes are checked for the operator too')
})

test('envelope router - a refused command is logged as the operator, via the app', async (t) => {
  const { calls, deps } = createDeps()
  deps.authorizer = fakeAuthorizer({ allow: () => false })
  await routeEnvelope(build({
    action: ACTIONS.COMMAND_REQUEST, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'd', payload: { command: 'reboot' }, auth: 't', actor: 'bob'
  }), deps, { publicKey: CALLER_KEY })
  t.alike(calls.logged[0].requester, { requesterId: 'bob', roles: ['operator'], via: { requesterId: 'app:test', roles: ['test'] } })
})

test('envelope router - a refused batch is logged once per device', async (t) => {
  const { calls, deps } = createDeps()
  deps.authorizer = fakeAuthorizer({ allow: () => false })
  const res = await routeEnvelope(build({
    action: ACTIONS.COMMAND_REQUEST_BATCH, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { command: 'reboot', deviceIds: ['d1', 'd2'] }, auth: 't'
  }), deps, { publicKey: CALLER_KEY })
  t.ok(res.error)
  t.alike(calls.logged.map((l) => [l.envelope.action, l.envelope.deviceId]), [[ACTIONS.COMMAND_REQUEST, 'd1'], [ACTIONS.COMMAND_REQUEST, 'd2']])
})

test('envelope router - an app serving a service account logs the account via the app, and nothing else changes', async (t) => {
  const { calls, deps } = createDeps()
  const dispatched = []
  deps.dispatcher.dispatch = async (_env, opts) => { dispatched.push(opts); return { status: 'QUEUED' } }
  deps.dispatcher.dispatchBatch = async (_env, opts) => { dispatched.push(opts); return { status: 'QUEUED' } }
  const writes = []
  deps.authorizer = fakeAuthorizer({ sub: 'app:site', roles: ['app-site'], canWrite: (deviceId, actor) => { writes.push([deviceId, actor && actor.sub]); return true } })
  const caller = { publicKey: CALLER_KEY }
  const req = (action, payload, extra = {}) => build({ action, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload, auth: 'app-token', account: 'operator-agent', ...extra })
  const expected = { requesterId: 'operator-agent', roles: ['agent'], via: { requesterId: 'app:site', roles: ['app-site'] } }

  await routeEnvelope(req(ACTIONS.COMMAND_REQUEST, { command: 'reboot' }, { deviceId: 'd', approvedBy: 'ops@example.com' }), deps, caller)
  t.alike(dispatched[0], { ...expected, approvedBy: 'ops@example.com' })
  await routeEnvelope(req(ACTIONS.COMMAND_REQUEST_BATCH, { command: 'reboot', deviceIds: ['d1', 'd2'] }, { approvedBy: 'ops@example.com' }), deps, caller)
  t.alike(dispatched[1], { ...expected, approvedBy: 'ops@example.com' })
  await routeEnvelope(req(ACTIONS.COMMAND_REQUEST, { command: 'reboot' }, { deviceId: 'd' }), deps, caller)
  t.alike(dispatched[2], expected, 'no approver reported, none logged')

  await routeEnvelope(build({ action: ACTIONS.COMMAND_REQUEST, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'd', payload: { command: 'reboot' }, auth: 'app-token', approvedBy: 'ops@example.com' }), deps, caller)
  t.alike(dispatched[3], { requesterId: 'app:site', roles: ['app-site'] }, 'an approver without a verified account is dropped')

  await routeEnvelope(req(ACTIONS.ACTION_VOTE, { id: 1, voter: 'someone-else', approve: true }), deps, caller)
  t.is(calls.vote[0].voter, 'app:site', 'the app votes as itself, never as the account')
  deps.actionManager.pushAction = async (payload, opts) => { calls.push.push(payload); opts.canWrite('d-1'); return { id: 1 } }
  await routeEnvelope(req(ACTIONS.ACTION_PUSH, { query: { id: 'd-1' }, action: 'reboot', params: [], voter: 'v' }), deps, caller)
  t.is(calls.push[0].voter, 'app:site')
  t.alike(writes, [['d-1', null]], 'device writes are checked for the app alone')

  const applied = []
  deps.rbac = { async apply (rbac, meta) { applied.push(meta); return { changed: false, record: { version: 'v1', appliedAt: 'now' } } } }
  await routeEnvelope(req(ACTIONS.RBAC_APPLY, { rbac: { roles: [] } }), deps, caller)
  t.alike(applied, [{ source: 'apply', by: 'app:site' }], 'a policy change is the app\'s, never the account\'s')
})

test('envelope router - refused single and batch commands are logged as the account, via the app, with its approver', async (t) => {
  const { calls, deps } = createDeps()
  deps.authorizer = fakeAuthorizer({ allow: () => false })
  const caller = { publicKey: CALLER_KEY }
  const extra = { auth: 't', account: 'operator-agent', approvedBy: 'ops@example.com' }
  await routeEnvelope(build({ action: ACTIONS.COMMAND_REQUEST, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'd', payload: { command: 'reboot' }, ...extra }), deps, caller)
  await routeEnvelope(build({ action: ACTIONS.COMMAND_REQUEST_BATCH, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { command: 'reboot', deviceIds: ['d1', 'd2'] }, ...extra }), deps, caller)
  const requester = { requesterId: 'operator-agent', roles: ['agent'], via: { requesterId: 'app:test', roles: ['test'] }, approvedBy: 'ops@example.com' }
  t.alike(calls.logged.map((l) => [l.envelope.deviceId, l.requester]), [['d', requester], ['d1', requester], ['d2', requester]])
})

test('envelope router - command.log needs commands: read', async (t) => {
  const { deps } = createDeps()
  const req = build({ action: ACTIONS.COMMAND_LOG, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { limit: 5 } })
  deps.authorizer = fakeAuthorizer({ allow: (a) => a !== ACTIONS.COMMAND_LOG })
  t.ok(/ERR_KERNEL_ACTION_FORBIDDEN/.test((await routeEnvelope(req, deps, { publicKey: CALLER_KEY })).error))
  deps.authorizer = fakeAuthorizer()
  t.alike(await routeEnvelope(req, deps, { publicKey: CALLER_KEY }), { entries: [{ query: { limit: 5 } }] })
  const bad = build({ action: ACTIONS.COMMAND_LOG, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { limit: 0 } })
  t.ok(/ERR_PAYLOAD_LIMIT_INVALID/.test((await routeEnvelope(bad, deps)).error))
})

test('envelope router - a caller granted actions: delegate keeps the payload voter', async (t) => {
  const { calls, deps } = createDeps()
  deps.authorizer = fakeAuthorizer({ delegate: true })
  await routeEnvelope(build({
    action: ACTIONS.ACTION_VOTE, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', payload: { id: 1, voter: 'user@example.com', approve: true }
  }), deps, { publicKey: CALLER_KEY })
  t.is(calls.vote[0].voter, 'user@example.com')
})

test('envelope router - action pushes carry the caller device rule', async (t) => {
  const { deps } = createDeps()
  let seen = null
  deps.actionManager.pushAction = async (payload, opts) => { seen = opts; return { id: 1 } }
  deps.authorizer = fakeAuthorizer({ canWrite: (d) => d === 'ok' })
  await routeEnvelope(build({
    action: ACTIONS.ACTION_PUSH, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { query: { id: 'dev-1' }, action: 'reboot', params: [], voter: 'v' }
  }), deps, { publicKey: CALLER_KEY })
  t.ok(seen, 'pushAction got the options')
  t.ok(seen.canWrite('ok'))
  t.absent(seen.canWrite('other'))
})

test('envelope router - votes carry the caller device rule', async (t) => {
  const { deps } = createDeps()
  let seen = null
  deps.actionManager.voteAction = async (payload, opts) => { seen = opts; return 1 }
  deps.authorizer = fakeAuthorizer({ canWrite: (d) => d === 'ok' })
  await routeEnvelope(build({
    action: ACTIONS.ACTION_VOTE, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { id: 1, voter: 'v', approve: true }
  }), deps, { publicKey: CALLER_KEY })
  t.ok(seen && seen.canWrite('ok'), 'voteAction got the voter device rule')
  t.absent(seen.canWrite('other'))
})

test('envelope router - a worker-level telemetry.pull fans out through pullWorkers', async (t) => {
  const { deps } = createDeps()
  const seen = { pull: [], pullWorkers: [] }
  deps.telemetryCollector = {
    pull: async (deviceId, query) => { seen.pull.push({ deviceId, query }); return { device: true } },
    pullWorkers: async (query) => { seen.pullWorkers.push(query); return { devices: {}, snapshotTs: null } }
  }
  const query = { type: 'snapshot', workers: ['w-1', 'w-2'] }

  const fleet = await routeEnvelope(build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { query } }), deps)
  t.alike(fleet, { devices: {}, snapshotTs: null })
  t.alike(seen.pullWorkers, [query])
  t.is(seen.pull.length, 0, 'no device pull for a worker-level read')

  const device = await routeEnvelope(build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', deviceId: 'dev-1', payload: { query } }), deps)
  t.alike(device, { device: true })
  t.alike(seen.pull, [{ deviceId: 'dev-1', query }])
  t.is(seen.pullWorkers.length, 1, 'a deviceId keeps the device pull even with workers listed')

  await routeEnvelope(build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { query: { type: 'snapshot' } } }), deps)
  t.alike(seen.pullWorkers[1], { type: 'snapshot' }, 'a snapshot without workers still reaches pullWorkers, which refuses it')

  await routeEnvelope(build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { query: { type: 'list', workers: ['w-1'] } } }), deps)
  t.alike(seen.pullWorkers[2], { type: 'list', workers: ['w-1'] }, 'any type naming workers fans out')

  await routeEnvelope(build({ action: ACTIONS.TELEMETRY_PULL, type: MESSAGE_TYPES.REQUEST, sender: 'x', payload: { query: { type: 'list' } } }), deps)
  t.is(seen.pullWorkers.length, 3, 'a device query type without workers stays a device pull')
  t.alike(seen.pull[1], { deviceId: null, query: { type: 'list' } })
})
