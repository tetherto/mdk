'use strict'

const {
  VALID_COMMAND_SCOPES,
  COMMAND_SCOPES,
  VALID_COMMAND_RESULT_STATUSES
} = require('./actions')

/**
 * MDK Protocol — Per-Action Payload Validators
 *
 * Each function validates the payload of a specific action type.
 * Returns { valid: true } or { valid: false, error: 'ERR_...' }
 */

// Upper bounds on caller-supplied arrays, so one request cannot fan out into
// unbounded worker calls, store reads or approver writes.
const LIMITS = Object.freeze({
  targets: 1000,
  // command.request-batch devices, and command.status-batch commandIds
  commandBatch: 1000,
  devices: 10000,
  batchActions: 100,
  ids: 1000,
  queries: 50,
  // action.query: the most records one query may read (opts.limit).
  actionQueryResults: 1000,
  params: 256,
  logEntries: 1000,
  // Worker write.calls.response: calls per Worker, and the most approvals a
  // Worker may demand (a huge reqVotes would block an action forever).
  writeCalls: 10000,
  reqVotes: 10,
  // telemetry.pull query.workers: the Kernel resolves every listed Worker's
  // devices for authorization, so the list is bounded before that runs.
  workers: 1000,
  workerId: 256
})

function tooLong (arr, max, name) {
  if (arr.length > max) return { valid: false, error: `ERR_PAYLOAD_${name}_TOO_MANY: max ${max}` }
  return null
}

function requirePayloadObject (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  return null
}

function requireCommandId (payload) {
  const obj = requirePayloadObject(payload)
  if (obj) return obj
  if (!payload.commandId || typeof payload.commandId !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_COMMAND_ID_REQUIRED' }
  }
  return null
}

// Non-empty strings, none repeated: a device listed twice would get the command twice.
function distinctIds (ids, name, max = LIMITS.commandBatch, maxLength = Infinity) {
  const len = tooLong(ids, max, `${name}S`)
  if (len) return len
  const seen = new Set()
  for (let i = 0; i < ids.length; i++) {
    if (typeof ids[i] !== 'string' || !ids[i] || ids[i].length > maxLength) return { valid: false, error: `ERR_PAYLOAD_${name}_INVALID at index ${i}` }
    if (seen.has(ids[i])) return { valid: false, error: `ERR_PAYLOAD_${name}_DUPLICATE at index ${i}` }
    seen.add(ids[i])
  }
  return null
}

function requireStatus (payload) {
  if (!payload.status || typeof payload.status !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_STATUS_REQUIRED' }
  }
  if (!VALID_COMMAND_RESULT_STATUSES.has(payload.status)) {
    return { valid: false, error: 'ERR_PAYLOAD_STATUS_INVALID' }
  }
  return null
}

function validateIdentityResponse (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.workerId || typeof payload.workerId !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_WORKER_ID_REQUIRED' }
  }
  if (!Array.isArray(payload.devices)) {
    return { valid: false, error: 'ERR_PAYLOAD_DEVICES_REQUIRED' }
  }
  const devicesLen = tooLong(payload.devices, LIMITS.devices, 'DEVICES')
  if (devicesLen) return devicesLen
  for (let i = 0; i < payload.devices.length; i++) {
    const d = payload.devices[i]
    if (!d || typeof d !== 'object' || !d.deviceId || typeof d.deviceId !== 'string') {
      return { valid: false, error: `ERR_PAYLOAD_DEVICE_INVALID at index ${i}` }
    }
    if (d.metadata !== undefined && !_isMapping(d.metadata)) {
      return { valid: false, error: `ERR_PAYLOAD_DEVICE_METADATA_INVALID at index ${i}` }
    }
  }
  // Checked against each other (and the field types) by the Kernel on register.
  if (payload.metadataSchema !== undefined && payload.metadataSchema !== null && !_isMapping(payload.metadataSchema)) {
    return { valid: false, error: 'ERR_PAYLOAD_METADATA_SCHEMA_INVALID' }
  }
  return { valid: true }
}

function _isMapping (value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// The operators and limits are checked where the query runs
// (device-metadata assertDeviceQuery); this is the shape.
function validateDeviceQuery (payload) {
  if (payload === undefined || payload === null) return { valid: true }
  if (!_isMapping(payload)) return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  if (payload.query !== undefined && !_isMapping(payload.query)) return { valid: false, error: 'ERR_PAYLOAD_QUERY_INVALID' }
  if (payload.fields !== undefined && !_isMapping(payload.fields)) return { valid: false, error: 'ERR_PAYLOAD_FIELDS_INVALID' }
  if (payload.limit !== undefined && !Number.isInteger(payload.limit)) return { valid: false, error: 'ERR_PAYLOAD_LIMIT_INVALID' }
  return { valid: true }
}

function validateCapabilityResponse (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.contract || typeof payload.contract !== 'object' || Array.isArray(payload.contract)) {
    return { valid: false, error: 'ERR_PAYLOAD_CONTRACT_REQUIRED' }
  }
  const { capabilities, metadata } = payload.contract
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    return { valid: false, error: 'ERR_PAYLOAD_CONTRACT_CAPABILITIES_REQUIRED' }
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return { valid: false, error: 'ERR_PAYLOAD_CONTRACT_METADATA_REQUIRED' }
  }
  return { valid: true }
}

function validateTelemetryPull (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  // deviceId can come from envelope or payload — at least one must be set
  // query is optional
  const query = payload.query
  if (query !== undefined && query !== null && typeof query === 'object' && query.workers !== undefined) {
    if (!Array.isArray(query.workers)) return { valid: false, error: 'ERR_PAYLOAD_WORKERS_INVALID: must be an array of worker ids' }
    const ids = distinctIds(query.workers, 'WORKER_ID', LIMITS.workers, LIMITS.workerId)
    if (ids) return ids
  }
  return { valid: true }
}

function validateTelemetryResponse (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  return { valid: true }
}

function validateCommandRequest (payload) {
  const obj = requirePayloadObject(payload)
  if (obj) return obj
  if (!payload.command || typeof payload.command !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_COMMAND_REQUIRED' }
  }
  if (payload.scope !== undefined) {
    if (typeof payload.scope !== 'string' || !VALID_COMMAND_SCOPES.has(payload.scope)) {
      return { valid: false, error: 'ERR_PAYLOAD_SCOPE_INVALID' }
    }
    if (
      (payload.scope === COMMAND_SCOPES.WORKER || payload.scope === COMMAND_SCOPES.RACK) &&
      (typeof payload.workerId !== 'string' || !payload.workerId)
    ) {
      return { valid: false, error: 'ERR_PAYLOAD_WORKER_ID_REQUIRED' }
    }
  }
  if (payload.workerId !== undefined && typeof payload.workerId !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_WORKER_ID_INVALID' }
  }
  if (payload.targets !== undefined) {
    if (!Array.isArray(payload.targets)) {
      return { valid: false, error: 'ERR_PAYLOAD_TARGETS_INVALID' }
    }
    const targetsLen = tooLong(payload.targets, LIMITS.targets, 'TARGETS')
    if (targetsLen) return targetsLen
    for (let i = 0; i < payload.targets.length; i++) {
      if (typeof payload.targets[i] !== 'string' || !payload.targets[i]) {
        return { valid: false, error: `ERR_PAYLOAD_TARGET_INVALID at index ${i}` }
      }
    }
  }
  return { valid: true }
}

// The command/params rules of command.request, for a list of distinct devices.
function validateCommandRequestBatch (payload) {
  const obj = requirePayloadObject(payload)
  if (obj) return obj
  if (!payload.command || typeof payload.command !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_COMMAND_REQUIRED' }
  }
  if (!Array.isArray(payload.deviceIds) || !payload.deviceIds.length) {
    return { valid: false, error: 'ERR_PAYLOAD_DEVICE_IDS_REQUIRED' }
  }
  return distinctIds(payload.deviceIds, 'DEVICE_ID') || { valid: true }
}

function validateCommandStatusBatch (payload) {
  const obj = requirePayloadObject(payload)
  if (obj) return obj
  if (!Array.isArray(payload.commandIds) || !payload.commandIds.length) {
    return { valid: false, error: 'ERR_PAYLOAD_COMMAND_IDS_REQUIRED' }
  }
  return distinctIds(payload.commandIds, 'COMMAND_ID') || { valid: true }
}

function validateCommandResult (payload) {
  return requireCommandId(payload) || requireStatus(payload) || { valid: true }
}

function validateCommandStatus (payload) {
  return requireCommandId(payload) || { valid: true }
}

function validateCommandStatusResponse (payload) {
  return requireCommandId(payload) || requireStatus(payload) || { valid: true }
}

function validateCommandCancel (payload) {
  return requireCommandId(payload) || { valid: true }
}

function validateCommandCancelResponse (payload) {
  const err = requireCommandId(payload)
  if (err) return err
  if (typeof payload.cancelled !== 'boolean') {
    return { valid: false, error: 'ERR_PAYLOAD_CANCELLED_REQUIRED' }
  }
  return { valid: true }
}

function validateHealthPong (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.status || typeof payload.status !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_STATUS_REQUIRED' }
  }
  return { valid: true }
}

function validateStateResponse (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.state || typeof payload.state !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_STATE_REQUIRED' }
  }
  return { valid: true }
}

function validateActionPush (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.action || typeof payload.action !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_ACTION_REQUIRED' }
  }
  if (!payload.voter) {
    return { valid: false, error: 'ERR_PAYLOAD_VOTER_REQUIRED' }
  }
  if (!payload.query || typeof payload.query !== 'object' || Array.isArray(payload.query)) {
    return { valid: false, error: 'ERR_PAYLOAD_QUERY_REQUIRED' }
  }
  if (!Array.isArray(payload.params)) {
    return { valid: false, error: 'ERR_PAYLOAD_PARAMS_REQUIRED' }
  }
  return tooLong(payload.params, LIMITS.params, 'PARAMS') ||
    { valid: true }
}

function validateActionPushBatch (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!Array.isArray(payload.batchActionsPayload)) {
    return { valid: false, error: 'ERR_PAYLOAD_BATCH_ACTIONS_REQUIRED' }
  }
  if (!payload.voter) {
    return { valid: false, error: 'ERR_PAYLOAD_VOTER_REQUIRED' }
  }
  const len = tooLong(payload.batchActionsPayload, LIMITS.batchActions, 'BATCH_ACTIONS')
  if (len) return len
  for (let i = 0; i < payload.batchActionsPayload.length; i++) {
    const entry = payload.batchActionsPayload[i]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { valid: false, error: `ERR_PAYLOAD_BATCH_ACTION_INVALID at index ${i}` }
    }
    if (entry.params !== undefined && Array.isArray(entry.params) && entry.params.length > LIMITS.params) {
      return { valid: false, error: `ERR_PAYLOAD_PARAMS_TOO_MANY at index ${i}: max ${LIMITS.params}` }
    }
  }
  return { valid: true }
}

function validateActionGet (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.id) {
    return { valid: false, error: 'ERR_PAYLOAD_ID_REQUIRED' }
  }
  if (!payload.type || typeof payload.type !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_TYPE_REQUIRED' }
  }
  return { valid: true }
}

function validateActionGetBatch (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!Array.isArray(payload.ids)) {
    return { valid: false, error: 'ERR_PAYLOAD_IDS_REQUIRED' }
  }
  return tooLong(payload.ids, LIMITS.ids, 'IDS') || { valid: true }
}

const GROUP_BATCH_STRINGS = ['true', 'false']

function validateActionQuery (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!Array.isArray(payload.queries)) {
    return { valid: false, error: 'ERR_PAYLOAD_QUERIES_REQUIRED' }
  }
  const len = tooLong(payload.queries, LIMITS.queries, 'QUERIES')
  if (len) return len
  // The strings 'true' and 'false' are admitted too; the Kernel reads them as
  // the booleans.
  if (payload.groupBatch !== undefined && typeof payload.groupBatch !== 'boolean' && !GROUP_BATCH_STRINGS.includes(payload.groupBatch)) {
    return { valid: false, error: 'ERR_PAYLOAD_GROUP_BATCH_INVALID' }
  }
  if (payload.cursor !== undefined && typeof payload.cursor !== 'boolean') {
    return { valid: false, error: 'ERR_PAYLOAD_CURSOR_INVALID' }
  }
  for (let i = 0; i < payload.queries.length; i++) {
    const err = actionQueryEntryError(payload.queries[i])
    if (err) return { valid: false, error: `${err} at index ${i}` }
  }
  return { valid: true }
}

const ACTION_QUERY_RANGE_KEYS = ['gt', 'gte', 'lt', 'lte']

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// action.query entry: `filter` is a key range over action ids (integer
// timestamps), `opts` holds only `limit` and `reverse`. Other keys in either
// are ignored by the Kernel, which builds the store read itself.
function actionQueryEntryError (entry) {
  if (!isPlainObject(entry)) return 'ERR_PAYLOAD_QUERY_INVALID'
  if (entry.filter !== undefined && entry.filter !== null) {
    if (!isPlainObject(entry.filter)) return 'ERR_PAYLOAD_QUERY_FILTER_INVALID'
    for (const key of ACTION_QUERY_RANGE_KEYS) {
      const value = entry.filter[key]
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
        return `ERR_PAYLOAD_QUERY_FILTER_INVALID: ${key} must be a non-negative integer`
      }
    }
  }
  if (entry.opts !== undefined && entry.opts !== null) {
    if (!isPlainObject(entry.opts)) return 'ERR_PAYLOAD_QUERY_OPTS_INVALID'
    const { limit, reverse } = entry.opts
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.actionQueryResults)) {
      return `ERR_PAYLOAD_QUERY_LIMIT_INVALID: integer 1-${LIMITS.actionQueryResults}`
    }
    if (reverse !== undefined && typeof reverse !== 'boolean') return 'ERR_PAYLOAD_QUERY_OPTS_INVALID: reverse must be a boolean'
  }
  return null
}

function validateActionVote (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.id) {
    return { valid: false, error: 'ERR_PAYLOAD_ID_REQUIRED' }
  }
  if (!payload.voter) {
    return { valid: false, error: 'ERR_PAYLOAD_VOTER_REQUIRED' }
  }
  if (typeof payload.approve !== 'boolean') {
    return { valid: false, error: 'ERR_PAYLOAD_APPROVE_REQUIRED' }
  }
  return { valid: true }
}

function validateCommandLog (payload) {
  if (payload === undefined || payload === null) return { valid: true }
  if (typeof payload !== 'object') return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  for (const name of ['start', 'end']) {
    const value = payload[name]
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      return { valid: false, error: `ERR_PAYLOAD_${name.toUpperCase()}_INVALID` }
    }
  }
  if (payload.limit !== undefined && (!Number.isInteger(payload.limit) || payload.limit < 1 || payload.limit > LIMITS.logEntries)) {
    return { valid: false, error: `ERR_PAYLOAD_LIMIT_INVALID: integer 1-${LIMITS.logEntries}` }
  }
  return { valid: true }
}

function validateActionCancelBatch (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!Array.isArray(payload.ids)) {
    return { valid: false, error: 'ERR_PAYLOAD_IDS_REQUIRED' }
  }
  if (!payload.voter) {
    return { valid: false, error: 'ERR_PAYLOAD_VOTER_REQUIRED' }
  }
  return tooLong(payload.ids, LIMITS.ids, 'IDS') || { valid: true }
}

function validateWriteCallsRequest (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!payload.action || typeof payload.action !== 'string') {
    return { valid: false, error: 'ERR_PAYLOAD_ACTION_REQUIRED' }
  }
  if (!payload.query || typeof payload.query !== 'object' || Array.isArray(payload.query)) {
    return { valid: false, error: 'ERR_PAYLOAD_QUERY_REQUIRED' }
  }
  if (!Array.isArray(payload.params)) {
    return { valid: false, error: 'ERR_PAYLOAD_PARAMS_REQUIRED' }
  }
  return { valid: true }
}

function validateWriteCallsResponse (payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'ERR_PAYLOAD_NOT_OBJECT' }
  }
  if (!Array.isArray(payload.calls)) {
    return { valid: false, error: 'ERR_PAYLOAD_CALLS_REQUIRED' }
  }
  if (!Number.isInteger(payload.reqVotes) || payload.reqVotes < 1 || payload.reqVotes > LIMITS.reqVotes) {
    return { valid: false, error: `ERR_PAYLOAD_REQ_VOTES_INVALID: integer 1-${LIMITS.reqVotes}` }
  }
  const len = tooLong(payload.calls, LIMITS.writeCalls, 'CALLS')
  if (len) return len
  for (let i = 0; i < payload.calls.length; i++) {
    const call = payload.calls[i]
    if (!call || typeof call !== 'object' || Array.isArray(call) || !call.id || typeof call.id !== 'string') {
      return { valid: false, error: `ERR_PAYLOAD_CALL_INVALID at index ${i}` }
    }
    if (call.tags !== undefined && !Array.isArray(call.tags)) {
      return { valid: false, error: `ERR_PAYLOAD_CALL_TAGS_INVALID at index ${i}` }
    }
  }
  return { valid: true }
}

// spec.rbac itself is validated by @tetherto/mdk-rbac when it is applied; this
// only checks the envelope carries one (null applies the empty, deny-all policy).
function validateRbacApply (payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Object.hasOwn(payload, 'rbac')) {
    return { valid: false, error: 'ERR_PAYLOAD_RBAC_REQUIRED' }
  }
  const { rbac } = payload
  if (rbac !== null && (typeof rbac !== 'object' || Array.isArray(rbac))) {
    return { valid: false, error: 'ERR_PAYLOAD_RBAC_INVALID: rbac must be a mapping or null' }
  }
  return { valid: true }
}

// Sign-in and identity payloads: shape only, the issuer checks the rest. A
// missing string field is reported by name; values are never echoed back.
function _strings (...fields) {
  return (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { valid: false, error: 'ERR_PAYLOAD_INVALID: expected an object' }
    for (const f of fields) {
      if (typeof payload[f] !== 'string' || payload[f].length === 0 || payload[f].length > 8192) {
        return { valid: false, error: `ERR_PAYLOAD_FIELD_REQUIRED: ${f}` }
      }
    }
    return { valid: true }
  }
}

function validateAuthToken (payload) {
  const base = _strings('assertion')(payload)
  if (!base.valid) return base
  if (payload.bind !== undefined && typeof payload.bind !== 'boolean') return { valid: false, error: 'ERR_PAYLOAD_INVALID: bind must be a boolean' }
  return { valid: true }
}

/**
 * Map of action → payload validator
 * Actions not listed here have no payload constraints (empty payload OK)
 */
const PAYLOAD_VALIDATORS = {
  'identity.response': validateIdentityResponse,
  'capability.response': validateCapabilityResponse,
  'telemetry.pull': validateTelemetryPull,
  'device.query': validateDeviceQuery,
  'telemetry.response': validateTelemetryResponse,
  'command.request': validateCommandRequest,
  'command.request-batch': validateCommandRequestBatch,
  'command.result': validateCommandResult,
  'command.status': validateCommandStatus,
  'command.status-batch': validateCommandStatusBatch,
  'command.status.response': validateCommandStatusResponse,
  'command.cancel': validateCommandCancel,
  'command.cancel.response': validateCommandCancelResponse,
  'command.log': validateCommandLog,
  'health.pong': validateHealthPong,
  'state.response': validateStateResponse,
  'action.push': validateActionPush,
  'action.push-batch': validateActionPushBatch,
  'action.get': validateActionGet,
  'action.get-batch': validateActionGetBatch,
  'action.query': validateActionQuery,
  'action.vote': validateActionVote,
  'action.cancel-batch': validateActionCancelBatch,
  'rbac.apply': validateRbacApply,
  'auth.login': _strings('username', 'password'),
  'auth.refresh': _strings('refreshToken'),
  'auth.token': validateAuthToken,
  'auth.logout': _strings('refreshToken'),
  'auth.delegate': _strings('token', 'to'),
  'identity.user.upsert': _strings('name'),
  'identity.user.delete': _strings('name'),
  'identity.sa.upsert': _strings('name', 'publicKey'),
  'identity.sa.delete': _strings('name'),
  'write.calls.request': validateWriteCallsRequest,
  'write.calls.response': validateWriteCallsResponse
}

/**
 * Validate a payload for a given action
 * @param {string} action - The protocol action
 * @param {object} payload - The payload to validate
 * @returns {{ valid: boolean, error?: string }}
 */
function validatePayload (action, payload) {
  const validator = PAYLOAD_VALIDATORS[action]
  if (!validator) return { valid: true } // no validator = accept any payload
  return validator(payload)
}

module.exports = {
  LIMITS,
  validatePayload,
  validateIdentityResponse,
  validateCapabilityResponse,
  validateDeviceQuery,
  validateTelemetryPull,
  validateTelemetryResponse,
  validateCommandRequest,
  validateCommandRequestBatch,
  validateCommandResult,
  validateCommandStatus,
  validateCommandStatusBatch,
  validateCommandStatusResponse,
  validateCommandCancel,
  validateCommandCancelResponse,
  validateCommandLog,
  validateHealthPong,
  validateStateResponse,
  validateActionPush,
  validateActionPushBatch,
  validateActionGet,
  validateActionGetBatch,
  validateActionQuery,
  validateActionVote,
  validateActionCancelBatch,
  validateWriteCallsRequest,
  validateWriteCallsResponse,
  PAYLOAD_VALIDATORS
}
