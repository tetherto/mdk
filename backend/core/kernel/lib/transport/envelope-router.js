'use strict'

const { validateFull: validateEnvelope } = require('../protocol/envelope')
const { ACTIONS } = require('../protocol/actions')
const { WORKER_QUERY_TYPES } = require('../modules/telemetry-collector')

// The error a caller gets for an exception a handler threw. MDK errors carry
// an `ERR_` code and are meant for the caller. Anything else (a TypeError, a
// store or dependency failure) can name internals, so it is reported as a
// bare code and its message stays in the debug log. Shared with the HRPC
// listener, so the two cannot drift.
function publicErrorMessage (err) {
  const message = err && typeof err.message === 'string' ? err.message : ''
  return /^ERR_[A-Z0-9_]+/.test(message) ? message : 'ERR_KERNEL_INTERNAL'
}

// Approval identity. An app acting for an operator (a verified `actor` token)
// votes as that operator. Otherwise a caller granted `actions: delegate` (an app
// voting for the user it authenticated) names the voter in the payload; any
// other caller votes as its own identity, so one account cannot pose as several
// voters to satisfy reqVotes > 1. In-process calls (no caller) keep the payload
// voter.
function _voterFor (payload, auth) {
  if (!auth) return payload.voter
  if (auth.actor) return auth.actor.sub
  if (payload.voter && auth.authorizer.canDelegate(auth.identity)) return payload.voter
  return auth.identity.sub
}

function _withVoter (payload, auth) {
  return { ...payload, voter: _voterFor(payload, auth) }
}

/**
 * Shared envelope routing for Kernel listeners (HRPC).
 *
 * `caller` is set by a transport that authenticated the peer:
 * `{ publicKey: hex }`. A request from a caller is authorized by
 * `deps.authorizer` (access token in `envelope.auth`, evaluated against
 * spec.rbac), and the token's identity replaces self-asserted identity
 * (requester, non-delegate voter). With an `envelope.actor` token (an app
 * acting for the operator its Gateway route authenticated) both must be
 * allowed, and the operator is the requester and voter, recorded `via` the app.
 * With an `envelope.account` token (an app serving a service account's
 * request, such as an agent's MCP call) the account is the requester in the
 * write-command log, `via` the app, with the `approvedBy` it reported; it is
 * never a voter or authorized as one. Without a caller (in-process calls) every
 * action is allowed. A caller with no authorizer to check it is refused.
 *
 * @param {object} envelope
 * @param {object} deps
 * @param {import('../modules/command-dispatcher')} deps.dispatcher
 * @param {import('../modules/telemetry-collector')} deps.telemetryCollector
 * @param {import('../modules/worker-registry')} deps.registry
 * @param {import('../modules/device-metadata/store').DeviceMetadataStore} [deps.deviceMetadata]
 * @param {import('../modules/action-manager')} deps.actionManager
 * @param {import('@tetherto/mdk-rbac').PolicyStore} [deps.rbac]
 * @param {import('@tetherto/mdk-identity').TokenIssuer} [deps.identity]
 * @param {import('./authorizer').KernelAuthorizer} [deps.authorizer]
 */
async function routeEnvelope (envelope, deps, caller) {
  const validation = validateEnvelope(envelope)
  if (!validation.valid) return { error: validation.error }

  let auth = null
  let requester
  if (caller) {
    if (!deps.authorizer) return { error: 'ERR_KERNEL_NO_AUTHORIZER' }
    const decision = await deps.authorizer.authorize(envelope, caller)
    // Who asked, for the write-command log: the token's subject (else the
    // transport key) and the roles spec.rbac binds to it; with an operator or
    // a service account, that identity, via the app that served them. An
    // approver is recorded only as a verified account reported it.
    const callerId = decision.sub || caller.publicKey
    const via = { requesterId: callerId, roles: decision.roles || [] }
    if (decision.actorSub) requester = { requesterId: decision.actorSub, roles: decision.actorRoles || [], via }
    else if (decision.accountSub) requester = { requesterId: decision.accountSub, roles: decision.accountRoles || [], via, ...(envelope.approvedBy ? { approvedBy: envelope.approvedBy } : {}) }
    else requester = { requesterId: callerId, roles: decision.roles || [] }
    if (!decision.allowed) {
      // Every command.request attempt is logged, refused ones included.
      if (envelope.action === ACTIONS.COMMAND_REQUEST) await deps.dispatcher.recordAttempt(envelope, requester, { error: decision.error })
      if (envelope.action === ACTIONS.COMMAND_REQUEST_BATCH) {
        for (const one of deps.dispatcher.splitBatch(envelope)) await deps.dispatcher.recordAttempt(one, requester, { error: decision.error })
      }
      return { error: decision.error }
    }
    if (decision.identity) auth = { identity: decision.identity, actor: decision.actor || null, authorizer: deps.authorizer }
  }

  const { dispatcher, telemetryCollector, registry, deviceMetadata, actionManager, rbac } = deps
  // The devices an action push resolves to are only known once workers answer:
  // check each then, and again for each vote on the stored action. The
  // principal is kept with the action so it is checked once more, against the
  // policy then in force, when the approved action executes.
  const pushOpts = auth
    ? {
        canWrite: (deviceId) => auth.authorizer.canWriteDevice(auth.identity, deviceId, auth.actor),
        principal: { identity: auth.identity, actor: auth.actor || null }
      }
    : undefined

  if (envelope.action.startsWith('auth.') || envelope.action.startsWith('identity.')) {
    return _routeIdentity(envelope, deps.identity, caller)
  }

  switch (envelope.action) {
    case ACTIONS.COMMAND_REQUEST:
      return dispatcher.dispatch(envelope, requester)
    case ACTIONS.COMMAND_REQUEST_BATCH:
      return dispatcher.dispatchBatch(envelope, requester)
    case ACTIONS.COMMAND_STATUS:
      return dispatcher.getStatus(envelope.payload && envelope.payload.commandId)
    case ACTIONS.COMMAND_STATUS_BATCH:
      return dispatcher.getStatusBatch(envelope.payload && envelope.payload.commandIds)
    case ACTIONS.COMMAND_CANCEL:
      return dispatcher.cancel(envelope.payload && envelope.payload.commandId)
    case ACTIONS.COMMAND_LOG:
      return dispatcher.getLog(envelope.payload)
    case ACTIONS.TELEMETRY_PULL: {
      const query = envelope.payload && envelope.payload.query
      // A Worker-scoped read: a merged type, or any type naming the workers to ask.
      if (!envelope.deviceId && query && (WORKER_QUERY_TYPES.has(query.type) || Array.isArray(query.workers))) return telemetryCollector.pullWorkers(query)
      return telemetryCollector.pull(envelope.deviceId, query)
    }
    case ACTIONS.STATE_PULL:
      return telemetryCollector.pullState(envelope.deviceId)
    case ACTIONS.WORKER_LIST: {
      const workers = registry.listWorkers().map((w) => {
        const metadataSchema = deviceMetadata && deviceMetadata.schemaOf(w.workerId)
        return metadataSchema ? { ...w, metadataSchema } : w
      })
      if (!caller) return { workers }
      return { workers: workers.map(({ rpcKey, ...w }) => auth && auth.authorizer.canReadWorker(auth.identity, w.workerId, auth.actor) ? { ...w, rpcKey } : w) }
    }
    case ACTIONS.DEVICE_CAPABILITIES:
      return { capabilities: registry.getCapabilities(envelope.deviceId) }
    case ACTIONS.DEVICE_QUERY: {
      if (!deviceMetadata) return { error: 'ERR_DEVICE_METADATA_UNAVAILABLE' }
      // Devices the caller may not read are dropped before the query runs.
      const canRead = auth ? (deviceId) => auth.authorizer.canReadDevice(auth.identity, deviceId, auth.actor) : null
      try {
        return { devices: deviceMetadata.query(envelope.payload || {}, canRead) }
      } catch (err) {
        return { error: err.message }
      }
    }
    case ACTIONS.WORKER_TERMINATE: {
      const { workerId } = envelope.payload || {}
      if (!workerId) return { error: 'ERR_WORKER_ID_REQUIRED' }
      await registry.terminate(workerId)
      if (deviceMetadata) await deviceMetadata.delete(workerId)
      return { status: 'TERMINATED', workerId }
    }
    case ACTIONS.ACTION_PUSH:
      return actionManager.pushAction(_withVoter(envelope.payload, auth), pushOpts)
    case ACTIONS.ACTION_PUSH_BATCH:
      return actionManager.pushActionsBatch(_withVoter(envelope.payload, auth), pushOpts)
    case ACTIONS.ACTION_GET:
      return actionManager.getAction(envelope.payload)
    case ACTIONS.ACTION_GET_BATCH:
      return actionManager.getActionsBatch(envelope.payload)
    case ACTIONS.ACTION_QUERY:
      return actionManager.queryActions(envelope.payload)
    case ACTIONS.ACTION_VOTE:
      return actionManager.voteAction(_withVoter(envelope.payload, auth), pushOpts)
    case ACTIONS.ACTION_CANCEL_BATCH:
      return actionManager.cancelActionsBatch(_withVoter(envelope.payload, auth))
    case ACTIONS.RBAC_GET:
      if (!rbac) return { error: 'ERR_KERNEL_NO_RBAC' }
      // With the policy, every subject's token version: a Gateway or MCP server
      // in another process polls this, and refuses tokens the issuer would.
      return { record: rbac.info(), ...(deps.identity ? { tokenVersions: deps.identity.tokenVersions() } : {}) }
    case ACTIONS.RBAC_APPLY: {
      if (!rbac) return { error: 'ERR_KERNEL_NO_RBAC' }
      try {
        const { changed, record } = await rbac.apply(envelope.payload.rbac, {
          source: 'apply',
          ...(auth ? { by: (auth.actor || auth.identity).sub } : {}),
          ...(auth && auth.actor ? { via: auth.identity.sub } : {})
        })
        return { changed, version: record.version, appliedAt: record.appliedAt, ...(changed ? { previous: record.previous } : {}) }
      } catch (err) {
        // A refused policy leaves the one in force untouched; hand back every problem.
        return { error: err.message, ...(err.errors ? { errors: err.errors } : {}) }
      }
    }
    default:
      return { error: `ERR_UNKNOWN_ACTION: ${envelope.action}` }
  }
}

// The token issuer's actions. Its errors are part of the reply (`{ error }`),
// like a refused policy; nothing a caller sent (a password) is echoed back.
async function _routeIdentity (envelope, identity, caller) {
  if (!identity) return { error: 'ERR_KERNEL_NO_IDENTITY' }
  const p = envelope.payload || {}
  const callerKey = caller ? caller.publicKey : undefined
  try {
    switch (envelope.action) {
      case ACTIONS.AUTH_LOGIN:
        return await identity.login({ username: p.username, password: p.password })
      case ACTIONS.AUTH_REFRESH:
        return await identity.refresh({ refreshToken: p.refreshToken, cnf: callerKey })
      case ACTIONS.AUTH_TOKEN:
        // A service account's tokens are bound to the HRPC caller that signed in,
        // unless it asks for bearer tokens to hand to another channel (an agent's HTTP client).
        return await identity.token({ assertion: p.assertion, cnf: p.bind === false ? undefined : callerKey })
      case ACTIONS.AUTH_LOGOUT:
        return await identity.logout({ refreshToken: p.refreshToken })
      case ACTIONS.AUTH_JWKS:
        return identity.jwks()
      case ACTIONS.AUTH_DELEGATE:
        // Possession of the user's or service account's token is the authority:
        // what comes back is narrower (one app, as its actor or account only,
        // short-lived), so no caller token.
        return await identity.delegate({ token: p.token, to: p.to })
      case ACTIONS.IDENTITY_USER_LIST:
        return { users: await identity.listUsers() }
      case ACTIONS.IDENTITY_USER_UPSERT:
        return await identity.upsertUser({ name: p.name, email: p.email, groups: p.groups, password: p.password, disabled: p.disabled })
      case ACTIONS.IDENTITY_USER_DELETE:
        return { deleted: await identity.deleteUser(p.name) }
      case ACTIONS.IDENTITY_SA_LIST:
        return { serviceAccounts: await identity.listServiceAccounts() }
      case ACTIONS.IDENTITY_SA_UPSERT:
        return await identity.upsertServiceAccount({ name: p.name, publicKey: p.publicKey })
      case ACTIONS.IDENTITY_SA_DELETE:
        return { deleted: await identity.deleteServiceAccount(p.name) }
      case ACTIONS.IDENTITY_KEYS_ROTATE:
        return await identity.rotateSigningKey()
      default:
        return { error: `ERR_UNKNOWN_ACTION: ${envelope.action}` }
    }
  } catch (err) {
    // The issuer's ERR_ codes are for the caller; anything else (a store or
    // dependency failure) could name internals, so it goes out as a bare code.
    return { error: publicErrorMessage(err) }
  }
}

module.exports = { routeEnvelope, publicErrorMessage }
