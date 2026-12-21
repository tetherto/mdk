'use strict'

const crypto = require('crypto')
const { PROTOCOL_VERSION, MESSAGE_TYPES, ACTIONS } = require('./actions')
const { validatePayload } = require('./schemas')

const VALID_ACTIONS = new Set(Object.values(ACTIONS))
const VALID_TYPES = new Set(Object.values(MESSAGE_TYPES))
// `approvedBy` is logged as reported and shown to people: one line of text.
// Every package that carries one checks it with isApprover, so the rule
// lives here alone.
const APPROVER_MAX_LENGTH = 256
const CONTROL_CHARS = /\p{Cc}/u

// The largest serialized request an HRPC listener (the Kernel's, a Worker's)
// parses. The heaviest legitimate request, a command.request-batch at its
// 1000-device limit with params, or an rbac.apply policy, stays well under
// 1 MiB; 4 MiB leaves room while bounding what one request costs in
// JSON.parse, validation and the handlers after it.
//
// It does not bound what a listener receives: @hyperswarm/rpc hands over the
// request only once the whole message is buffered, and has no size option of
// its own. That is bounded by the transport: @hyperswarm/secret-stream frames
// each message with a 24-bit length, so one request is at most 16 MiB - 1 byte
// (16777215, encryption tag included), and a sender refuses to write a bigger one.
const MAX_ENVELOPE_BYTES = 4 * 1024 * 1024
// The ceiling a component may raise its own limit to. Above the transport's
// 16 MiB frame a higher limit changes nothing: no bigger request arrives.
const MAX_ENVELOPE_BYTES_CEILING = 64 * 1024 * 1024

/**
 * Resolve a component's configured request-size limit: undefined or null
 * gives MAX_ENVELOPE_BYTES; anything but an integer from 1024 to 64 MiB throws.
 * @param {number} [value]
 * @returns {number}
 */
function resolveMaxEnvelopeBytes (value) {
  if (value === undefined || value === null) return MAX_ENVELOPE_BYTES
  if (!Number.isInteger(value) || value < 1024 || value > MAX_ENVELOPE_BYTES_CEILING) {
    throw new Error(`ERR_ENVELOPE_MAX_BYTES_INVALID: maxEnvelopeBytes must be an integer from 1024 to ${MAX_ENVELOPE_BYTES_CEILING}`)
  }
  return value
}

/**
 * True when a received request buffer is over the limit: check it before
 * deserialize() and refuse with ERR_ENVELOPE_TOO_LARGE. The buffer is already
 * in memory; this bounds the parse and what follows, not the receipt.
 * @param {Buffer|Uint8Array|string} buf
 * @param {number} [max=MAX_ENVELOPE_BYTES]
 * @returns {boolean}
 */
function isEnvelopeTooLarge (buf, max = MAX_ENVELOPE_BYTES) {
  const size = typeof buf === 'string' ? Buffer.byteLength(buf) : (buf && buf.byteLength) || 0
  return size > max
}

function isApprover (value) {
  return typeof value === 'string' && value !== '' && value.length <= APPROVER_MAX_LENGTH && !CONTROL_CHARS.test(value)
}

/**
 * Build a new MDK Protocol envelope
 * @param {object} opts
 * @param {string} opts.action - Protocol action (e.g., 'telemetry.pull')
 * @param {string} opts.type - Message type: request | response | event
 * @param {string} opts.sender - Sender identity (e.g., 'kernel:kernel:shard-1')
 * @param {string|null} [opts.target] - Target identity
 * @param {string|null} [opts.deviceId] - Target device ID
 * @param {object} [opts.payload] - Message payload
 * @param {string} [opts.id] - Optional override for message ID
 * @param {string} [opts.auth] - The caller's access token
 * @param {string} [opts.actor] - The operator's access token, for a caller acting on their behalf
 * @param {string} [opts.account] - A service account's access token, for a caller serving that account's request
 * @param {string} [opts.approvedBy] - The operator `account` reports approved this request
 * @returns {object} MDK Protocol envelope
 */
function build (opts) {
  if (!opts.action) throw new Error('ERR_ENVELOPE_ACTION_REQUIRED')
  if (!opts.type) throw new Error('ERR_ENVELOPE_TYPE_REQUIRED')
  if (!opts.sender) throw new Error('ERR_ENVELOPE_SENDER_REQUIRED')

  return {
    id: opts.id || crypto.randomUUID(),
    version: PROTOCOL_VERSION,
    type: opts.type,
    action: opts.action,
    sender: opts.sender,
    target: opts.target || null,
    deviceId: opts.deviceId || null,
    timestamp: Date.now(),
    payload: opts.payload || {},
    // The caller's access token (see @tetherto/mdk-identity). Top level, so no
    // action's payload ever carries or forwards it.
    ...(opts.auth ? { auth: opts.auth } : {}),
    // The operator's access token, when the caller (an app) acts for the user
    // its Gateway route authenticated. Authorized beside `auth`, never instead.
    ...(opts.actor ? { actor: opts.actor } : {}),
    // A service account's access token, when the caller (an app) serves a
    // request that account made (an agent through the MCP server). For the
    // write-command log only: it authorizes nothing.
    ...(opts.account ? { account: opts.account } : {}),
    // Who `account` reports approved the request. Recorded as reported, beside
    // a verified account only; never checked, never authorizes.
    ...(opts.approvedBy ? { approvedBy: opts.approvedBy } : {})
  }
}

/**
 * Validate an incoming envelope has the required structure
 * @param {object} envelope - Raw envelope to validate
 * @returns {{ valid: boolean, error?: string }}
 */
function validate (envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { valid: false, error: 'ERR_ENVELOPE_NOT_OBJECT' }
  }

  if (!envelope.id || typeof envelope.id !== 'string') {
    return { valid: false, error: 'ERR_ENVELOPE_ID_MISSING' }
  }

  if (!envelope.version || typeof envelope.version !== 'string') {
    return { valid: false, error: 'ERR_ENVELOPE_VERSION_MISSING' }
  }

  if (!envelope.type || !VALID_TYPES.has(envelope.type)) {
    return { valid: false, error: 'ERR_ENVELOPE_TYPE_INVALID' }
  }

  if (!envelope.action || typeof envelope.action !== 'string') {
    return { valid: false, error: 'ERR_ENVELOPE_ACTION_INVALID' }
  }

  if (!VALID_ACTIONS.has(envelope.action)) {
    return { valid: false, error: 'ERR_ENVELOPE_ACTION_UNKNOWN' }
  }

  if (!envelope.sender || typeof envelope.sender !== 'string') {
    return { valid: false, error: 'ERR_ENVELOPE_SENDER_INVALID' }
  }

  if (!envelope.timestamp || typeof envelope.timestamp !== 'number') {
    return { valid: false, error: 'ERR_ENVELOPE_TIMESTAMP_INVALID' }
  }

  if (envelope.payload !== undefined && envelope.payload !== null) {
    if (typeof envelope.payload !== 'object' || Array.isArray(envelope.payload)) {
      return { valid: false, error: 'ERR_ENVELOPE_PAYLOAD_INVALID' }
    }
  }

  if (envelope.auth !== undefined && (typeof envelope.auth !== 'string' || envelope.auth.length > 8192)) {
    return { valid: false, error: 'ERR_ENVELOPE_AUTH_INVALID' }
  }

  if (envelope.actor !== undefined && (typeof envelope.actor !== 'string' || !envelope.actor || envelope.actor.length > 8192)) {
    return { valid: false, error: 'ERR_ENVELOPE_ACTOR_INVALID' }
  }

  if (envelope.account !== undefined && (typeof envelope.account !== 'string' || !envelope.account || envelope.account.length > 8192)) {
    return { valid: false, error: 'ERR_ENVELOPE_ACCOUNT_INVALID' }
  }

  if (envelope.approvedBy !== undefined && !isApprover(envelope.approvedBy)) {
    return { valid: false, error: 'ERR_ENVELOPE_APPROVED_BY_INVALID' }
  }

  return { valid: true }
}

/**
 * Validate envelope structure AND payload for the given action
 * @param {object} envelope
 * @returns {{ valid: boolean, error?: string }}
 */
function validateFull (envelope) {
  const envResult = validate(envelope)
  if (!envResult.valid) return envResult

  const payloadResult = validatePayload(envelope.action, envelope.payload)
  if (!payloadResult.valid) return payloadResult

  return { valid: true }
}

/**
 * Check if an envelope matches an expected action
 * @param {object} envelope
 * @param {string} expectedAction - e.g. ACTIONS.IDENTITY_RESPONSE
 * @returns {boolean}
 */
function match (envelope, expectedAction) {
  return envelope && envelope.action === expectedAction
}

/**
 * Build a response envelope from a request envelope
 * @param {object} requestEnvelope - Original request
 * @param {string} action - Response action
 * @param {object} payload - Response payload
 * @param {string} sender - Response sender identity
 * @returns {object} Response envelope
 */
function buildResponse (requestEnvelope, action, payload, sender) {
  return build({
    action,
    type: MESSAGE_TYPES.RESPONSE,
    sender,
    target: requestEnvelope.sender,
    deviceId: requestEnvelope.deviceId,
    payload
  })
}

/**
 * Serialize an envelope to a Buffer for transport
 * @param {object} envelope
 * @returns {Buffer}
 */
function serialize (envelope) {
  return Buffer.from(JSON.stringify(envelope))
}

/**
 * Deserialize a Buffer back to an envelope
 * @param {Buffer} buf
 * @returns {object}
 */
function deserialize (buf) {
  return JSON.parse(buf.toString())
}

module.exports = {
  APPROVER_MAX_LENGTH,
  MAX_ENVELOPE_BYTES,
  MAX_ENVELOPE_BYTES_CEILING,
  resolveMaxEnvelopeBytes,
  isEnvelopeTooLarge,
  isApprover,
  build,
  validate,
  validateFull,
  match,
  buildResponse,
  serialize,
  deserialize
}
