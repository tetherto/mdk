'use strict'

const test = require('brittle')
const { validatePayload, PAYLOAD_VALIDATORS, LIMITS } = require('../../schemas')

const many = (n, make = (i) => `id-${i}`) => Array.from({ length: n }, (_, i) => make(i))

// [action, payload, expected]: expected is null for a valid payload, else a
// prefix of the error.
const CASES = [
  ['identity.response', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['identity.response', {}, 'ERR_PAYLOAD_WORKER_ID_REQUIRED'],
  ['identity.response', { workerId: 'w' }, 'ERR_PAYLOAD_DEVICES_REQUIRED'],
  ['identity.response', { workerId: 'w', devices: many(LIMITS.devices + 1, (i) => ({ deviceId: `d${i}` })) }, 'ERR_PAYLOAD_DEVICES_TOO_MANY'],
  ['identity.response', { workerId: 'w', devices: [{}] }, 'ERR_PAYLOAD_DEVICE_INVALID at index 0'],
  ['identity.response', { workerId: 'w', devices: [{ deviceId: 'd', metadata: [] }] }, 'ERR_PAYLOAD_DEVICE_METADATA_INVALID at index 0'],
  ['identity.response', { workerId: 'w', devices: [], metadataSchema: 'x' }, 'ERR_PAYLOAD_METADATA_SCHEMA_INVALID'],
  ['identity.response', { workerId: 'w', devices: [{ deviceId: 'd', metadata: {} }], metadataSchema: null }, null],

  ['capability.response', 1, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['capability.response', { contract: [] }, 'ERR_PAYLOAD_CONTRACT_REQUIRED'],
  ['capability.response', { contract: {} }, 'ERR_PAYLOAD_CONTRACT_CAPABILITIES_REQUIRED'],
  ['capability.response', { contract: { capabilities: {} } }, 'ERR_PAYLOAD_CONTRACT_METADATA_REQUIRED'],
  ['capability.response', { contract: { capabilities: {}, metadata: {} } }, null],

  ['telemetry.pull', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['telemetry.pull', {}, null],
  ['telemetry.pull', { query: { type: 'snapshot' } }, null],
  ['telemetry.pull', { query: { workers: ['w1', 'w2'] } }, null],
  ['telemetry.pull', { query: { workers: [] } }, null],
  ['telemetry.pull', { query: { workers: 'w1' } }, 'ERR_PAYLOAD_WORKERS_INVALID'],
  ['telemetry.pull', { query: { workers: ['w1', ''] } }, 'ERR_PAYLOAD_WORKER_ID_INVALID at index 1'],
  ['telemetry.pull', { query: { workers: [7] } }, 'ERR_PAYLOAD_WORKER_ID_INVALID at index 0'],
  ['telemetry.pull', { query: { workers: ['x'.repeat(LIMITS.workerId + 1)] } }, 'ERR_PAYLOAD_WORKER_ID_INVALID at index 0'],
  ['telemetry.pull', { query: { workers: ['w1', 'w1'] } }, 'ERR_PAYLOAD_WORKER_ID_DUPLICATE at index 1'],
  ['telemetry.pull', { query: { workers: many(LIMITS.workers + 1) } }, 'ERR_PAYLOAD_WORKER_IDS_TOO_MANY'],
  ['telemetry.pull', { query: { workers: many(LIMITS.workers) } }, null],
  ['telemetry.response', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['telemetry.response', {}, null],

  ['device.query', undefined, null],
  ['device.query', [], 'ERR_PAYLOAD_NOT_OBJECT'],
  ['device.query', { query: [] }, 'ERR_PAYLOAD_QUERY_INVALID'],
  ['device.query', { fields: 'x' }, 'ERR_PAYLOAD_FIELDS_INVALID'],
  ['device.query', { limit: 1.5 }, 'ERR_PAYLOAD_LIMIT_INVALID'],
  ['device.query', { query: {}, fields: {}, limit: 5 }, null],

  ['command.request', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['command.request', {}, 'ERR_PAYLOAD_COMMAND_REQUIRED'],
  ['command.request', { command: 'reboot', scope: 'galaxy' }, 'ERR_PAYLOAD_SCOPE_INVALID'],
  ['command.request', { command: 'reboot', scope: 'worker' }, 'ERR_PAYLOAD_WORKER_ID_REQUIRED'],
  ['command.request', { command: 'reboot', workerId: 1 }, 'ERR_PAYLOAD_WORKER_ID_INVALID'],
  ['command.request', { command: 'reboot', targets: 'd' }, 'ERR_PAYLOAD_TARGETS_INVALID'],
  ['command.request', { command: 'reboot', targets: many(LIMITS.targets + 1) }, 'ERR_PAYLOAD_TARGETS_TOO_MANY'],
  ['command.request', { command: 'reboot', targets: ['d', ''] }, 'ERR_PAYLOAD_TARGET_INVALID at index 1'],
  ['command.request', { command: 'reboot', scope: 'worker', workerId: 'w', targets: ['d'] }, null],

  ['command.request-batch', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['command.request-batch', {}, 'ERR_PAYLOAD_COMMAND_REQUIRED'],
  ['command.request-batch', { command: 'reboot', deviceIds: [] }, 'ERR_PAYLOAD_DEVICE_IDS_REQUIRED'],
  ['command.request-batch', { command: 'reboot', deviceIds: ['a', 'a'] }, 'ERR_PAYLOAD_DEVICE_ID_DUPLICATE at index 1'],
  ['command.request-batch', { command: 'reboot', deviceIds: ['a', 2] }, 'ERR_PAYLOAD_DEVICE_ID_INVALID at index 1'],
  ['command.request-batch', { command: 'reboot', deviceIds: many(LIMITS.commandBatch + 1) }, 'ERR_PAYLOAD_DEVICE_IDS_TOO_MANY'],
  ['command.request-batch', { command: 'reboot', deviceIds: ['a', 'b'] }, null],

  ['command.status-batch', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['command.status-batch', { commandIds: [] }, 'ERR_PAYLOAD_COMMAND_IDS_REQUIRED'],
  ['command.status-batch', { commandIds: ['c1', 'c2'] }, null],

  ['command.result', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['command.result', {}, 'ERR_PAYLOAD_COMMAND_ID_REQUIRED'],
  ['command.result', { commandId: 'c' }, 'ERR_PAYLOAD_STATUS_REQUIRED'],
  ['command.result', { commandId: 'c', status: 'MAYBE' }, 'ERR_PAYLOAD_STATUS_INVALID'],
  ['command.result', { commandId: 'c', status: 'SUCCESS' }, null],
  ['command.status', { commandId: 'c' }, null],
  ['command.status.response', { commandId: 'c', status: 'FAILED' }, null],
  ['command.cancel', {}, 'ERR_PAYLOAD_COMMAND_ID_REQUIRED'],
  ['command.cancel', { commandId: 'c' }, null],
  ['command.cancel.response', {}, 'ERR_PAYLOAD_COMMAND_ID_REQUIRED'],
  ['command.cancel.response', { commandId: 'c' }, 'ERR_PAYLOAD_CANCELLED_REQUIRED'],
  ['command.cancel.response', { commandId: 'c', cancelled: true }, null],

  ['command.log', undefined, null],
  ['command.log', 'x', 'ERR_PAYLOAD_NOT_OBJECT'],
  ['command.log', { start: -1 }, 'ERR_PAYLOAD_START_INVALID'],
  ['command.log', { end: 1.5 }, 'ERR_PAYLOAD_END_INVALID'],
  ['command.log', { limit: LIMITS.logEntries + 1 }, 'ERR_PAYLOAD_LIMIT_INVALID'],
  ['command.log', { start: 0, end: 10, limit: 5 }, null],

  ['health.pong', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['health.pong', {}, 'ERR_PAYLOAD_STATUS_REQUIRED'],
  ['health.pong', { status: 'ok' }, null],
  ['state.response', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['state.response', {}, 'ERR_PAYLOAD_STATE_REQUIRED'],
  ['state.response', { state: {} }, null],

  ['action.push', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.push', {}, 'ERR_PAYLOAD_ACTION_REQUIRED'],
  ['action.push', { action: 'reboot' }, 'ERR_PAYLOAD_VOTER_REQUIRED'],
  ['action.push', { action: 'reboot', voter: 'u' }, 'ERR_PAYLOAD_QUERY_REQUIRED'],
  ['action.push', { action: 'reboot', voter: 'u', query: {} }, 'ERR_PAYLOAD_PARAMS_REQUIRED'],
  ['action.push', { action: 'reboot', voter: 'u', query: {}, params: many(LIMITS.params + 1) }, 'ERR_PAYLOAD_PARAMS_TOO_MANY'],
  ['action.push', { action: 'reboot', voter: 'u', query: {}, params: [] }, null],

  ['action.push-batch', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.push-batch', {}, 'ERR_PAYLOAD_BATCH_ACTIONS_REQUIRED'],
  ['action.push-batch', { batchActionsPayload: [] }, 'ERR_PAYLOAD_VOTER_REQUIRED'],
  ['action.push-batch', { batchActionsPayload: many(LIMITS.batchActions + 1, () => ({})), voter: 'u' }, 'ERR_PAYLOAD_BATCH_ACTIONS_TOO_MANY'],
  ['action.push-batch', { batchActionsPayload: [[]], voter: 'u' }, 'ERR_PAYLOAD_BATCH_ACTION_INVALID at index 0'],
  ['action.push-batch', { batchActionsPayload: [{ params: many(LIMITS.params + 1) }], voter: 'u' }, 'ERR_PAYLOAD_PARAMS_TOO_MANY at index 0'],
  ['action.push-batch', { batchActionsPayload: [{ params: [] }], voter: 'u' }, null],

  ['action.get', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.get', {}, 'ERR_PAYLOAD_ID_REQUIRED'],
  ['action.get', { id: 'a' }, 'ERR_PAYLOAD_TYPE_REQUIRED'],
  ['action.get', { id: 'a', type: 'voting' }, null],
  ['action.get-batch', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.get-batch', {}, 'ERR_PAYLOAD_IDS_REQUIRED'],
  ['action.get-batch', { ids: many(LIMITS.ids + 1) }, 'ERR_PAYLOAD_IDS_TOO_MANY'],
  ['action.get-batch', { ids: ['a'] }, null],
  ['action.query', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.query', {}, 'ERR_PAYLOAD_QUERIES_REQUIRED'],
  ['action.query', { queries: many(LIMITS.queries + 1, () => ({})) }, 'ERR_PAYLOAD_QUERIES_TOO_MANY'],
  ['action.query', { queries: [] }, null],
  ['action.query', { queries: [], groupBatch: 'yes' }, 'ERR_PAYLOAD_GROUP_BATCH_INVALID'],
  ['action.query', { queries: [], groupBatch: 1 }, 'ERR_PAYLOAD_GROUP_BATCH_INVALID'],
  ['action.query', { queries: [], groupBatch: 'TRUE' }, 'ERR_PAYLOAD_GROUP_BATCH_INVALID'],
  ['action.query', { queries: [], cursor: 'true' }, 'ERR_PAYLOAD_CURSOR_INVALID'],
  ['action.query', { queries: [], cursor: 1 }, 'ERR_PAYLOAD_CURSOR_INVALID'],
  // Admitted: the Kernel reads them as booleans.
  ['action.query', { queries: [], groupBatch: 'true' }, null],
  ['action.query', { queries: [], groupBatch: 'false' }, null],
  ['action.query', { queries: [], groupBatch: false }, null],
  ['action.query', { queries: [], cursor: true }, null],
  ['action.query', { queries: [null] }, 'ERR_PAYLOAD_QUERY_INVALID at index 0'],
  ['action.query', { queries: [{ type: 'done', filter: [] }] }, 'ERR_PAYLOAD_QUERY_FILTER_INVALID at index 0'],
  ['action.query', { queries: [{ type: 'done', filter: { gt: '1' } }] }, 'ERR_PAYLOAD_QUERY_FILTER_INVALID: gt'],
  ['action.query', { queries: [{ type: 'done', filter: { lte: 1.5 } }] }, 'ERR_PAYLOAD_QUERY_FILTER_INVALID: lte'],
  ['action.query', { queries: [{ type: 'done', filter: { gte: { $gt: 0 } } }] }, 'ERR_PAYLOAD_QUERY_FILTER_INVALID: gte'],
  ['action.query', { queries: [{ type: 'done', filter: { lt: -1 } }] }, 'ERR_PAYLOAD_QUERY_FILTER_INVALID: lt'],
  ['action.query', { queries: [{ type: 'done', opts: 'all' }] }, 'ERR_PAYLOAD_QUERY_OPTS_INVALID at index 0'],
  ['action.query', { queries: [{ type: 'done', opts: { limit: 0 } }] }, 'ERR_PAYLOAD_QUERY_LIMIT_INVALID'],
  ['action.query', { queries: [{ type: 'done', opts: { limit: LIMITS.actionQueryResults + 1 } }] }, 'ERR_PAYLOAD_QUERY_LIMIT_INVALID'],
  ['action.query', { queries: [{ type: 'done', opts: { limit: 2.5 } }] }, 'ERR_PAYLOAD_QUERY_LIMIT_INVALID'],
  ['action.query', { queries: [{ type: 'done', opts: { reverse: 'true' } }] }, 'ERR_PAYLOAD_QUERY_OPTS_INVALID: reverse'],
  ['action.query', { queries: [{ type: 'done' }, { type: 'done', opts: { limit: 0 } }] }, 'ERR_PAYLOAD_QUERY_LIMIT_INVALID: integer 1-1000 at index 1'],
  ['action.query', {
    queries: [{ type: 'done', filter: { gte: 1700000000000, lt: 1800000000000 }, opts: { limit: LIMITS.actionQueryResults, reverse: true } }],
    groupBatch: true
  }, null],
  ['action.query', { queries: [{ type: 'done', filter: null, opts: null }] }, null],

  ['action.vote', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.vote', {}, 'ERR_PAYLOAD_ID_REQUIRED'],
  ['action.vote', { id: 'a' }, 'ERR_PAYLOAD_VOTER_REQUIRED'],
  ['action.vote', { id: 'a', voter: 'u' }, 'ERR_PAYLOAD_APPROVE_REQUIRED'],
  ['action.vote', { id: 'a', voter: 'u', approve: false }, null],

  ['action.cancel-batch', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['action.cancel-batch', {}, 'ERR_PAYLOAD_IDS_REQUIRED'],
  ['action.cancel-batch', { ids: [] }, 'ERR_PAYLOAD_VOTER_REQUIRED'],
  ['action.cancel-batch', { ids: many(LIMITS.ids + 1), voter: 'u' }, 'ERR_PAYLOAD_IDS_TOO_MANY'],
  ['action.cancel-batch', { ids: ['a'], voter: 'u' }, null],

  ['rbac.apply', {}, 'ERR_PAYLOAD_RBAC_REQUIRED'],
  ['rbac.apply', { rbac: [] }, 'ERR_PAYLOAD_RBAC_INVALID'],
  ['rbac.apply', { rbac: null }, null],
  ['rbac.apply', { rbac: { roles: [] } }, null],

  ['auth.login', [], 'ERR_PAYLOAD_INVALID'],
  ['auth.login', { username: 'u' }, 'ERR_PAYLOAD_FIELD_REQUIRED: password'],
  ['auth.login', { username: 'u', password: 'x'.repeat(8193) }, 'ERR_PAYLOAD_FIELD_REQUIRED: password'],
  ['auth.login', { username: 'u', password: 'p' }, null],
  ['auth.refresh', { refreshToken: 't' }, null],
  ['auth.logout', {}, 'ERR_PAYLOAD_FIELD_REQUIRED: refreshToken'],
  ['auth.token', {}, 'ERR_PAYLOAD_FIELD_REQUIRED: assertion'],
  ['auth.token', { assertion: 'a', bind: 'yes' }, 'ERR_PAYLOAD_INVALID: bind must be a boolean'],
  ['auth.token', { assertion: 'a', bind: true }, null],
  ['auth.delegate', { token: 't', to: 'app:x' }, null],
  ['auth.delegate', { token: 't' }, 'ERR_PAYLOAD_FIELD_REQUIRED: to'],
  ['auth.delegate', { to: 'app:x', token: 'x'.repeat(8193) }, 'ERR_PAYLOAD_FIELD_REQUIRED: token'],
  ['identity.user.upsert', { name: 'u' }, null],
  ['identity.user.delete', { name: '' }, 'ERR_PAYLOAD_FIELD_REQUIRED: name'],
  ['identity.sa.upsert', { name: 'a' }, 'ERR_PAYLOAD_FIELD_REQUIRED: publicKey'],
  ['identity.sa.delete', { name: 'a' }, null],

  ['write.calls.request', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['write.calls.request', {}, 'ERR_PAYLOAD_ACTION_REQUIRED'],
  ['write.calls.request', { action: 'reboot' }, 'ERR_PAYLOAD_QUERY_REQUIRED'],
  ['write.calls.request', { action: 'reboot', query: {} }, 'ERR_PAYLOAD_PARAMS_REQUIRED'],
  ['write.calls.request', { action: 'reboot', query: {}, params: [] }, null],

  ['write.calls.response', null, 'ERR_PAYLOAD_NOT_OBJECT'],
  ['write.calls.response', {}, 'ERR_PAYLOAD_CALLS_REQUIRED'],
  ['write.calls.response', { calls: [], reqVotes: 0 }, 'ERR_PAYLOAD_REQ_VOTES_INVALID'],
  ['write.calls.response', { calls: [], reqVotes: LIMITS.reqVotes + 1 }, 'ERR_PAYLOAD_REQ_VOTES_INVALID'],
  ['write.calls.response', { calls: many(LIMITS.writeCalls + 1, (i) => ({ id: `c${i}` })), reqVotes: 1 }, 'ERR_PAYLOAD_CALLS_TOO_MANY'],
  ['write.calls.response', { calls: [{}], reqVotes: 1 }, 'ERR_PAYLOAD_CALL_INVALID at index 0'],
  ['write.calls.response', { calls: [{ id: 'c', tags: 'x' }], reqVotes: 1 }, 'ERR_PAYLOAD_CALL_TAGS_INVALID at index 0'],
  ['write.calls.response', { calls: [{ id: 'c', tags: ['t'] }], reqVotes: 2 }, null]
]

test('validatePayload - every action validator accepts a good payload and names what is wrong with a bad one', (t) => {
  for (const [action, payload, expected] of CASES) {
    const res = validatePayload(action, payload)
    const label = `${action} ${JSON.stringify(payload)?.slice(0, 60)}`
    if (expected === null) {
      t.alike(res, { valid: true }, label)
    } else {
      t.is(res.valid, false, label)
      t.ok(res.error.startsWith(expected), `${label}: ${res.error}`)
    }
  }
})

test('validatePayload - every action with a validator is covered by a case', (t) => {
  const covered = new Set(CASES.map(([action]) => action))
  for (const action of Object.keys(PAYLOAD_VALIDATORS)) t.ok(covered.has(action), action)
})

test('validatePayload - an action with no validator accepts any payload', (t) => {
  t.alike(validatePayload('health.ping', undefined), { valid: true })
  t.alike(validatePayload('no.such.action', 42), { valid: true })
})
