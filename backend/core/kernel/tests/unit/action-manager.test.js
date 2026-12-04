'use strict'

const test = require('brittle')
const path = require('path')
const fs = require('fs')
const os = require('os')
const { ACTIONS, MESSAGE_TYPES } = require('../../lib/protocol/actions')
const { build, validateFull } = require('../../lib/protocol/envelope')
const { ActionManager } = require('../../lib/modules/action-manager')
const { ACTION_NEG_VOTES_THRESHOLD } = require('../../lib/modules/action-manager/constants')
const KernelManager = require('../../lib/kernel.manager')

function createTmpDir (t) {
  const tmpDir = path.join(os.tmpdir(), `mdk-kernel-action-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(path.join(tmpDir, 'config'), { recursive: true })
  fs.mkdirSync(path.join(tmpDir, 'store'), { recursive: true })
  t.teardown(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
  return tmpDir
}

function createManager (overrides = {}) {
  const pushed = []
  const actionApprover = {
    pushAction: async (data) => {
      pushed.push(data)
      return { id: 42, ...data }
    },
    getAction: async (type, id) => ({
      data: {
        id,
        type,
        payload: [[{ mode: 'high' }], { 'worker-1': { calls: [{ id: 'dev-1' }] } }, ['miner']]
      }
    }),
    voteAction: async () => {},
    cancelActionsBatch: async (req) => req.ids,
    query: async function * () {
      yield {
        id: 1,
        batchActionUID: '1000-batch-repair',
        payload: [[], { 'worker-1': { calls: [{ id: 'dev-1', tags: ['a'] }] } }, ['miner']]
      }
    },
    initDb: async () => {},
    initWrk: () => {},
    startInterval: () => {},
    ...overrides.actionApprover
  }
  const actionCaller = {
    getWriteCalls: async () => ({
      targets: {
        'worker-1': {
          reqVotes: 2,
          calls: [{ id: 'dev-1', tags: [] }]
        }
      },
      requiredPerms: ['miner']
    }),
    // ActionCaller.writeTargets for a device call: the call's own device.
    writeTargets: (action, workerId, call) => [call.id],
    ...overrides.actionCaller
  }

  const manager = new ActionManager({
    actionApprover,
    actionCaller,
    store: {},
    actionIntvlMs: 1000,
    ...overrides.managerOpts
  })

  return { manager, pushed, actionApprover, actionCaller }
}

test('action envelopes - validateFull accepts action.push payload', (t) => {
  const env = build({
    action: ACTIONS.ACTION_PUSH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway',
    payload: {
      query: { tags: { $in: ['miner'] } },
      action: 'reboot',
      params: [],
      voter: 'user@example.com'
    }
  })

  const result = validateFull(env)
  t.ok(result.valid, result.error)
})

test('action manager - pushAction returns errors when no write calls', async (t) => {
  const { manager } = createManager({
    actionCaller: {
      getWriteCalls: async () => ({
        targets: { 'worker-1': { reqVotes: 1, calls: [], error: 'ERR_NO_MATCH' } },
        requiredPerms: []
      })
    }
  })

  const result = await manager.pushAction({
    query: { id: 'dev-1' },
    action: 'reboot',
    params: [],
    voter: 'user@example.com'
  })

  t.is(result.id, null)
  t.ok(result.errors.some(e => e.includes('worker-1')))
  t.ok(result.errors.includes('ERR_KERNEL_ACTION_CALLS_EMPTY'))
})

test('action manager - pushAction submits action when calls exist', async (t) => {
  const { manager, pushed } = createManager()

  const result = await manager.pushAction({
    query: { id: 'dev-1' },
    action: 'reboot',
    params: [{ mode: 'high' }],
    voter: 'user@example.com',
    batchActionUID: 'batch-1'
  })

  t.is(result.id, 42)
  t.is(result.errors.length, 0)
  t.is(pushed[0].action, 'reboot')
  t.is(pushed[0].reqVotesPos, 2)
  t.is(pushed[0].batchActionUID, 'batch-1')
  t.alike(pushed[0].payload[2], ['miner'])
  t.ok(!('reqVotes' in pushed[0].payload[1]['worker-1']))
})

test('action manager - pushActionsBatch rejects invalid payload', async (t) => {
  const { manager } = createManager()
  await t.exception(
    () => manager.pushActionsBatch({ batchActionsPayload: null, voter: 'user@example.com' }),
    /ERR_PAYLOAD_INVALID/
  )
})

test('action manager - pushActionsBatch applies shared batch metadata', async (t) => {
  const { manager } = createManager()
  const results = await manager.pushActionsBatch({
    batchActionsPayload: [
      { query: { id: 'dev-1' }, action: 'reboot', params: [] },
      { query: { id: 'dev-2' }, action: 'reboot', params: [] }
    ],
    voter: 'user@example.com',
    batchActionUID: 'repair',
    suffix: 'site-a'
  })

  t.is(results.length, 2)
  t.ok(results[0].id)
})

test('action manager - getAction unpacks stored payload', async (t) => {
  const { manager } = createManager()
  const action = await manager.getAction({ id: 1, type: 'voting' })

  t.alike(action.params, [{ mode: 'high' }])
  t.alike(action.requiredPerms, ['miner'])
  t.ok(action.targets['worker-1'])
  t.ok(!action.payload)
})

test('action manager - getActionsBatch returns first matching lifecycle type', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      getAction: async (type, id) => {
        if (type === 'ready') throw new Error('not found')
        if (type === 'executing') {
          return { data: { id, type, payload: [[], {}, []] } }
        }
        return { data: { id, type, payload: [[], {}, []] } }
      }
    }
  })

  const results = await manager.getActionsBatch({ ids: [5, 6] })
  t.is(results.length, 2)
  t.is(results[0].type, 'voting')
  t.is(results[1].type, 'voting')
})

test('action manager - with a device rule, a vote is checked against the stored targets', async (t) => {
  const votes = []
  const { manager } = createManager({
    actionApprover: {
      getAction: async () => ({
        data: { payload: [[], { 'worker-1': { calls: [{ id: 'dev-1' }, { id: 'dev-2' }] } }, ['miner']] }
      }),
      voteAction: async (v) => { votes.push(v) }
    }
  })
  const req = { id: 1, voter: 'app:ops', approve: true }

  await t.exception(
    () => manager.voteAction(req, { canWrite: (id) => id === 'dev-1' }),
    /ERR_KERNEL_ACTION_FORBIDDEN: may not write dev-2/,
    'a device spec.rbac refuses blocks the vote'
  )
  t.is(votes.length, 0, 'the refused vote is not recorded')

  t.is(await manager.voteAction(req, { canWrite: () => true }), 1)
  t.is(votes.length, 1)
})

test('action manager - in-process push and vote are not checked', async (t) => {
  const votes = []
  const { manager, pushed } = createManager({
    actionApprover: {
      getAction: async () => ({
        data: { payload: [[], { 'worker-1': { calls: [{ id: 'dev-1' }] } }, ['miner']] }
      }),
      voteAction: async (v) => { votes.push(v) }
    }
  })

  const res = await manager.pushAction({ query: { id: 'dev-1' }, action: 'reboot', params: [], voter: 'v' })
  t.is(res.id, 42)
  t.is(pushed.length, 1)

  t.is(await manager.voteAction({ id: 1, voter: 'v', approve: true }), 1)
  t.is(votes.length, 1)
})

test('action manager - queryActions validates query list', async (t) => {
  const { manager } = createManager()

  await t.exception(
    () => manager.queryActions({ queries: 'bad' }),
    /ERR_QUERIES_INVALID/
  )
  await t.exception(
    () => manager.queryActions({ queries: [{}] }),
    /ERR_QUERIES_TYPE_INVALID/
  )
})

test('action manager - queryActions filters and strips call tags', async (t) => {
  const { manager } = createManager()
  const result = await manager.queryActions({
    queries: [{
      type: 'voting',
      query: { id: 1 },
      suffix: 'repair'
    }],
    suffix: 'repair'
  })

  t.ok(Array.isArray(result.voting))
  t.is(result.voting.length, 1)
  t.ok(!result.voting[0].payload)
  t.ok(!result.voting[0].targets['worker-1'].calls[0].tags)
})

test('action manager - cancelActionsBatch delegates to approver', async (t) => {
  const { manager } = createManager()
  const cancelled = await manager.cancelActionsBatch({
    ids: [1, 2],
    voter: 'user@example.com'
  })
  t.alike(cancelled, [1, 2])
})

test('action manager - start wires action approver dependencies', async (t) => {
  const store = { db: 'action-approver' }
  let initDbStore = null
  let initWrkProxy = null
  let intervalMs = null

  const { manager } = createManager({
    managerOpts: { store, actionIntvlMs: 15000 },
    actionApprover: {
      initDb: async (s) => { initDbStore = s },
      initWrk: (proxy) => { initWrkProxy = proxy },
      startInterval: (ms) => { intervalMs = ms }
    }
  })

  await manager.start()
  t.is(initDbStore, store)
  t.ok(initWrkProxy)
  t.is(typeof initWrkProxy.reboot, 'function')
  t.is(intervalMs, 15000)
})

test('kernel-manager - init creates action infrastructure', async (t) => {
  const tmpDir = createTmpDir(t)

  const kernel = new KernelManager({}, {
    storeDir: path.join(tmpDir, 'store'),
    root: tmpDir
  })

  await kernel.init()

  t.ok(kernel.actionCaller, 'action caller created')
  t.ok(kernel.actionApprover_0, 'action approver created')
  t.ok(kernel.actionManager, 'action manager created')

  await kernel.stop()
})

test('action manager - pushAction rejects when getWriteCalls returns no targets', async (t) => {
  const { manager, pushed } = createManager({
    actionCaller: {
      getWriteCalls: async () => ({ targets: {}, requiredPerms: [] })
    }
  })

  const result = await manager.pushAction({
    query: { id: 'missing' },
    action: 'reboot',
    params: [],
    voter: 'user@example.com'
  })

  t.is(result.id, null)
  t.ok(result.errors.includes('ERR_KERNEL_ACTION_CALLS_EMPTY'))
  t.is(pushed.length, 0, 'does not submit when no calls exist')
})

test('action manager - pushAction succeeds with partial worker failures', async (t) => {
  const { manager, pushed } = createManager({
    actionCaller: {
      getWriteCalls: async () => ({
        targets: {
          'worker-1': { reqVotes: 2, calls: [{ id: 'dev-1', tags: [] }] },
          'worker-2': { reqVotes: 1, calls: [], error: 'ERR_NO_MATCH' }
        },
        requiredPerms: ['miner']
      })
    }
  })

  const result = await manager.pushAction({
    query: { tags: { $in: ['rack-a'] } },
    action: 'reboot',
    params: [],
    voter: 'user@example.com'
  })

  t.is(result.id, 42, 'creates action when at least one worker has calls')
  t.ok(result.errors.some(e => e.includes('worker-2')), 'records per-worker empty-call errors')
  t.ok(!('reqVotes' in pushed[0].payload[1]['worker-1']), 'strips reqVotes from successful worker')
  t.ok(!('reqVotes' in pushed[0].payload[1]['worker-2']), 'strips reqVotes from failed worker')
})

test('action manager - pushAction uses highest reqVotes across workers', async (t) => {
  const { manager, pushed } = createManager({
    actionCaller: {
      getWriteCalls: async () => ({
        targets: {
          'worker-1': { reqVotes: 2, calls: [{ id: 'dev-1' }] },
          'worker-2': { reqVotes: 5, calls: [{ id: 'dev-2' }] }
        },
        requiredPerms: ['miner']
      })
    }
  })

  await manager.pushAction({
    query: { id: { $in: ['dev-1', 'dev-2'] } },
    action: 'reboot',
    params: [],
    voter: 'user@example.com'
  })

  t.is(pushed[0].reqVotesPos, 5, 'uses max reqVotes across workers')
  t.is(pushed[0].reqVotesNeg, ACTION_NEG_VOTES_THRESHOLD)
})

test('action manager - pushAction propagates getWriteCalls failures', async (t) => {
  const { manager } = createManager({
    actionCaller: {
      getWriteCalls: async () => { throw new Error('ERR_QUERY_INVALID') }
    }
  })

  await t.exception(
    () => manager.pushAction({
      query: null,
      action: 'reboot',
      params: [],
      voter: 'user@example.com'
    }),
    /ERR_QUERY_INVALID/
  )
})

test('action manager - pushAction propagates approver failures', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      pushAction: async () => { throw new Error('ERR_ACTION_STORE_FAILED') }
    }
  })

  await t.exception(
    () => manager.pushAction({
      query: { id: 'dev-1' },
      action: 'reboot',
      params: [],
      voter: 'user@example.com'
    }),
    /ERR_ACTION_STORE_FAILED/
  )
})

test('action manager - pushActionsBatch returns empty array for empty payload', async (t) => {
  const { manager } = createManager()
  const results = await manager.pushActionsBatch({
    batchActionsPayload: [],
    voter: 'user@example.com'
  })
  t.alike(results, [])
})

test('action manager - pushActionsBatch rejects non-array payload shapes', async (t) => {
  const { manager } = createManager()

  await t.exception(
    () => manager.pushActionsBatch({ batchActionsPayload: {}, voter: 'u' }),
    /ERR_PAYLOAD_INVALID/
  )
  await t.exception(
    () => manager.pushActionsBatch({ batchActionsPayload: 'bad', voter: 'u' }),
    /ERR_PAYLOAD_INVALID/
  )
})

test('action manager - pushActionsBatch returns mixed success and failure entries', async (t) => {
  let callCount = 0
  const { manager } = createManager({
    actionCaller: {
      getWriteCalls: async () => {
        callCount++
        if (callCount === 1) {
          return {
            targets: { 'worker-1': { reqVotes: 1, calls: [{ id: 'dev-1' }] } },
            requiredPerms: ['miner']
          }
        }
        return { targets: {}, requiredPerms: [] }
      }
    }
  })

  const results = await manager.pushActionsBatch({
    batchActionsPayload: [
      { query: { id: 'dev-1' }, action: 'reboot', params: [] },
      { query: { id: 'missing' }, action: 'reboot', params: [] }
    ],
    voter: 'user@example.com'
  })

  t.is(results.length, 2)
  t.ok(results[0].id, 'first entry succeeds')
  t.is(results[1].id, null, 'second entry fails without blocking batch')
  t.ok(results[1].errors.includes('ERR_KERNEL_ACTION_CALLS_EMPTY'))
})

test('action manager - pushActionsBatch omits batchActionUID when not provided', async (t) => {
  const { manager, pushed } = createManager()

  await manager.pushActionsBatch({
    batchActionsPayload: [{ query: { id: 'dev-1' }, action: 'reboot', params: [] }],
    voter: 'user@example.com'
  })

  t.is(pushed.length, 1)
  t.is(pushed[0].batchActionUID, undefined, 'does not invent batchActionUID')
})

test('action manager - getActionsBatch returns empty array for empty ids', async (t) => {
  const { manager } = createManager()
  const results = await manager.getActionsBatch({ ids: [] })
  t.alike(results, [])
})

test('action manager - getActionsBatch omits ids with no lifecycle match', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      getAction: async () => { throw new Error('ERR_ACTION_ID_NOT_FOUND') }
    }
  })

  const results = await manager.getActionsBatch({ ids: [99, 100] })
  t.alike(results, [], 'unknown ids are filtered out')
})

test('action manager - getActionsBatch returns only resolvable ids', async (t) => {
  let calls = 0
  const { manager } = createManager({
    actionApprover: {
      getAction: async (type, id) => {
        calls++
        if (id === 7) throw new Error('ERR_ACTION_ID_NOT_FOUND')
        return { data: { id, type, payload: [[], {}, ['miner']] } }
      }
    }
  })

  const results = await manager.getActionsBatch({ ids: [7, 8] })
  t.is(results.length, 1)
  t.is(results[0].action.id, 8)
  t.ok(calls >= 4, 'still probes lifecycle types for missing ids')
})

test('action manager - voteAction propagates missing action errors', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      getAction: async () => { throw new Error('ERR_ACTION_ID_NOT_FOUND') }
    }
  })

  await t.exception(async () => {
    await manager.voteAction({
      id: 999,
      voter: 'user@example.com',
      approve: true
    })
  }, /ERR_ACTION_ID_NOT_FOUND/)
})

test('action manager - queryActions accepts empty queries array', async (t) => {
  const { manager } = createManager()
  const result = await manager.queryActions({ queries: [] })
  t.alike(result, {})
})

test('action manager - queryActions rejects non-string query type', async (t) => {
  const { manager } = createManager()

  await t.exception(
    () => manager.queryActions({ queries: [{ type: 123 }] }),
    /ERR_QUERIES_TYPE_INVALID/
  )
  await t.exception(
    () => manager.queryActions({ queries: [{ type: '' }] }),
    /ERR_QUERIES_TYPE_INVALID/
  )
})

test('action manager - queryActions suffix filter excludes non-matching batches', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      query: async function * () {
        yield {
          id: 1,
          batchActionUID: '1000-repair-site-a',
          payload: [[], { 'worker-1': { calls: [{ id: 'dev-1', tags: ['x'] }] } }, ['miner']]
        }
        yield {
          id: 2,
          batchActionUID: '1000-repair-site-b',
          payload: [[], { 'worker-1': { calls: [{ id: 'dev-2', tags: ['y'] }] } }, ['miner']]
        }
      }
    }
  })

  const result = await manager.queryActions({
    queries: [{ type: 'voting', suffix: 'site-a' }],
    suffix: 'site-a'
  })

  t.is(result.voting.length, 1)
  t.is(result.voting[0].id, 1)
  t.ok(result.voting[0].batchActionUID.endsWith('site-a'))
})

test('action manager - queryActions mingo query excludes non-matching actions', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      query: async function * () {
        yield {
          id: 1,
          action: 'reboot',
          payload: [[], { 'worker-1': { calls: [{ id: 'dev-1' }] } }, ['miner']]
        }
        yield {
          id: 2,
          action: 'setPowerMode',
          payload: [[], { 'worker-1': { calls: [{ id: 'dev-2' }] } }, ['miner']]
        }
      }
    }
  })

  const result = await manager.queryActions({
    queries: [{
      type: 'voting',
      query: { action: 'reboot' }
    }]
  })

  t.is(result.voting.length, 1)
  t.is(result.voting[0].action, 'reboot')
})

test('action manager - queryActions groupBatch deduplicates shared batchActionUID', async (t) => {
  const batchTs = Date.now()
  const batchUid = `${batchTs}-repair-site-a`
  const otherBatchUid = `${batchTs}-repair-site-b`
  const payload = [[], { 'worker-1': { calls: [{ id: 'dev-1', tags: [] }] } }, ['miner']]
  const streamEntries = [
    { id: batchTs, batchActionUID: batchUid, payload },
    { id: batchTs + 1, batchActionUID: batchUid, payload },
    { id: batchTs + 2, batchActionUID: otherBatchUid, payload },
    { id: batchTs + 3, payload: [[], { 'worker-1': { calls: [{ id: 'dev-3' }] } }, ['miner']] }
  ]

  const cloneEntry = (entry) => ({
    ...entry,
    payload: [
      [...entry.payload[0]],
      JSON.parse(JSON.stringify(entry.payload[1])),
      [...entry.payload[2]]
    ]
  })

  const { manager } = createManager({
    actionApprover: {
      query: async function * (type, filter) {
        const source = filter && typeof filter === 'object' && 'gte' in filter
          ? streamEntries.filter(e => e.id >= filter.gte && e.id <= filter.lte)
          : streamEntries
        for (const entry of source) {
          yield cloneEntry(entry)
        }
      }
    }
  })

  const result = await manager.queryActions({
    queries: [{ type: 'ready' }],
    groupBatch: true
  })

  t.is(result.ready.length, 3, 'two grouped batches plus one standalone action')
  const grouped = result.ready.find(item => item.batchActionUID === batchUid)
  t.ok(grouped, 'grouped batch entry exists')
  t.ok(Array.isArray(grouped.actions), 'grouped batch includes nested actions')
  t.is(grouped.actions.length, 2, 'nested actions exclude unrelated batch members in time window')
  const otherGrouped = result.ready.find(item => item.batchActionUID === otherBatchUid)
  t.ok(otherGrouped, 'other batch in same time window is grouped separately')
  t.is(otherGrouped.actions.length, 1, 'other batch contains only its own member')
})

test('action manager - getAction propagates approver lookup failures', async (t) => {
  const { manager } = createManager({
    actionApprover: {
      getAction: async () => { throw new Error('ERR_ACTION_ID_NOT_FOUND') }
    }
  })

  await t.exception(
    () => manager.getAction({ id: 404, type: 'voting' }),
    /ERR_ACTION_ID_NOT_FOUND/
  )
})

test('action manager - get, get-batch and query redact secret params but keep the stored copy', async (t) => {
  const stored = [{ address: '10.0.0.1', password: 'admin', pools: [{ url: 'u', worker_password: 'x' }] }]
  const record = () => ({ id: 1, batchActionUID: '1000-b', payload: [stored, { 'worker-1': { calls: [{ id: 'dev-1', tags: [] }] } }, ['miner']] })
  const { manager } = createManager({
    actionApprover: {
      getAction: async () => ({ data: record() }),
      query: async function * () { yield record() }
    }
  })
  const expected = [{ address: '10.0.0.1', password: '[REDACTED]', pools: [{ url: 'u', worker_password: '[REDACTED]' }] }]

  t.alike((await manager.getAction({ id: 1, type: 'voting' })).params, expected, 'action.get')
  t.alike((await manager.getActionsBatch({ ids: [1] }))[0].action.params, expected, 'action.get-batch')
  const res = await manager.queryActions({ queries: [{ type: 'voting' }] })
  t.alike(res.voting[0].params, expected, 'action.query')
  t.is(stored[0].password, 'admin', 'stored params untouched')

  const probe = await manager.queryActions({ queries: [{ type: 'voting', query: { 'params.password': 'admin' } }] })
  t.is(probe.voting.length, 0, 'query filters cannot probe secret values')
})

test('action manager - a push reaching a device the caller may not write is refused whole', async (t) => {
  const { manager, pushed } = createManager({
    actionCaller: {
      getWriteCalls: async () => ({
        targets: { 'worker-1': { reqVotes: 1, calls: [{ id: 'dev-1' }, { id: 'dev-2' }] } },
        requiredPerms: []
      })
    }
  })
  const req = { query: {}, action: 'reboot', params: [], voter: 'v' }
  const refused = await manager.pushAction(req, { canWrite: (id) => id === 'dev-1' })
  t.alike(refused, { id: null, errors: ['ERR_KERNEL_ACTION_FORBIDDEN: may not write dev-2'] })
  t.is(pushed.length, 0)

  const ok = await manager.pushAction(req, { canWrite: () => true })
  t.is(ok.id, 42)
  const batch = await manager.pushActionsBatch({ batchActionsPayload: [req], voter: 'v' }, { canWrite: () => false })
  t.is(batch[0].id, null, 'the rule carries into batches')
})

// ─── Rack actions: authorized against the Worker, not the id the caller names ───

function rackHarness (workers) {
  const { ActionCaller } = require('../../lib/modules/action-caller')
  const registry = {
    getReadyWorkers: () => workers,
    resolveWorkerForDevice: (id) => {
      const w = workers.find((w) => w.deviceIds.includes(id))
      return w ? { workerId: w.workerId, channel: w.channel } : null
    },
    devicesOf: (workerId) => [...((workers.find((w) => w.workerId === workerId) || {}).deviceIds || [])]
  }
  // A Worker echoes the rack action id it was asked about as its call id.
  const workerChannel = {
    send: async (channel, env) => ({ payload: { calls: [{ id: env.payload.rackActionId, tags: [] }], reqVotes: 1 } })
  }
  return new ActionCaller({ registry, workerChannel, dispatcher: { dispatch: async () => ({ commandId: 'c', status: 'QUEUED' }) } })
}

test('action manager - a rack action push is checked against every device of the Worker, not the id the caller names', async (t) => {
  const actionCaller = rackHarness([
    { workerId: 'w-a', deviceFamily: 'miner', channel: 'ch-a', deviceIds: ['AM-001', 'AM-002'] }
  ])
  const { manager, pushed } = createManager({ managerOpts: { actionCaller } })
  const onlyOne = (id) => id === 'AM-001'

  const reboot = { query: {}, action: 'rackReboot', params: [{ id: 'AM-001' }], voter: 'v' }
  t.alike(await manager.pushAction(reboot, { canWrite: onlyOne }), { id: null, errors: ['ERR_KERNEL_ACTION_FORBIDDEN: may not write AM-002'] },
    'naming the one device the caller may write does not cover the whole Worker')

  const forget = { query: {}, action: 'forgetThings', params: [{ workerId: 'w-a', id: 'AM-001', query: { id: 'AM-002' } }], voter: 'v' }
  t.alike(await manager.pushAction(forget, { canWrite: onlyOne }), { id: null, errors: ['ERR_KERNEL_ACTION_FORBIDDEN: may not write AM-002'] })
  t.is(pushed.length, 0)

  const ok = await manager.pushAction(reboot, { canWrite: (id) => id === 'AM-001' || id === 'AM-002' })
  t.is(ok.id, 42, 'allowed once the caller may write every device of the Worker')
})

test('action manager - a rack action on a Worker holding no device needs an unscoped device write', async (t) => {
  const actionCaller = rackHarness([{ workerId: 'w-empty', deviceFamily: 'miner', channel: 'ch', deviceIds: [] }])
  const { manager } = createManager({ managerOpts: { actionCaller } })
  const register = { query: {}, action: 'registerThing', params: [{ workerId: 'w-empty', id: 'NEW-1' }], voter: 'v' }

  const seen = []
  const refused = await manager.pushAction(register, { canWrite: (id) => { seen.push(id); return id !== undefined } })
  t.alike(refused, { id: null, errors: ['ERR_KERNEL_ACTION_FORBIDDEN: may not write worker w-empty'] })
  t.alike(seen, [undefined], 'checked as a write with no device name')
  t.is((await manager.pushAction(register, { canWrite: () => true })).id, 42)
})

test('action manager - a vote on a stored rack action is checked against every device of the Worker', async (t) => {
  const actionCaller = rackHarness([
    { workerId: 'w-a', deviceFamily: 'miner', channel: 'ch-a', deviceIds: ['AM-001', 'AM-002'] }
  ])
  const votes = []
  const { manager } = createManager({
    managerOpts: { actionCaller },
    actionApprover: {
      getAction: async () => ({ data: { action: 'rackReboot', payload: [[{ id: 'AM-001' }], { 'w-a': { calls: [{ id: 'AM-001' }] } }, ['miner']] } }),
      voteAction: async (v) => { votes.push(v) }
    }
  })
  await t.exception(() => manager.voteAction({ id: 1, voter: 'u', approve: true }, { canWrite: (id) => id === 'AM-001' }),
    /ERR_KERNEL_ACTION_FORBIDDEN: may not write AM-002/)
  t.is(votes.length, 0)
})

// ─── Authorization at execution ───────────────────────────────

// An in-memory stand-in for a Hyperbee sub. Every call yields first, as a real
// store does, so interleaved callers really do interleave.
function memoryBee () {
  const m = new Map()
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  return {
    m,
    async get (k) { await tick(); return m.has(k) ? { value: m.get(k) } : null },
    async put (k, v) { await tick(); m.set(k, v) },
    async del (k) { await tick(); m.delete(k) },
    async * createReadStream ({ gt, lt }) {
      await tick()
      for (const k of [...m.keys()].sort()) if (k > gt && k < lt) yield { key: k, value: m.get(k) }
    }
  }
}

function executionHarness (canWriteAs) {
  const authzStore = memoryBee()
  const called = []
  const box = {}
  const { manager } = createManager({
    actionApprover: { initWrk: (wrk) => { box.proxy = wrk } },
    actionCaller: { callTargets: async (...args) => { called.push(args); return 'ran' } },
    managerOpts: { authzStore, canWriteAs }
  })
  return { manager, authzStore, called, box }
}

const TARGETS = { 'worker-1': { calls: [{ id: 'dev-1' }] } }
const viaApp = { identity: { kind: 'serviceaccount', sub: 'app:ops' }, actor: { kind: 'user', sub: 'alice' } }
const bob = { identity: { kind: 'user', sub: 'bob' } }

test('action manager - an approved action is stopped at execution when the policy no longer allows a principal', async (t) => {
  const { manager, authzStore, called, box } = executionHarness(() => false)
  await manager.start()

  const pushed = await manager.pushAction({ query: {}, action: 'reboot', params: [], voter: 'alice' }, { canWrite: () => true, principal: viaApp })
  t.is(pushed.id, 42)
  t.is(authzStore.m.size, 1, 'the pusher is recorded with the action')

  await t.exception(() => box.proxy.reboot([{ actionId: 42, user: 'alice' }], TARGETS, ['miner']),
    /ERR_KERNEL_ACTION_FORBIDDEN: alice \(via app:ops\) may no longer write dev-1/)
  t.is(called.length, 0, 'nothing reaches a Worker')
  t.is(authzStore.m.size, 0, 'the record is consumed')
})

test('action manager - an approved action runs when every recorded principal is still allowed', async (t) => {
  const checks = []
  const { manager, called, box } = executionHarness((p, id) => { checks.push([p.actor ? p.actor.sub : p.identity.sub, id]); return true })
  await manager.start()

  await manager.pushAction({ query: {}, action: 'reboot', params: [], voter: 'alice' }, { canWrite: () => true, principal: viaApp })
  await manager.voteAction({ id: 42, voter: 'bob', approve: true }, { canWrite: () => true, principal: bob })
  await manager.voteAction({ id: 42, voter: 'carol', approve: false }, { canWrite: () => true, principal: { identity: { kind: 'user', sub: 'carol' } } })

  t.is(await box.proxy.reboot([{ actionId: 42, user: 'alice' }], TARGETS, ['miner']), 'ran')
  t.is(called.length, 1)
  t.alike(checks, [['alice', 'dev-1'], ['bob', 'dev-1']], 'the pusher and approving voters are re-checked; a rejecting vote is not')
})

test('action manager - an in-process action has no principal to re-check', async (t) => {
  const { manager, authzStore, called, box } = executionHarness(() => false)
  await manager.start()
  await manager.pushAction({ query: {}, action: 'reboot', params: [], voter: 'kernel' })
  t.is(authzStore.m.size, 0)
  t.is(await box.proxy.reboot([{ actionId: 42, user: 'kernel' }], TARGETS, ['miner']), 'ran')
  t.is(called.length, 1)
})

test('action manager - approving votes that arrive together are all re-checked at execution', async (t) => {
  const checked = []
  const { manager, authzStore, box } = executionHarness((p, id) => { checked.push(p.identity.sub); return p.identity.sub !== 'carol' })
  await manager.start()

  await manager.pushAction({ query: {}, action: 'reboot', params: [], voter: 'alice' }, { canWrite: () => true, principal: { identity: { kind: 'user', sub: 'alice' } } })
  // Two approving votes at once: a shared read-modify-write record lost one of them.
  await Promise.all([
    manager.voteAction({ id: 42, voter: 'bob', approve: true }, { canWrite: () => true, principal: bob }),
    manager.voteAction({ id: 42, voter: 'carol', approve: true }, { canWrite: () => true, principal: { identity: { kind: 'user', sub: 'carol' } } })
  ])
  t.is(authzStore.m.size, 3, 'the pusher and both voters are recorded')

  // carol's access was removed after she voted: the action must not run.
  await t.exception(() => box.proxy.reboot([{ actionId: 42, user: 'alice' }], TARGETS, ['miner']), /ERR_KERNEL_ACTION_FORBIDDEN: carol may no longer write dev-1/)
  t.ok(checked.includes('bob') && checked.includes('carol'))
  t.is(authzStore.m.size, 0, 'the records are consumed')
})

test('action manager - a repeated vote by the same caller does not grow the record', async (t) => {
  const { manager, authzStore } = executionHarness(() => true)
  await manager.start()
  await manager.pushAction({ query: {}, action: 'reboot', params: [], voter: 'alice' }, { canWrite: () => true, principal: viaApp })
  for (let i = 0; i < 3; i++) await manager.voteAction({ id: 42, voter: 'bob', approve: true }, { canWrite: () => true, principal: bob })
  t.is(authzStore.m.size, 2)
})
