'use strict'

const async = require('async')
const crypto = require('crypto')
const mingo = require('mingo')
const {
  ACTION_NEG_VOTES_THRESHOLD,
  PUSH_ACTIONS_BATCH_LIMIT,
  BATCH_ACTION_QUERY_WINDOW_MS
} = require('./constants')
const { createActionCallerProxy } = require('./caller-proxy')
const { assertSafeQuery, assertSafeProjection } = require('./query-guard')
const { redactSecrets } = require('./redact')

const isNil = (value) => value === null || value === undefined

const AUTHZ_PREFIX = 'authz!'

/**
 * Action Manager
 *
 * Handles the action approval lifecycle at the Kernel layer.
 * Methods mirror legacy Worker kernel RPC handlers but are invoked
 * via MDK protocol envelopes (action.push, action.vote, etc.).
 */
class ActionManager {
  /**
   * @param {object} opts
   * @param {import('@tetherto/svc-facs-action-approver')} opts.actionApprover
   * @param {import('./action-caller')} opts.actionCaller
   * @param {object} [opts.authzStore] - a Hyperbee (sub) keeping, per action,
   *   the principals whose push or approving vote spec.rbac allowed. Without
   *   it (or without `canWriteAs`) approved actions are not re-checked when
   *   they execute.
   * @param {(principal: { identity: object, actor?: object|null }, deviceId: string|undefined) => boolean} [opts.canWriteAs]
   *   - whether the principal may write the device under the policy in force now
   */
  constructor (opts) {
    this._actionApprover = opts.actionApprover
    this._actionCaller = opts.actionCaller
    this._store = opts.store
    this._actionIntvlMs = opts.actionIntvlMs
    this._authzStore = opts.authzStore || null
    this._canWriteAs = opts.canWriteAs || null
  }

  async start () {
    await this._actionApprover.initDb(this._store)
    this._actionApprover.initWrk(createActionCallerProxy(this._actionCaller, {
      beforeCall: (action, params, targets) => this._reauthorize(action, params, targets)
    }))
    this._actionApprover.startInterval(this._actionIntvlMs)
  }

  /**
   * The devices in an action's targets (`{ workerId: { calls: [{ id }] } }`)
   * that `canWrite` refuses. Each call is checked against the devices it
   * really writes (ActionCaller.writeTargets): its own device, or every
   * device of the Worker a rack action runs on.
   */
  _deniedCalls (action, targets, canWrite) {
    const denied = new Set()
    for (const workerId in targets || {}) {
      for (const call of targets[workerId].calls || []) {
        const devices = this._actionCaller.writeTargets(action, workerId, call)
        if (devices.length === 0) {
          if (!canWrite(undefined)) denied.add(`worker ${workerId}`)
          continue
        }
        for (const deviceId of devices) if (!canWrite(deviceId)) denied.add(deviceId)
      }
    }
    return [...denied]
  }

  /**
   * @param {object} req
   * @param {{ canWrite?: (deviceId: string) => boolean, principal?: { identity: object, actor?: object|null } }} [opts]
   *   - the caller's device rule from spec.rbac: a push reaching any device it
   *   may not write is refused whole. Without it (in-process calls) every
   *   device may be written. `principal` is recorded so the action is checked
   *   again, against the policy then in force, when it executes.
   */
  async pushAction (req, opts = {}) {
    const { query, action, params, voter, batchActionUID } = req

    const { targets, requiredPerms } = await this._actionCaller.getWriteCalls(query, action, params)

    if (opts.canWrite) {
      const denied = this._deniedCalls(action, targets, opts.canWrite)
      if (denied.length) return { id: null, errors: [`ERR_KERNEL_ACTION_FORBIDDEN: may not write ${denied.join(', ')}`] }
    }

    let reqVotes = 1
    let callCount = 0
    const errors = []
    for (const workerId in targets) {
      const entry = targets[workerId]
      reqVotes = entry.reqVotes > reqVotes ? entry.reqVotes : reqVotes
      delete entry.reqVotes
      callCount += entry.calls.length

      if (!entry.calls.length) {
        errors.push(`${workerId}: ${entry.error || 'ERR_KERNEL_ACTION_CALLS_EMPTY'}`)
      }
    }
    if (callCount === 0) {
      errors.push('ERR_KERNEL_ACTION_CALLS_EMPTY')
      return { id: null, errors }
    }

    const data = await this._actionApprover.pushAction({
      action,
      payload: [params, targets, requiredPerms],
      voter,
      reqVotesPos: reqVotes,
      reqVotesNeg: ACTION_NEG_VOTES_THRESHOLD,
      batchActionUID
    })
    if (opts.principal) await this._recordPrincipal(data.id, opts.principal)
    return { id: data.id, data, errors }
  }

  async pushActionsBatch (req, opts) {
    const { batchActionsPayload, voter, batchActionUID, suffix } = req
    const batchTs = Date.now()
    if (!Array.isArray(batchActionsPayload)) {
      throw new Error('ERR_PAYLOAD_INVALID')
    }

    return await async.mapLimit(
      batchActionsPayload,
      PUSH_ACTIONS_BATCH_LIMIT,
      async ({ query, action, params }) => {
        return await this.pushAction({
          query,
          action,
          params,
          voter,
          ...(batchActionUID
            ? { batchActionUID: `${batchTs}-${batchActionUID}${suffix ? `-${suffix}` : ''}` }
            : {})
        }, opts)
      }
    )
  }

  async getAction (req) {
    const { id, type } = req
    const { data } = await this._actionApprover.getAction(type, id)
    return this._unpackActionData(data)
  }

  async getActionsBatch (req) {
    const { ids } = req

    const res = await Promise.all(ids.map(async (id) => {
      const types = ['voting', 'ready', 'executing', 'done']
      const queryRes = await Promise.allSettled(
        types.map(t => this._actionApprover.getAction(t, id))
      )

      for (let i = 0; i < types.length; i++) {
        const type = types[i]
        const entry = queryRes[i]
        if (entry.status === 'fulfilled') {
          return { type, action: this._unpackActionData(entry.value.data) }
        }
      }

      return null
    }))

    return res.filter(Boolean)
  }

  async cancelActionsBatch (req) {
    const { ids, voter } = req
    return await this._actionApprover.cancelActionsBatch({ ids, voter })
  }

  /**
   * @param {object} req
   * @param {{ canWrite?: (deviceId: string) => boolean, principal?: { identity: object, actor?: object|null } }} [opts]
   *   - the voter's device rule from spec.rbac: a vote on an action that writes
   *   any device the voter may not write is refused. Without it (in-process
   *   calls) every vote is allowed. An approving voter's `principal` is
   *   recorded, like the pusher's, for the check at execution.
   */
  async voteAction (req, opts = {}) {
    const { id, voter, approve } = req
    const { data } = await this._actionApprover.getAction('voting', id)
    if (opts.canWrite) {
      const denied = this._deniedCalls(data.action, data.payload[1], opts.canWrite)
      if (denied.length) throw new Error(`ERR_KERNEL_ACTION_FORBIDDEN: may not write ${denied.join(', ')}`)
    }

    if (approve && opts.principal) await this._recordPrincipal(id, opts.principal)
    await this._actionApprover.voteAction({ id, voter, approve })
    return 1
  }

  // ─── Authorization at execution ───────────────────────────────
  //
  // spec.rbac is checked when an action is pushed and on each vote, but an
  // approved action can wait for votes and then for the approver's interval.
  // The principals those checks allowed are kept per action, and checked
  // again against the policy in force when the action executes: a policy
  // narrowed in between stops it. An action pushed in-process (no principal)
  // has nothing to re-check. Each principal is the identity (and the operator
  // an app acted for) as its token named it at push or vote time.

  // Each principal is its own key, `authz!<actionId>!<digest>`: a single put,
  // never a read-modify-write of a shared record, so two approving votes that
  // arrive together both land (a shared record lost one of them, and that voter
  // then went unchecked at execution). The digest of the principal makes a
  // repeated vote by the same caller rewrite its own key rather than add one.
  async _recordPrincipal (actionId, principal) {
    if (!this._authzStore || !this._canWriteAs || isNil(actionId)) return
    const entry = { identity: principal.identity, actor: principal.actor || null }
    const value = JSON.stringify(entry)
    const digest = crypto.createHash('sha256').update(value).digest('hex').slice(0, 32)
    await this._authzStore.put(`${this._authzPrefix(actionId)}${digest}`, Buffer.from(value))
  }

  _authzPrefix (actionId) {
    return `${AUTHZ_PREFIX}${actionId}!`
  }

  /**
   * Called by the approver, through the caller proxy, before an approved
   * action runs. Throws ERR_KERNEL_ACTION_FORBIDDEN when a recorded
   * principal may no longer write a device the action targets; the approver
   * then marks the action FAILED and nothing reaches a Worker.
   */
  async _reauthorize (action, params, targets) {
    if (!this._authzStore || !this._canWriteAs) return
    const opts = Array.isArray(params) ? params[params.length - 1] : null
    const actionId = opts && typeof opts === 'object' ? opts.actionId : undefined
    if (isNil(actionId)) return

    const prefix = this._authzPrefix(actionId)
    const principals = []
    const keys = []
    for await (const node of this._authzStore.createReadStream({ gt: prefix, lt: `${prefix}\xff` })) {
      keys.push(node.key)
      principals.push(JSON.parse(node.value.toString()))
    }
    if (!principals.length) return
    // Executed once: the records are not needed again whatever the outcome.
    for (const key of keys) await this._authzStore.del(key)

    for (const principal of principals) {
      const denied = this._deniedCalls(action, targets, (deviceId) => this._canWriteAs(principal, deviceId))
      if (denied.length) {
        const who = principal.actor ? `${principal.actor.sub} (via ${principal.identity.sub})` : principal.identity.sub
        throw new Error(`ERR_KERNEL_ACTION_FORBIDDEN: ${who} may no longer write ${denied.join(', ')}`)
      }
    }
  }

  async queryActions (req) {
    const { queries, suffix, groupBatch = false } = req

    if (!Array.isArray(queries)) {
      throw new Error('ERR_QUERIES_INVALID')
    }

    queries.forEach(query => {
      if (!query || !query.type || typeof query.type !== 'string') {
        throw new Error('ERR_QUERIES_TYPE_INVALID')
      }
      assertSafeQuery(query.query)
      assertSafeProjection(query.fields)
    })

    const res = {}
    await async.mapLimit(queries, 25, async ({ type, filter, opts, query, fields }) => {
      const actions = await this._queryActionsByType(type, filter, opts, groupBatch)
      res[type] = this._filterData(actions, { query, fields, suffix })
    })
    return res
  }

  // Shapes a stored record for a caller. Params are redacted here, before any
  // caller query filter runs, so secrets can neither be read nor probed.
  _unpackActionData (data) {
    data.requiredPerms = data.payload[2]
    data.targets = data.payload[1]
    data.params = redactSecrets(data.payload[0])
    delete data.payload
    return data
  }

  async _getActionsFromQueryStream (queryStream) {
    const res = []
    for await (const entry of queryStream) {
      this._unpackActionData(entry)
      for (const target of Object.values(entry.targets)) {
        target.calls?.forEach(call => {
          delete call.tags
        })
      }
      res.push(entry)
    }
    return res
  }

  async _getActionsByBatchUID (batchUID, type) {
    const timestamp = batchUID.split('-')[0]
    const range = {
      gte: Number(timestamp),
      lte: Number(timestamp) + BATCH_ACTION_QUERY_WINDOW_MS
    }
    const queryStream = this._actionApprover.query(type, range)
    const actions = await this._getActionsFromQueryStream(queryStream)
    return actions.filter(action => action.batchActionUID === batchUID)
  }

  _getOneActionPerBatch (actions) {
    const existingBatch = new Set()
    const result = []
    for (const action of actions) {
      if (!action.batchActionUID) {
        result.push(action)
      } else if (!existingBatch.has(action.batchActionUID)) {
        existingBatch.add(action.batchActionUID)
        result.push(action)
      }
    }
    return result
  }

  async _groupBatchActions (filteredActions, type) {
    const groupedActions = []
    await async.mapLimit(
      filteredActions,
      10,
      async (action) => {
        const batchActionUID = action.batchActionUID
        if (batchActionUID) {
          const actions = await this._getActionsByBatchUID(batchActionUID, type)
          groupedActions.push({
            batchActionUID,
            id: batchActionUID.split('-')[0],
            actions
          })
        } else {
          groupedActions.push(action)
        }
      }
    )
    return groupedActions
  }

  async _queryActionsByType (type, filter, opts, groupBatch = false) {
    const queryStream = this._actionApprover.query(type, filter, opts)
    const res = await this._getActionsFromQueryStream(queryStream)
    if (!groupBatch) return res
    const filteredActions = this._getOneActionPerBatch(res)
    return await this._groupBatchActions(filteredActions, type)
  }

  _filterData (data, req = {}) {
    if (!isNil(req.query) || !isNil(req.fields)) {
      const query = new mingo.Query(req.query || {})
      data = query.find(data, req.fields || {}).all()
    }
    if (req.suffix) {
      data = data.filter(item => item.batchActionUID?.endsWith(req.suffix))
    }
    return data
  }
}

module.exports = { ActionManager }
