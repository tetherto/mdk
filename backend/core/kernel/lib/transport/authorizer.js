'use strict'

const EventEmitter = require('events')
const debug = require('debug')('mdk:kernel:authz')
const { KERNEL_ACTIONS, PUBLIC_KERNEL_ACTIONS, deviceName, workerName } = require('@tetherto/mdk-rbac')
const { identityFromClaims } = require('@tetherto/mdk-identity')
const { ACTIONS } = require('../protocol/actions')

// `account` is for the write-command log alone, so only a command request reads
// it: the reads of a long-lived request keep working once its token expires.
const ACCOUNT_ACTIONS = [ACTIONS.COMMAND_REQUEST, ACTIONS.COMMAND_REQUEST_BATCH]

/**
 * Authorization for every HRPC request the Kernel serves.
 *
 *   1. Sign-in actions (auth.*) pass: the issuer authenticates them itself.
 *   2. Every other action needs an access token in `envelope.auth`, issued by
 *      this Kernel and, when bound, bound to the caller's transport key.
 *   3. With `envelope.actor` (an app acting for the user its Gateway route
 *      authenticated), the operator's token must be a current, delegated user
 *      token from this issuer (auth.delegate), handed to the very service
 *      account that sent `envelope.auth`. The operator's own access token is
 *      refused there: it is never meant to reach an app.
 *   4. With `envelope.account` on a command request, the service account the
 *      caller serves the request for (an agent whose MCP call an app runtime forwards) must be a
 *      current service account token from this issuer, bound to no transport
 *      key, and delegated (auth.delegate) to the very service account that sent
 *      `envelope.auth`. The account's own access token is refused there: it is
 *      never meant to reach an app. It is recorded, never authorized: it is not evaluated against
 *      spec.rbac and gains nothing the caller does not hold. `actor` and
 *      `account` together are refused: a request is served for one identity.
 *      Every other action ignores `account`.
 *   5. The token's identity, and the operator's, is evaluated against the
 *      spec.rbac in force; both must be allowed. Each is evaluated as the
 *      action's resource and verb (KERNEL_ACTIONS) for each instance it touches:
 *      a device as family/brand/worker/device, a worker as family/brand/worker.
 *      A command scoped to a worker or rack, or a telemetry read listing
 *      workers, is checked for every device each worker owns; a command sent
 *      to a list of devices is checked for each, and allowed only when all
 *      are; a command referenced by id (or a list of them) against its target.
 *
 * Anything that cannot be resolved (an unknown device, a worker not ready yet)
 * is evaluated without an instance name, so a rule scoped by resourceNames
 * never matches it. Every decision is emitted as a 'decision' event.
 */
class KernelAuthorizer extends EventEmitter {
  /**
   * @param {object} deps
   * @param {import('@tetherto/mdk-identity').TokenIssuer} deps.identity
   * @param {import('@tetherto/mdk-rbac').PolicyStore} deps.rbac
   * @param {object} deps.registry - WorkerRegistry: resolveWorkerForDevice, nameParts, devicesOf
   *   (a registry without them resolves no names, so only unscoped rules match)
   * @param {object} [deps.stateMachine] - CommandStateMachine: getState, for command.status / command.cancel
   */
  constructor ({ identity, rbac, registry, stateMachine }) {
    super()
    this.identity = identity
    this.rbac = rbac
    this.registry = registry
    this.stateMachine = stateMachine || null
  }

  _deviceName (deviceId) {
    if (!deviceId) return undefined
    const resolved = this.registry.resolveWorkerForDevice?.(deviceId)
    const parts = resolved && this.registry.nameParts?.(resolved.workerId)
    if (!parts) return undefined
    try {
      return deviceName({ ...parts, device: deviceId })
    } catch {
      return undefined // an id that cannot be a name segment: unscoped rules only
    }
  }

  _workerName (workerId) {
    const parts = workerId && this.registry.nameParts?.(workerId)
    if (!parts) return undefined
    try {
      return workerName(parts)
    } catch {
      return undefined
    }
  }

  /** Every device a worker owns, by name; [undefined] when it owns none or is unknown. */
  _workerDevices (workerId) {
    const names = (this.registry.devicesOf?.(workerId) || []).map((d) => this._deviceName(d))
    return names.length ? names : [undefined]
  }

  /** The devices a command targets, by name; [undefined] when it is unknown. */
  async _commandDevices (commandId) {
    const state = this.stateMachine && commandId ? await this.stateMachine.getState(commandId) : null
    if (!state) return [undefined]
    return state.scope === 'worker' || state.scope === 'rack' ? this._workerDevices(state.workerId) : [this._deviceName(state.deviceId)]
  }

  async _names (spec, envelope) {
    const p = envelope.payload || {}
    switch (spec.name) {
      case 'device':
        if (envelope.action === 'command.request' && (p.scope === 'worker' || p.scope === 'rack')) return this._workerDevices(p.workerId)
        if (envelope.action === 'command.request-batch') return p.deviceIds.map((deviceId) => this._deviceName(deviceId))
        if (envelope.action === 'telemetry.pull' && !envelope.deviceId && Array.isArray(p.query && p.query.workers)) {
          // The protocol caps the list and refuses a repeat in it
          // (ERR_PAYLOAD_WORKER_ID_DUPLICATE); de-duplicate here too, so a repeated
          // Worker never multiplies the policy checks below.
          return [...new Set([...new Set(p.query.workers)].flatMap((workerId) => this._workerDevices(workerId)))]
        }
        return [this._deviceName(envelope.deviceId)]
      case 'command': {
        if (envelope.action === 'command.status-batch') {
          const names = []
          for (const commandId of p.commandIds) names.push(...await this._commandDevices(commandId))
          return names.length ? names : [undefined]
        }
        return this._commandDevices(p.commandId)
      }
      case 'worker':
        return [this._workerName(p.workerId)]
      case 'each':
        // No instance up front: _refusal only asks for some rule that covers
        // the resource, and the route checks each device it would answer with
        // (canReadDevice), leaving out the ones it may not read.
        return []
      default:
        return [undefined]
    }
  }

  _decide (identity, envelope, result, actor, account) {
    const policy = this.rbac.current()
    const decision = {
      action: envelope.action,
      kind: identity && identity.kind,
      sub: identity && identity.sub,
      // The roles spec.rbac binds to the caller, for the write-command log.
      ...(identity ? { roles: policy.rolesFor(identity) } : {}),
      // The operator the caller acts for, once their token verified.
      ...(actor ? { actorSub: actor.sub, actorRoles: policy.rolesFor(actor) } : {}),
      // The service account the caller serves, once its token verified: for the log only.
      ...(account ? { accountSub: account.sub, accountRoles: policy.rolesFor(account) } : {}),
      ...result
    }
    const onBehalf = decision.actorSub || decision.accountSub
    debug('%s %s%s %s %s', decision.allowed ? 'allow' : 'deny', onBehalf ? `${onBehalf} via ` : '', decision.sub || '-', decision.action, decision.reason)
    this.emit('decision', decision)
    return decision
  }

  // The first instance `identity` may not act on, as a refusal; null when it may act on all.
  // An `each` action names no instance: it needs a rule for the resource and verb, scoped or not.
  _refusal (policy, identity, spec, names) {
    if (spec.name === 'each') {
      const request = { resource: spec.resource, verb: spec.verb }
      if (policy.allowsSome(identity, request)) return null
      const d = policy.evaluate(identity, request)
      return { reason: d.reason, policyVersion: d.policyVersion, resource: spec.resource, target: spec.resource }
    }
    for (const resourceName of names) {
      const request = { resource: spec.resource, verb: spec.verb, ...(resourceName ? { resourceName } : {}) }
      const d = policy.evaluate(identity, request)
      if (!d.allowed) {
        return {
          reason: d.reason,
          policyVersion: d.policyVersion,
          resource: spec.resource,
          ...(resourceName ? { resourceName } : {}),
          target: resourceName ? `${spec.resource} ${resourceName}` : spec.resource
        }
      }
    }
    return null
  }

  // The operator a caller acts for: a user token from this issuer, current,
  // delegated (auth.delegate) to exactly the caller's identity, and bound to no
  // transport key. The operator's own access token, a service account's, or one
  // delegated to another app never stands in for an operator.
  _actor (token, identity) {
    const claims = this.identity.verify(token, { presenter: identity.sub })
    if (claims.kind !== 'user' || claims.cnf || claims.azp !== identity.sub) {
      throw Object.assign(new Error('not a user token delegated to this caller'), { code: 'ERR_IDENTITY_TOKEN_CLAIMS' })
    }
    return identityFromClaims(claims)
  }

  // The service account a caller serves a request for: a service account token
  // from this issuer, current, delegated (auth.delegate) to exactly the caller's
  // identity, and bound to no transport key. The account's own access token, a
  // user's, or one delegated to another app never stands in for it, so an app
  // never holds a token it could replay at a front door as the account.
  _account (token, identity) {
    const claims = this.identity.verify(token, { presenter: identity.sub })
    if (claims.kind !== 'serviceaccount' || claims.cnf || claims.azp !== identity.sub) {
      throw Object.assign(new Error('not a service account token delegated to this caller'), { code: 'ERR_IDENTITY_TOKEN_CLAIMS' })
    }
    return identityFromClaims(claims)
  }

  /**
   * With `envelope.actor` (an app acting for the operator its Gateway route
   * authenticated), the operator is verified and evaluated too: the action is
   * allowed only when spec.rbac allows both the caller and the operator. With
   * `envelope.account` (an app serving a service account's request) the
   * account is verified and named in the decision (`accountSub`,
   * `accountRoles`), but not evaluated.
   *
   * @param {object} envelope - a validated request envelope
   * @param {{ publicKey: string }} caller - the HRPC caller
   * @returns {Promise<{ allowed: boolean, identity?: object, actor?: object, reason: string, error?: string }>}
   */
  async authorize (envelope, caller) {
    if (PUBLIC_KERNEL_ACTIONS.includes(envelope.action)) return this._decide(null, envelope, { allowed: true, reason: 'sign-in' })

    if (!envelope.auth) {
      return this._decide(null, envelope, { allowed: false, reason: 'no-token', error: `ERR_KERNEL_TOKEN_REQUIRED: ${envelope.action} needs an access token` })
    }
    let claims
    try {
      claims = this.identity.verify(envelope.auth, { cnf: caller && caller.publicKey })
    } catch (err) {
      return this._decide(null, envelope, { allowed: false, reason: 'bad-token', error: `ERR_KERNEL_TOKEN_INVALID: ${err.code || err.message}` })
    }
    const identity = identityFromClaims(claims)

    const accountToken = ACCOUNT_ACTIONS.includes(envelope.action) ? envelope.account : undefined
    if (envelope.actor && accountToken) {
      return this._decide(identity, envelope, { allowed: false, reason: 'bad-account', error: 'ERR_KERNEL_ACCOUNT_INVALID: actor and account together' })
    }

    let actor = null
    if (envelope.actor) {
      try {
        actor = this._actor(envelope.actor, identity)
      } catch (err) {
        return this._decide(identity, envelope, { allowed: false, reason: 'bad-actor', error: `ERR_KERNEL_ACTOR_INVALID: ${err.code || err.message}` })
      }
    }

    let account = null
    if (accountToken) {
      try {
        account = this._account(accountToken, identity)
      } catch (err) {
        return this._decide(identity, envelope, { allowed: false, reason: 'bad-account', error: `ERR_KERNEL_ACCOUNT_INVALID: ${err.code || err.message}` })
      }
    }

    const spec = KERNEL_ACTIONS[envelope.action]
    if (!spec) return this._decide(identity, envelope, { allowed: false, reason: 'unmapped', error: `ERR_KERNEL_ACTION_FORBIDDEN: ${envelope.action}` }, actor, account)

    const policy = this.rbac.current()
    const names = await this._names(spec, envelope)
    const refused = this._refusal(policy, identity, spec, names)
    if (refused) {
      const { target, ...rest } = refused
      return this._decide(identity, envelope, { allowed: false, ...rest, error: `ERR_KERNEL_ACTION_FORBIDDEN: ${identity.sub} may not ${spec.verb} ${target}` }, actor, account)
    }
    if (actor) {
      const actorRefused = this._refusal(policy, actor, spec, names)
      if (actorRefused) {
        const { target, ...rest } = actorRefused
        return this._decide(identity, envelope, { allowed: false, ...rest, error: `ERR_KERNEL_ACTION_FORBIDDEN: ${actor.sub} (via ${identity.sub}) may not ${spec.verb} ${target}` }, actor)
      }
    }
    return this._decide(identity, envelope, { allowed: true, reason: 'matched', identity, ...(actor ? { actor } : {}), policyVersion: policy.version, resource: spec.resource }, actor, account)
  }

  /**
   * Whether `identity` (and the operator it acts for, if any) may write the
   * device: for checking the devices an action push resolves to.
   */
  canWriteDevice (identity, deviceId, actor) {
    const resourceName = this._deviceName(deviceId)
    const request = { resource: 'devices', verb: 'write', ...(resourceName ? { resourceName } : {}) }
    const policy = this.rbac.current()
    return policy.allows(identity, request) && (!actor || policy.allows(actor, request))
  }

  /** Whether `identity` (and the operator it acts for, if any) may read the device. */
  canReadDevice (identity, deviceId, actor) {
    const resourceName = this._deviceName(deviceId)
    const request = { resource: 'devices', verb: 'read', ...(resourceName ? { resourceName } : {}) }
    const policy = this.rbac.current()
    return policy.allows(identity, request) && (!actor || policy.allows(actor, request))
  }

  /** Whether `identity` (and the operator it acts for, if any) may read the worker, its RPC key included. */
  canReadWorker (identity, workerId, actor) {
    const resourceName = this._workerName(workerId)
    const request = { resource: 'workers', verb: 'read', ...(resourceName ? { resourceName } : {}) }
    const policy = this.rbac.current()
    return policy.allows(identity, request) && (!actor || policy.allows(actor, request))
  }

  /** Whether `identity` may name another voter (`actions: delegate`). */
  canDelegate (identity) {
    return this.rbac.current().allows(identity, { resource: 'actions', verb: 'delegate' })
  }
}

module.exports = { KernelAuthorizer }
