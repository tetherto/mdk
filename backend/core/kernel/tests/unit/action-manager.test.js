'use strict'

const test = require('brittle')
const path = require('path')
const fs = require('fs')
const os = require('os')
const { ACTIONS, MESSAGE_TYPES } = require('../../lib/protocol/actions')
const { build, validateFull } = require('../../lib/protocol/envelope')
const { ActionManager } = require('../../lib/modules/action-manager')
const {
  ACTION_NEG_VOTES_THRESHOLD,
  ACTION_QUERY_DEFAULT_LIMIT,
  ACTION_QUERY_MAX_LIMIT,
  ACTION_QUERY_MAX_GROUP_BATCHES,
  BATCH_ACTION_QUERY_SCAN_LIMIT,
  ACTION_QUERY_READ_BUDGET
} = require('../../lib/modules/action-manager/constants')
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

function recordingQuery (calls, entries = []) {
  return async function * (type, range, opts) {
    calls.push({ type, range, opts })
    for (const entry of entries) yield JSON.parse(JSON.stringify(entry))
  }
}

test('action manager - queryActions reads at most the default limit when none is given', async (t) => {
  const calls = []
  const { manager } = createManager({ actionApprover: { query: recordingQuery(calls) } })
  await manager.queryActions({ queries: [{ type: 'done' }] })
  t.is(calls.length, 1)
  t.is(calls[0].range, undefined, 'no range without a filter')
  t.alike(calls[0].opts, { limit: ACTION_QUERY_DEFAULT_LIMIT, reverse: false })
  // The answer has no place to say it was cut short, so the default is the
  // maximum: a query that read everything before 1.0 loses nothing it can see.
  t.is(ACTION_QUERY_DEFAULT_LIMIT, ACTION_QUERY_MAX_LIMIT)
})

// A store honouring the range and read options the way Hyperbee does.
function rangedQuery (ids) {
  return async function * (type, range = {}, opts = {}) {
    let keys = ids.filter(id => (range.gt === undefined || id > range.gt) && (range.gte === undefined || id >= range.gte) &&
      (range.lt === undefined || id < range.lt) && (range.lte === undefined || id <= range.lte))
    if (opts.reverse) keys = keys.reverse()
    for (const id of keys.slice(0, opts.limit)) {
      yield { id, action: id === 7 || id === 8 ? 'wanted' : 'other', payload: [[], {}, []] }
    }
  }
}

test('action manager - queryActions with cursor names where a filtered read stopped, even when nothing matched', async (t) => {
  const { manager } = createManager({ actionApprover: { query: rangedQuery([1, 2, 3, 4, 5, 6, 7, 8, 9]) } })
  const page = (filter, reverse = false) => manager.queryActions({
    cursor: true,
    queries: [{ type: 'done', filter, opts: { limit: 3, reverse }, query: { action: 'wanted' } }]
  })

  t.alike(await page({}), { actions: { done: [] }, next: { done: 3 } }, 'no match in the first 3, and the place to go on from')
  t.alike(await page({ gt: 3 }), { actions: { done: [] }, next: { done: 6 } })
  const third = await page({ gt: 6 })
  t.alike(third.actions.done.map(a => a.id), [7, 8], 'the matches past the first pages are reached')
  t.is(third.next.done, 9)
  t.alike(await page({ gt: 9 }), { actions: { done: [] }, next: { done: null } }, 'null once the range is read to its end')

  t.is((await page({}, true)).next.done, 7, 'with reverse it is the lowest id read; go on with filter.lt')

  const plain = await manager.queryActions({ queries: [{ type: 'done', opts: { limit: 3 } }] })
  t.alike(Object.keys(plain), ['done'], 'without cursor the answer is the type map, as before')

  const grouped = await manager.queryActions({ cursor: true, groupBatch: true, queries: [{ type: 'done', opts: { limit: 2 } }] })
  t.is(grouped.next.done, 2, 'groupBatch too')
})

test('action manager - queryActions refuses a type named twice, whose answers and cursors would collide', async (t) => {
  const { manager } = createManager({ actionApprover: { query: rangedQuery([1, 2, 3, 4, 5]) } })
  const queries = [{ type: 'done', filter: { gt: 3 }, opts: { limit: 1 } }, { type: 'done', opts: { limit: 1 } }]
  await t.exception(manager.queryActions({ cursor: true, queries }), /ERR_QUERIES_TYPE_DUPLICATE/)
  await t.exception(manager.queryActions({ queries }), /ERR_QUERIES_TYPE_DUPLICATE/, 'without cursor too')
})

test('action manager - queryActions without cursor warns once per type when the default limit cut a read short', async (t) => {
  const warned = []
  const realWarn = console.warn
  console.warn = (m) => warned.push(m)
  t.teardown(() => { console.warn = realWarn })
  const ids = Array.from({ length: 1001 }, (_, i) => i + 1)
  const { manager } = createManager({ actionApprover: { query: rangedQuery(ids) } })
  await manager.queryActions({ queries: [{ type: 'cut-short' }] })
  await manager.queryActions({ queries: [{ type: 'cut-short' }] })
  await manager.queryActions({ queries: [{ type: 'cut-short-explicit', opts: { limit: 5 } }] })
  await manager.queryActions({ cursor: true, queries: [{ type: 'cut-short-cursor' }] })
  t.is(warned.length, 1, 'once, and only for a read cut at the default without cursor')
  t.ok(/"cut-short" query without opts.limit stopped at the default 1000 records/.test(warned[0]), warned[0])
})

test('action manager - queryActions clamps opts.limit to the maximum', async (t) => {
  const calls = []
  const { manager } = createManager({ actionApprover: { query: recordingQuery(calls) } })
  await manager.queryActions({
    queries: [
      { type: 'done', opts: { limit: 1e9 } },
      { type: 'ready', opts: { limit: 5, reverse: true } },
      { type: 'voting', opts: { limit: -1 } },
      { type: 'executing', opts: { limit: Infinity } }
    ]
  })
  const byType = Object.fromEntries(calls.map(c => [c.type, c.opts]))
  t.is(ACTION_QUERY_MAX_LIMIT, 1000)
  t.alike(byType.done, { limit: ACTION_QUERY_MAX_LIMIT, reverse: false }, 'huge limit clamped')
  t.alike(byType.ready, { limit: 5, reverse: true }, 'small limit and reverse kept')
  t.alike(byType.voting, { limit: ACTION_QUERY_DEFAULT_LIMIT, reverse: false }, 'invalid limit falls back to the default')
  t.alike(byType.executing, { limit: ACTION_QUERY_DEFAULT_LIMIT, reverse: false }, 'Infinity is not an integer limit')
})

test('action manager - queryActions drops unknown opts and filter keys', async (t) => {
  const calls = []
  const { manager } = createManager({ actionApprover: { query: recordingQuery(calls) } })
  await manager.queryActions({
    queries: [{
      type: 'done',
      filter: { gte: 10, lt: 20, foo: 'bar', keyEncoding: 'utf-8' },
      opts: { reverse: 'yes', keys: false, valueEncoding: 'binary', limit: 3 }
    }]
  })
  t.alike(calls[0].range, { gte: 10, lt: 20 })
  t.alike(calls[0].opts, { limit: 3, reverse: false }, 'only limit and a boolean reverse reach the store')
})

test('action manager - queryActions rejects non-integer filter values', async (t) => {
  const calls = []
  const { manager } = createManager({ actionApprover: { query: recordingQuery(calls) } })
  for (const filter of [{ gt: '1' }, { gte: 1.5 }, { lt: -1 }, { lte: { $gt: 0 } }, { gt: NaN }, [1, 2], 'all']) {
    await t.exception(
      () => manager.queryActions({ queries: [{ type: 'done', filter }] }),
      /ERR_QUERY_INVALID/,
      JSON.stringify(filter)
    )
  }
  await t.exception(
    () => manager.queryActions({ queries: [{ type: 'done', opts: 'all' }] }),
    /ERR_QUERY_INVALID/,
    'opts must be an object'
  )
  t.is(calls.length, 0, 'nothing is read when any query is invalid')
})

// A store holding `entries` (sorted by id) that honours the range and limit as Hyperbee does.
function windowStore (entries, calls = []) {
  return async function * (type, range, opts = {}) {
    calls.push({ type, range: range && { ...range }, opts })
    const r = range ? { ...range } : {}
    // As @tetherto/svc-facs-action-approver does: rewrite the caller's own
    // object, numeric bounds to 6-byte big-endian keys, in place.
    const toBin = (v) => { const b = Buffer.allocUnsafe(6); b.writeUIntBE(v, 0, 6); return b }
    if (range?.gt) range.gt = toBin(range.gt)
    if (range?.gte) range.gte = toBin(range.gte)
    if (range?.lt) range.lt = toBin(range.lt)
    if (range?.lte) range.lte = toBin(range.lte)
    const hits = entries.filter(e => (r.gt === undefined || e.id > r.gt) && (r.gte === undefined || e.id >= r.gte) &&
      (r.lt === undefined || e.id < r.lt) && (r.lte === undefined || e.id <= r.lte))
    if (opts.reverse) hits.reverse()
    for (const entry of hits.slice(0, opts.limit)) yield JSON.parse(JSON.stringify(entry))
  }
}

test('action manager - queryActions pages a busy batch window until it is read whole', async (t) => {
  const pad = (n, from) => Array.from({ length: n }, (_, i) => ({ id: from + i, payload: [[], {}, []] }))
  // A member at the start, 2,500 other actions, then a member far past one page.
  const entries = [
    { id: 1000, batchActionUID: '1000-big', payload: [[], {}, []] },
    ...pad(2500, 1001),
    { id: 3501, batchActionUID: '1000-big', payload: [[], {}, []] }
  ]
  const calls = []
  const { manager } = createManager({ actionApprover: { query: windowStore(entries, calls) } })
  const res = await manager.queryActions({ queries: [{ type: 'done', opts: { limit: 1 } }], groupBatch: true })
  t.alike(res.done[0].actions.map(a => a.id), [1000, 3501], 'every member, past the first page')
  const pages = calls.slice(1)
  t.is(pages.length, 3, 'three pages of the window')
  t.alike(pages.map(c => c.opts), pages.map(() => ({ limit: BATCH_ACTION_QUERY_SCAN_LIMIT })))
  t.alike(pages[0].range, { gte: 1000, lte: 1000 + 2 * 60 * 1000 })
  t.alike(pages[1].range, { gt: 1999, lte: 1000 + 2 * 60 * 1000 }, 'each page resumes after the last id read')
})

test('action manager - queryActions reads a window several batches share once, and apart windows apart', async (t) => {
  const W = 2 * 60 * 1000
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  const entries = [
    row(1000, '1000-a'), row(1500, '1500-b'), row(1600, '1000-a'), row(1700, '1500-b'), row(1800),
    row(1000 + 10 * W, `${1000 + 10 * W}-c`), row(1001 + 10 * W, `${1000 + 10 * W}-c`)
  ]
  const calls = []
  const { manager } = createManager({ actionApprover: { query: windowStore(entries, calls) } })
  const res = await manager.queryActions({ queries: [{ type: 'done' }], groupBatch: true })
  const byUid = Object.fromEntries(res.done.filter(g => g.actions).map(g => [g.batchActionUID, g.actions.map(a => a.id)]))
  t.alike(byUid, { '1000-a': [1000, 1600], '1500-b': [1500, 1700], [`${1000 + 10 * W}-c`]: [1000 + 10 * W, 1001 + 10 * W] })
  t.alike(calls.slice(1).map(c => c.range), [{ gte: 1000, lte: 1500 + W }, { gte: 1000 + 10 * W, lte: 1000 + 11 * W }],
    'a and b overlap: one read of the merged span; c is read apart')
})

test('action manager - queryActions reads at most the request budget, queries and expansions together', async (t) => {
  t.is(ACTION_QUERY_READ_BUDGET, 25000)
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, payload: [[], {}, []] }))
  const { manager } = createManager({ actionApprover: { query: windowStore(many) } })
  // 25 queries of 1000 records is exactly the budget; a 26th is over it.
  const queries = (n) => Array.from({ length: n }, (_, i) => ({ type: `done-${i}` }))
  t.is(Object.keys(await manager.queryActions({ queries: queries(25) })).length, 25)
  await t.exception(() => manager.queryActions({ queries: queries(26) }), /ERR_QUERY_READ_BUDGET: one action.query reads at most 25000 records/)

  // Expansion pages count against the same budget.
  const busy = [{ id: 1, batchActionUID: '1-b', payload: [[], {}, []] },
    ...Array.from({ length: 30000 }, (_, i) => ({ id: i + 2, payload: [[], {}, []] }))]
  const { manager: grouped } = createManager({ actionApprover: { query: windowStore(busy) } })
  await t.exception(() => grouped.queryActions({ queries: [{ type: 'done', opts: { limit: 1 } }], groupBatch: true }), /ERR_QUERY_READ_BUDGET/)
})

test('action manager - queryActions reads each batch once and reads groupBatch strings as booleans', async (t) => {
  const calls = []
  const entries = [{ id: 1000, batchActionUID: '1000-b', payload: [[], {}, []] }]
  const { manager } = createManager({ actionApprover: { query: recordingQuery(calls, entries) } })
  const res = await manager.queryActions({ queries: [{ type: 'done' }], groupBatch: 'true' })
  t.is(calls.length, 2, 'one query read and one expansion for its batch')
  t.ok(Array.isArray(res.done[0].actions), 'grouped')

  const calls2 = []
  const { manager: manager2 } = createManager({ actionApprover: { query: recordingQuery(calls2, entries) } })
  const plain = await manager2.queryActions({ queries: [{ type: 'done' }], groupBatch: 'false' })
  t.is(calls2.length, 1, '\'false\' expands nothing')
  t.absent('actions' in plain.done[0])
})

test('action manager - queryActions caps groupBatch expansion per request', async (t) => {
  const entries = []
  for (let i = 0; i <= ACTION_QUERY_MAX_GROUP_BATCHES; i++) {
    entries.push({ id: 1000 + i, batchActionUID: `${1000 + i}-b${i}`, payload: [[], {}, []] })
  }
  const calls = []
  const { manager } = createManager({ actionApprover: { query: recordingQuery(calls, entries) } })
  await t.exception(
    () => manager.queryActions({ queries: [{ type: 'done', opts: { limit: 1000 } }], groupBatch: true }),
    /ERR_QUERY_GROUP_BATCH_TOO_MANY/
  )
  t.is(calls.length, 1, 'no batch is expanded once the cap is exceeded')

  // The budget is shared by every query of the request, and checked before any
  // query's batches are read, not after some of them were.
  const half = entries.slice(0, Math.ceil(entries.length / 2) + 1)
  const calls2 = []
  const { manager: manager2 } = createManager({ actionApprover: { query: recordingQuery(calls2, half) } })
  await t.exception(
    () => manager2.queryActions({ queries: [{ type: 'done' }, { type: 'ready' }], groupBatch: true }),
    /ERR_QUERY_GROUP_BATCH_TOO_MANY/
  )
  t.is(calls2.length, 2, 'only the two query reads ran: no expansion before the refusal')

  // Exactly the cap is expanded.
  const calls4 = []
  const exact = entries.slice(0, ACTION_QUERY_MAX_GROUP_BATCHES)
  const { manager: manager4 } = createManager({ actionApprover: { query: windowStore(exact, calls4) } })
  const atCap = await manager4.queryActions({ queries: [{ type: 'done' }], groupBatch: true })
  t.is(atCap.done.length, ACTION_QUERY_MAX_GROUP_BATCHES)
  t.is(calls4.length, 1 + 1, 'the query read, then one read of the span all 200 overlapping windows share')

  // Without groupBatch the same records come back unexpanded.
  const { manager: manager3 } = createManager({ actionApprover: { query: recordingQuery([], entries) } })
  const res = await manager3.queryActions({ queries: [{ type: 'done' }] })
  t.is(res.done.length, entries.length)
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
    batch () {
      const dels = []
      return {
        async del (k) { dels.push(k) },
        async flush () { await tick(); for (const k of dels) m.delete(k) }
      }
    },
    async * createReadStream ({ gt, lt }) {
      await tick()
      for (const k of [...m.keys()].sort()) if (k > gt && k < lt) yield { key: k, value: m.get(k) }
    }
  }
}

// The approver holds in `done` only the actions a test names in `ended`, or
// cancels; a vote on one of those finds it no longer voting.
function executionHarness (canWriteAs) {
  const authzStore = memoryBee()
  const called = []
  const box = {}
  const ended = new Set()
  const { manager } = createManager({
    actionApprover: {
      initWrk: (wrk) => { box.proxy = wrk },
      getAction: async (type, id) => {
        if (type === 'done' && !ended.has(id)) throw new Error('ERR_ACTION_ID_NOT_FOUND')
        return { data: { id, type, payload: [[], TARGETS, ['miner']] } }
      },
      cancelActionsBatch: async ({ ids }) => ids.map((id) => { ended.add(id); return { id, success: true } }),
      voteAction: async ({ id }) => { if (ended.has(id)) throw new Error('ERR_ACTION_ID_NOT_FOUND') }
    },
    actionCaller: { callTargets: async (...args) => { called.push(args); return 'ran' } },
    managerOpts: { authzStore, canWriteAs }
  })
  return { manager, authzStore, called, box, ended }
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

test('action manager - start drops the identities of actions that already ended, and keeps those of live ones', async (t) => {
  const { manager, authzStore, ended } = executionHarness(() => true)
  authzStore.m.set('authz!7!a', Buffer.from('{}'))
  authzStore.m.set('authz!7!b', Buffer.from('{}'))
  authzStore.m.set('authz!8!a', Buffer.from('{}'))
  ended.add(7)
  await manager.start()
  t.alike([...authzStore.m.keys()], ['authz!8!a'])
})

test('action manager - an approving vote that loses a race with a cancel leaves no identity behind', async (t) => {
  const { manager, authzStore } = executionHarness(() => true)
  await manager.start()
  await manager.pushAction({ query: {}, action: 'reboot', params: [], voter: 'alice' }, { canWrite: () => true, principal: viaApp })
  await manager.cancelActionsBatch({ ids: [42], voter: 'alice' })
  t.is(authzStore.m.size, 0)
  // bob's vote read the action from `voting` before the cancel: it records his principal after the cancel's cleanup.
  await t.exception(() => manager.voteAction({ id: 42, voter: 'bob', approve: true }, { canWrite: () => true, principal: bob }), /ERR_ACTION_ID_NOT_FOUND/)
  t.is(authzStore.m.size, 0)
})

test('action manager - a cleanup the store fails is reported, and the start and cancel it follows still succeed', async (t) => {
  const warned = []
  const warn = console.warn
  console.warn = (message) => warned.push(message)
  t.teardown(() => { console.warn = warn })
  const { manager, authzStore, ended } = executionHarness(() => true)
  authzStore.createReadStream = async function * () { throw new Error('ERR_STORE_CLOSED') }
  ended.add(42)
  await manager.start()
  t.alike(await manager.cancelActionsBatch({ ids: [42], voter: 'alice' }), [{ id: 42, success: true }])
  t.is(warned.length, 2)
  t.ok(warned.every((message) => message.includes('action authz cleanup: ERR_STORE_CLOSED')))
})

test('action manager - an approver failure other than a missing action is reported and deletes nothing', async (t) => {
  const warned = []
  const warn = console.warn
  console.warn = (message) => warned.push(message)
  t.teardown(() => { console.warn = warn })
  const authzStore = memoryBee()
  authzStore.m.set('authz!7!a', Buffer.from('{}'))
  const { manager } = createManager({
    actionApprover: {
      getAction: async () => { throw new Error('ERR_APPROVER_STORE_CLOSED') },
      cancelActionsBatch: async ({ ids }) => ids.map((id) => ({ id, success: true }))
    },
    managerOpts: { authzStore, canWriteAs: () => true }
  })
  await manager.start()
  await manager.cancelActionsBatch({ ids: [7], voter: 'alice' })
  t.alike([...authzStore.m.keys()], ['authz!7!a'])
  t.alike(warned, Array(2).fill('[mdk-kernel] action authz cleanup: ERR_APPROVER_STORE_CLOSED'))
})

test('action manager - a cancel with an id the approver refuses still drops the identities of the ones it cancelled', async (t) => {
  const authzStore = memoryBee()
  const { manager } = createManager({
    actionApprover: {
      // The approver encodes ids with writeUIntBE: -1 throws a RangeError, not ERR_ACTION_ID_NOT_FOUND.
      getAction: async (type, id) => { if (id < 0) throw new RangeError('ERR_OUT_OF_RANGE'); return { data: {} } },
      cancelActionsBatch: async ({ ids }) => ids.map((id) => ({ id, success: id >= 0 }))
    },
    managerOpts: { authzStore, canWriteAs: () => true }
  })
  await manager.start()
  authzStore.m.set('authz!7!a', Buffer.from('{}'))
  await manager.cancelActionsBatch({ ids: [7, -1], voter: 'alice' })
  t.is(authzStore.m.size, 0)
})

test('action manager - queryActions with cursor and groupBatch gives a batch once, not on both pages it spans', async (t) => {
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  // The batch's third member sits past where a limit of 2 stops, with an
  // ungrouped action in between that must not be stepped over.
  const entries = [row(1000, '1000-a'), row(1001, '1000-a'), row(1002), row(1003, '1000-a')]
  const { manager } = createManager({ actionApprover: { query: windowStore(entries) } })
  const page = (filter) => manager.queryActions({ cursor: true, groupBatch: true, queries: [{ type: 'done', filter, opts: { limit: 2 } }] })

  const first = await page({})
  t.alike(first.actions.done.map(a => a.batchActionUID ?? a.id), ['1000-a', 1002], 'the batch, whole, and the action it passed over')
  t.alike(first.actions.done[0].actions.map(a => a.id), [1000, 1001, 1003], 'every member')
  t.is(first.next.done, 1003, 'the cursor goes on past the batch it finished, not to where the limit fell')

  const second = await page({ gt: first.next.done })
  t.alike(second.actions.done, [], 'nothing is left, so the batch is not given a second time')
  t.is(second.next.done, null)
})

test('action manager - queryActions with cursor and groupBatch pulls in a batch it meets while finishing another', async (t) => {
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  // Reaching the end of batch a passes over batch b, whose own last member is
  // further on again: the page has to keep going until both are whole.
  const entries = [row(1000, '1000-a'), row(1001, '1000-a'), row(1002, '1002-b'), row(1003, '1000-a'), row(1004, '1002-b')]
  const { manager } = createManager({ actionApprover: { query: windowStore(entries) } })
  const page = (filter) => manager.queryActions({ cursor: true, groupBatch: true, queries: [{ type: 'done', filter, opts: { limit: 2 } }] })

  const first = await page({})
  const byUid = Object.fromEntries(first.actions.done.map(g => [g.batchActionUID, g.actions.map(a => a.id)]))
  t.alike(byUid, { '1000-a': [1000, 1001, 1003], '1002-b': [1002, 1004] }, 'both batches whole')
  t.is(first.next.done, 1004, 'the cursor covers both')
  t.alike((await page({ gt: first.next.done })).actions.done, [], 'and nothing repeats')
})

test('action manager - a batch pulled in by paging does not pay for a window already read', async (t) => {
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  // Both batches live in one 2-minute window holding 13,000 other records.
  // Reading that window twice would cost 26,010 against a 25,000 budget, so a
  // second round that re-read it would be refused over ground already paid for.
  const entries = [
    row(1000, '1000-a'), row(1001, '1000-a'), row(1002, '1002-b'), row(1003, '1000-a'), row(1004, '1002-b'),
    ...Array.from({ length: 13000 }, (_, i) => row(1005 + i))
  ]
  const calls = []
  const { manager } = createManager({ actionApprover: { query: windowStore(entries, calls) } })

  const res = await manager.queryActions({
    cursor: true,
    groupBatch: true,
    queries: [{ type: 'done', opts: { limit: 2 } }]
  })

  const byUid = Object.fromEntries(res.actions.done.filter(g => g.actions).map(g => [g.batchActionUID, g.actions.map(a => a.id)]))
  t.alike(byUid, { '1000-a': [1000, 1001, 1003], '1002-b': [1002, 1004] }, 'both batches still come back whole')

  // Every record the window reads returned, over every round.
  const read = calls.slice(1).reduce((n, c) => n + entries.filter(e =>
    (c.range.gt === undefined || e.id > c.range.gt) && (c.range.gte === undefined || e.id >= c.range.gte) &&
    (c.range.lte === undefined || e.id <= c.range.lte)).slice(0, c.opts.limit).length, 0)
  t.ok(read <= entries.length, `the window was read once over: ${read} records for ${entries.length} in the range`)
})

test('action manager - a batch finished past the read does not carry records past filter.lte onto the page', async (t) => {
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  // The batch's last member sits past filter.lte, with an ungrouped action
  // between: the page reaches on to finish the batch, but 1002 is outside the
  // range the caller asked for and is not theirs to be given.
  const entries = [row(1000, '1000-a'), row(1001, '1000-a'), row(1002), row(1003, '1000-a')]
  const { manager } = createManager({ actionApprover: { query: windowStore(entries) } })
  const page = (filter) => manager.queryActions({ cursor: true, groupBatch: true, queries: [{ type: 'done', filter, opts: { limit: 2 } }] })

  const first = await page({ lte: 1001 })
  t.alike(first.actions.done.map(a => a.batchActionUID ?? a.id), ['1000-a'], 'the batch alone, nothing past lte')
  t.alike(first.actions.done[0].actions.map(a => a.id), [1000, 1001, 1003], 'still whole, members past lte included')
  t.is(first.next.done, 1003, 'the cursor still clears the batch')

  const second = await page({ gt: first.next.done, lte: 1001 })
  t.alike(second.actions.done, [], 'and the range is read out')
  t.is(second.next.done, null)
})

test('action manager - reverse paging keeps the same hold on filter.gte', async (t) => {
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  // Reading down from the newest, the batch is finished by going below
  // filter.gte; the ungrouped 1001 down there is outside the range too.
  const entries = [row(1000, '1000-a'), row(1001), row(1002, '1000-a'), row(1003, '1000-a')]
  const { manager } = createManager({ actionApprover: { query: windowStore(entries) } })
  const res = await manager.queryActions({
    cursor: true,
    groupBatch: true,
    queries: [{ type: 'done', filter: { gte: 1002 }, opts: { limit: 2, reverse: true } }]
  })

  t.alike(res.actions.done.map(a => a.batchActionUID ?? a.id), ['1000-a'], 'the batch alone, nothing below gte')
  t.alike(res.actions.done[0].actions.map(a => a.id), [1000, 1002, 1003], 'whole all the same')
  t.is(res.next.done, 1000, 'the cursor still clears the batch')
})

test('action manager - a filter bound does not drop the in-range record the page passed over', async (t) => {
  const row = (id, uid) => ({ id, ...(uid ? { batchActionUID: uid } : {}), payload: [[], {}, []] })
  // 1002 is ungrouped and inside the caller's range; the page reaches on to
  // 1003 to finish the batch, so 1002 must come with it or the cursor steps
  // over a record that was never answered. The bound has to be nonzero: the
  // approver converts only truthy bounds, so a zero one stays numeric and
  // withinRange keeps working by accident.
  const entries = [row(1000, '1000-a'), row(1001, '1000-a'), row(1002), row(1003, '1000-a')]
  const { manager } = createManager({ actionApprover: { query: windowStore(entries) } })
  const first = await manager.queryActions({ cursor: true, groupBatch: true, queries: [{ type: 'done', filter: { gt: 999 }, opts: { limit: 2 } }] })
  t.alike(first.actions.done.map(a => a.batchActionUID ?? a.id), ['1000-a', 1002], 'the batch and the in-range record it passed over')
  t.is(first.next.done, 1003, 'the cursor clears the batch')
})
