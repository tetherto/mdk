'use strict'

const test = require('brittle')
const { build, validate, validateFull, match, buildResponse, serialize, deserialize } = require('../../envelope')
const { ACTIONS, MESSAGE_TYPES, PROTOCOL_VERSION } = require('../../actions')
const { validatePayload } = require('../../schemas')

test('envelope - build() produces valid envelope', (t) => {
  const env = build({
    action: ACTIONS.TELEMETRY_PULL,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel:kernel:shard-1',
    deviceId: 'wm001',
    payload: { query: { type: 'metrics' } }
  })

  t.ok(env.id, 'has id')
  t.is(env.version, PROTOCOL_VERSION, 'has correct version')
  t.is(env.type, 'request', 'has correct type')
  t.is(env.action, 'telemetry.pull', 'has correct action')
  t.is(env.sender, 'kernel:kernel:shard-1', 'has correct sender')
  t.is(env.deviceId, 'wm001', 'has deviceId')
  t.is(env.target, null, 'target defaults to null')
  t.ok(env.timestamp > 0, 'has timestamp')
  t.alike(env.payload, { query: { type: 'metrics' } }, 'has payload')
})

test('envelope - build() allows id override', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel:kernel:shard-1',
    id: 'custom-id-123'
  })
  t.is(env.id, 'custom-id-123')
})

test('envelope - build() throws on missing action', (t) => {
  t.exception(() => {
    build({ type: MESSAGE_TYPES.REQUEST, sender: 'kernel' })
  }, /ERR_ENVELOPE_ACTION_REQUIRED/)
})

test('envelope - build() throws on missing type', (t) => {
  t.exception(() => {
    build({ action: ACTIONS.HEALTH_PING, sender: 'kernel' })
  }, /ERR_ENVELOPE_TYPE_REQUIRED/)
})

test('envelope - build() throws on missing sender', (t) => {
  t.exception(() => {
    build({ action: ACTIONS.HEALTH_PING, type: MESSAGE_TYPES.REQUEST })
  }, /ERR_ENVELOPE_SENDER_REQUIRED/)
})

test('envelope - build() defaults payload to empty object', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  t.alike(env.payload, {})
})

test('envelope - validate() accepts valid envelope', (t) => {
  const env = build({
    action: ACTIONS.COMMAND_REQUEST,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway:client:1',
    deviceId: 'wm001',
    payload: { command: 'reboot', params: {} }
  })
  const result = validate(env)
  t.ok(result.valid)
})

test('envelope - validate() rejects non-object', (t) => {
  t.is(validate(null).valid, false)
  t.is(validate(null).error, 'ERR_ENVELOPE_NOT_OBJECT')
  t.is(validate('string').valid, false)
  t.is(validate(42).valid, false)
  t.is(validate([]).valid, false)
})

test('envelope - validate() rejects missing id', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  delete env.id
  const result = validate(env)
  t.is(result.valid, false)
  t.is(result.error, 'ERR_ENVELOPE_ID_MISSING')
})

test('envelope - validate() rejects missing version', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  delete env.version
  t.is(validate(env).error, 'ERR_ENVELOPE_VERSION_MISSING')
})

test('envelope - validate() rejects invalid type', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  env.type = 'invalid'
  t.is(validate(env).error, 'ERR_ENVELOPE_TYPE_INVALID')
})

test('envelope - validate() rejects unknown action', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  env.action = 'unknown.action'
  t.is(validate(env).error, 'ERR_ENVELOPE_ACTION_UNKNOWN')
})

test('envelope - validate() rejects missing sender', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  delete env.sender
  t.is(validate(env).error, 'ERR_ENVELOPE_SENDER_INVALID')
})

test('envelope - validate() rejects missing timestamp', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  delete env.timestamp
  t.is(validate(env).error, 'ERR_ENVELOPE_TIMESTAMP_INVALID')
})

test('envelope - validate() rejects array payload', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PING,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel'
  })
  env.payload = [1, 2, 3]
  t.is(validate(env).error, 'ERR_ENVELOPE_PAYLOAD_INVALID')
})

test('envelope - build() and validate() carry an actor token beside auth', (t) => {
  const env = build({ action: ACTIONS.WORKER_LIST, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', auth: 'app-token', actor: 'user-token' })
  t.is(env.auth, 'app-token')
  t.is(env.actor, 'user-token')
  t.ok(validate(env).valid)
  t.absent('actor' in build({ action: ACTIONS.WORKER_LIST, type: MESSAGE_TYPES.REQUEST, sender: 'gateway' }), 'absent unless given')

  for (const actor of [42, '', 'x'.repeat(8193)]) {
    t.is(validate({ ...env, actor }).error, 'ERR_ENVELOPE_ACTOR_INVALID', JSON.stringify(actor).slice(0, 12))
  }
})

test('envelope - build() and validate() carry a service account token and its reported approver', (t) => {
  const base = { action: ACTIONS.COMMAND_REQUEST, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', auth: 'app-token' }
  const env = build({ ...base, account: 'agent-token', approvedBy: 'ops@example.com' })
  t.is(env.auth, 'app-token')
  t.is(env.account, 'agent-token')
  t.is(env.approvedBy, 'ops@example.com')
  t.absent('actor' in env)
  t.ok(validate(env).valid)
  t.ok(validate({ ...env, approvedBy: 'x'.repeat(256) }).valid, '256 characters')
  const plain = build(base)
  t.absent('account' in plain, 'absent unless given')
  t.absent('approvedBy' in plain, 'absent unless given')

  const { isApprover, APPROVER_MAX_LENGTH } = require('../../envelope')
  t.ok(isApprover('x'.repeat(APPROVER_MAX_LENGTH)) && !isApprover('x'.repeat(APPROVER_MAX_LENGTH + 1)) && !isApprover('a\tb'), 'the one check every package uses')
  for (const account of [42, '', null, 'x'.repeat(8193)]) {
    t.is(validate({ ...env, account }).error, 'ERR_ENVELOPE_ACCOUNT_INVALID', JSON.stringify(account).slice(0, 12))
  }
  for (const approvedBy of [42, '', null, { by: 'x' }, 'x'.repeat(257), 'ops\nroot', 'ops\u0000']) {
    t.is(validate({ ...env, approvedBy }).error, 'ERR_ENVELOPE_APPROVED_BY_INVALID', JSON.stringify(approvedBy).slice(0, 12))
  }
})

test('envelope - validate() ignores a top-level field it does not define', (t) => {
  // What lets a newer caller add an optional field (as `account` and `approvedBy` were) without breaking an older Kernel.
  const env = build({ action: ACTIONS.WORKER_LIST, type: MESSAGE_TYPES.REQUEST, sender: 'gateway', auth: 'app-token' })
  t.ok(validate({ ...env, someFutureField: { any: 'shape' } }).valid)
})

test('envelope - validateFull() checks envelope + payload', (t) => {
  const env = build({
    action: ACTIONS.COMMAND_REQUEST,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway:client:1',
    payload: { command: 'reboot' }
  })
  t.ok(validateFull(env).valid, 'valid command request passes')

  const env2 = build({
    action: ACTIONS.COMMAND_REQUEST,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway:client:1',
    payload: {} // missing command field
  })
  const result = validateFull(env2)
  t.is(result.valid, false)
  t.is(result.error, 'ERR_PAYLOAD_COMMAND_REQUIRED')
})

test('envelope - match() checks action', (t) => {
  const env = build({
    action: ACTIONS.HEALTH_PONG,
    type: MESSAGE_TYPES.RESPONSE,
    sender: 'worker-1'
  })
  t.ok(match(env, ACTIONS.HEALTH_PONG))
  t.absent(match(env, ACTIONS.HEALTH_PING))
  t.absent(match(null, ACTIONS.HEALTH_PING))
})

test('envelope - buildResponse() creates linked response', (t) => {
  const req = build({
    action: ACTIONS.TELEMETRY_PULL,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'kernel:kernel:shard-1',
    deviceId: 'wm001'
  })

  const resp = buildResponse(req, ACTIONS.TELEMETRY_RESPONSE, { metrics: { hashrate: 90 } }, 'worker-1')
  t.is(resp.type, 'response')
  t.is(resp.action, 'telemetry.response')
  t.is(resp.sender, 'worker-1')
  t.is(resp.target, 'kernel:kernel:shard-1')
  t.is(resp.deviceId, 'wm001')
  t.alike(resp.payload, { metrics: { hashrate: 90 } })
})

test('envelope - serialize/deserialize round-trip', (t) => {
  const env = build({
    action: ACTIONS.COMMAND_REQUEST,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'gateway:client:1',
    deviceId: 'wm002',
    payload: { command: 'reboot', params: {} }
  })

  const buf = serialize(env)
  t.ok(Buffer.isBuffer(buf), 'serializes to Buffer')

  const restored = deserialize(buf)
  t.is(restored.id, env.id)
  t.is(restored.action, env.action)
  t.is(restored.sender, env.sender)
  t.is(restored.deviceId, env.deviceId)
  t.alike(restored.payload, env.payload)

  t.ok(validate(restored).valid, 'deserialized envelope is valid')
})

test('schemas - validatePayload identity.response', (t) => {
  t.ok(validatePayload('identity.response', {
    workerId: 'wrk-1',
    devices: [{ deviceId: 'wm001' }]
  }).valid)

  t.is(validatePayload('identity.response', {}).error, 'ERR_PAYLOAD_WORKER_ID_REQUIRED')
  t.is(validatePayload('identity.response', { workerId: 'wrk-1' }).error, 'ERR_PAYLOAD_DEVICES_REQUIRED')
  t.is(validatePayload('identity.response', { workerId: 'wrk-1', devices: [{}] }).error, 'ERR_PAYLOAD_DEVICE_INVALID at index 0')
})

test('schemas - validatePayload capability.response', (t) => {
  t.ok(validatePayload('capability.response', { contract: { capabilities: {}, metadata: {} } }).valid)
  t.is(validatePayload('capability.response', {}).error, 'ERR_PAYLOAD_CONTRACT_REQUIRED')
  t.is(validatePayload('capability.response', { contract: { metadata: {} } }).error, 'ERR_PAYLOAD_CONTRACT_CAPABILITIES_REQUIRED')
  t.is(validatePayload('capability.response', { contract: { capabilities: {} } }).error, 'ERR_PAYLOAD_CONTRACT_METADATA_REQUIRED')
})

test('schemas - validatePayload command.request', (t) => {
  t.ok(validatePayload('command.request', { command: 'reboot' }).valid)
  t.is(validatePayload('command.request', {}).error, 'ERR_PAYLOAD_COMMAND_REQUIRED')
})

test('schemas - validatePayload command.result', (t) => {
  t.ok(validatePayload('command.result', { commandId: 'abc', status: 'SUCCESS' }).valid)
  t.is(validatePayload('command.result', { status: 'SUCCESS' }).error, 'ERR_PAYLOAD_COMMAND_ID_REQUIRED')
  t.is(validatePayload('command.result', { commandId: 'abc' }).error, 'ERR_PAYLOAD_STATUS_REQUIRED')
})

test('schemas - validatePayload health.pong', (t) => {
  t.ok(validatePayload('health.pong', { status: 'OK' }).valid)
  t.is(validatePayload('health.pong', {}).error, 'ERR_PAYLOAD_STATUS_REQUIRED')
})

test('schemas - validatePayload state.response', (t) => {
  t.ok(validatePayload('state.response', { state: { wm001: {} } }).valid)
  t.is(validatePayload('state.response', {}).error, 'ERR_PAYLOAD_STATE_REQUIRED')
})

test('schemas - validatePayload unknown action accepts anything', (t) => {
  t.ok(validatePayload('identity.request', {}).valid) // no validator for requests
  t.ok(validatePayload('health.ping', {}).valid)
  t.ok(validatePayload('unknown.action', { anything: true }).valid)
})

test('schemas - validatePayload command.request accepts device scope by default', (t) => {
  t.ok(validatePayload('command.request', { command: 'reboot' }).valid)
  t.ok(validatePayload('command.request', { command: 'reboot', scope: 'device' }).valid)
})

test('schemas - validatePayload command.request rejects unknown scope', (t) => {
  t.is(
    validatePayload('command.request', { command: 'reboot', scope: 'galaxy' }).error,
    'ERR_PAYLOAD_SCOPE_INVALID'
  )
})

test('schemas - validatePayload command.request requires workerId for worker/rack scope', (t) => {
  t.is(
    validatePayload('command.request', { command: 'registerThing', scope: 'worker' }).error,
    'ERR_PAYLOAD_WORKER_ID_REQUIRED'
  )
  t.is(
    validatePayload('command.request', { command: 'rackReboot', scope: 'rack' }).error,
    'ERR_PAYLOAD_WORKER_ID_REQUIRED'
  )
  t.ok(
    validatePayload('command.request', {
      command: 'registerThing',
      scope: 'worker',
      workerId: 'wrk-1'
    }).valid
  )
})

test('schemas - validatePayload command.request validates targets[]', (t) => {
  t.ok(
    validatePayload('command.request', {
      command: 'forgetThings',
      scope: 'worker',
      workerId: 'wrk-1',
      targets: ['wm001', 'wm002']
    }).valid
  )
  t.is(
    validatePayload('command.request', {
      command: 'forgetThings',
      targets: 'not-an-array'
    }).error,
    'ERR_PAYLOAD_TARGETS_INVALID'
  )
  t.is(
    validatePayload('command.request', {
      command: 'forgetThings',
      targets: ['wm001', '']
    }).error,
    'ERR_PAYLOAD_TARGET_INVALID at index 1'
  )
})

test('schemas - validatePayload command.result accepts every state the CSM emits', (t) => {
  for (const status of ['QUEUED', 'DISPATCHED', 'EXECUTING', 'SUCCESS', 'FAILED', 'TIMEOUT', 'REJECTED']) {
    t.ok(validatePayload('command.result', { commandId: 'abc', status }).valid, `${status} is valid`)
  }
  t.is(
    validatePayload('command.result', { commandId: 'abc', status: 'FROBBED' }).error,
    'ERR_PAYLOAD_STATUS_INVALID'
  )
})

test('schemas - validatePayload command.status', (t) => {
  t.ok(validatePayload('command.status', { commandId: 'abc' }).valid)
  t.is(
    validatePayload('command.status', {}).error,
    'ERR_PAYLOAD_COMMAND_ID_REQUIRED'
  )
})

test('schemas - validatePayload command.status.response', (t) => {
  t.ok(
    validatePayload('command.status.response', {
      commandId: 'abc',
      status: 'QUEUED'
    }).valid
  )
  t.is(
    validatePayload('command.status.response', { commandId: 'abc' }).error,
    'ERR_PAYLOAD_STATUS_REQUIRED'
  )
  t.is(
    validatePayload('command.status.response', { commandId: 'abc', status: 'WHO_KNOWS' }).error,
    'ERR_PAYLOAD_STATUS_INVALID'
  )
})

test('schemas - validatePayload command.cancel', (t) => {
  t.ok(validatePayload('command.cancel', { commandId: 'abc' }).valid)
  t.is(
    validatePayload('command.cancel', {}).error,
    'ERR_PAYLOAD_COMMAND_ID_REQUIRED'
  )
})

test('schemas - validatePayload command.cancel.response', (t) => {
  t.ok(
    validatePayload('command.cancel.response', { commandId: 'abc', cancelled: true }).valid
  )
  t.ok(
    validatePayload('command.cancel.response', { commandId: 'abc', cancelled: false }).valid
  )
  t.is(
    validatePayload('command.cancel.response', { commandId: 'abc' }).error,
    'ERR_PAYLOAD_CANCELLED_REQUIRED'
  )
})

test('schemas - validatePayload action.push, push-batch and vote need no authPerms', (t) => {
  const payloads = [
    ['action.push', { action: 'reboot', voter: 'v', query: {}, params: [] }],
    ['action.push-batch', { batchActionsPayload: [], voter: 'v' }],
    ['action.vote', { id: 1, voter: 'v', approve: true }]
  ]
  for (const [action, payload] of payloads) {
    t.ok(validatePayload(action, payload).valid, action)
    // An older client still sends the field; it is ignored, not refused.
    t.ok(validatePayload(action, { ...payload, authPerms: ['miner:w'] }).valid, `${action} with a stray authPerms`)
    t.is(validatePayload(action, { ...payload, voter: undefined }).error, 'ERR_PAYLOAD_VOTER_REQUIRED', `${action} still needs a voter`)
  }
})

test('envelope - validate() accepts new command lifecycle actions', (t) => {
  for (const action of [
    ACTIONS.COMMAND_STATUS,
    ACTIONS.COMMAND_STATUS_RESPONSE,
    ACTIONS.COMMAND_CANCEL,
    ACTIONS.COMMAND_CANCEL_RESPONSE
  ]) {
    const env = build({
      action,
      type: action.endsWith('.response') ? MESSAGE_TYPES.RESPONSE : MESSAGE_TYPES.REQUEST,
      sender: 'gateway:client:1',
      payload: { commandId: 'abc', status: 'QUEUED', cancelled: false }
    })
    t.ok(validate(env).valid, `${action} envelope is valid`)
  }
})

test('envelope - MAX_ENVELOPE_BYTES is 4 MiB and isEnvelopeTooLarge checks bytes, not characters', (t) => {
  const { MAX_ENVELOPE_BYTES, isEnvelopeTooLarge } = require('../../envelope')
  t.is(MAX_ENVELOPE_BYTES, 4 * 1024 * 1024)
  t.is(isEnvelopeTooLarge(Buffer.alloc(MAX_ENVELOPE_BYTES)), false)
  t.is(isEnvelopeTooLarge(Buffer.alloc(MAX_ENVELOPE_BYTES + 1)), true)
  t.is(isEnvelopeTooLarge(Buffer.alloc(2048), 1024), true)
  t.is(isEnvelopeTooLarge(Buffer.alloc(1024), 1024), false)
  // 600 two-byte characters are 1200 bytes.
  t.is(isEnvelopeTooLarge('é'.repeat(600), 1024), true)
  t.is(isEnvelopeTooLarge(null), false)
})

test('envelope - resolveMaxEnvelopeBytes defaults and validates the configured limit', (t) => {
  const { MAX_ENVELOPE_BYTES, MAX_ENVELOPE_BYTES_CEILING, resolveMaxEnvelopeBytes } = require('../../envelope')
  t.is(resolveMaxEnvelopeBytes(), MAX_ENVELOPE_BYTES)
  t.is(resolveMaxEnvelopeBytes(null), MAX_ENVELOPE_BYTES)
  t.is(resolveMaxEnvelopeBytes(1024), 1024)
  t.is(resolveMaxEnvelopeBytes(MAX_ENVELOPE_BYTES_CEILING), MAX_ENVELOPE_BYTES_CEILING)
  for (const bad of [0, -1, 1023, 1.5, '4096', NaN, Infinity, MAX_ENVELOPE_BYTES_CEILING + 1, {}]) {
    t.exception(() => resolveMaxEnvelopeBytes(bad), /ERR_ENVELOPE_MAX_BYTES_INVALID/, `refuses ${String(bad)}`)
  }
})

test('envelope - the largest legitimate requests fit under MAX_ENVELOPE_BYTES', (t) => {
  const { MAX_ENVELOPE_BYTES } = require('../../envelope')
  const { LIMITS } = require('../../schemas')
  const token = 'x'.repeat(8192)
  const deviceId = (i) => `worker-${'w'.repeat(100)}:device-${i}`.slice(0, 128)
  // command.request-batch at its device limit, 128-character ids, a params block and every token at its maximum.
  const batch = build({
    action: ACTIONS.COMMAND_REQUEST_BATCH,
    type: MESSAGE_TYPES.REQUEST,
    sender: 'client',
    auth: token,
    actor: token,
    account: token,
    payload: {
      command: 'setPowerMode',
      deviceIds: Array.from({ length: LIMITS.commandBatch }, (_, i) => deviceId(i)),
      params: Object.fromEntries(Array.from({ length: LIMITS.params }, (_, i) => [`p${i}`, 'v'.repeat(64)]))
    }
  })
  t.is(validateFull(batch).valid, true)
  const size = serialize(batch).byteLength
  t.ok(size < MAX_ENVELOPE_BYTES / 4, `request-batch at its limits is ${size} bytes`)
  // rbac.apply with a large policy: 500 roles of 20 rules, 500 bindings of 50 subjects.
  const rbac = {
    roles: Array.from({ length: 500 }, (_, i) => ({ name: `role-${i}`, rules: Array.from({ length: 20 }, () => ({ resources: ['devices', 'actions'], verbs: ['read', 'write'] })) })),
    bindings: Array.from({ length: 500 }, (_, i) => ({ role: `role-${i}`, subjects: Array.from({ length: 50 }, (_, j) => ({ kind: 'User', name: `user-${i}-${j}` })) }))
  }
  const apply = build({ action: ACTIONS.RBAC_APPLY, type: MESSAGE_TYPES.REQUEST, sender: 'cli', auth: token, payload: { rbac } })
  t.ok(serialize(apply).byteLength < MAX_ENVELOPE_BYTES, `rbac.apply with a large policy is ${serialize(apply).byteLength} bytes`)
})
