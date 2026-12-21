'use strict'

const async = require('async')
const crypto = require('crypto')
const mingo = require('mingo')
const {
  ACTION_NEG_VOTES_THRESHOLD,
  PUSH_ACTIONS_BATCH_LIMIT,
  BATCH_ACTION_QUERY_WINDOW_MS,
  ACTION_QUERY_DEFAULT_LIMIT,
  ACTION_QUERY_MAX_LIMIT,
  ACTION_QUERY_MAX_GROUP_BATCHES,
  BATCH_ACTION_QUERY_SCAN_LIMIT,
  ACTION_QUERY_READ_BUDGET
} = require('./constants')
const { createActionCallerProxy } = require('./caller-proxy')

// The types _warnCutShort has warned about, process-wide and bounded.
const cutShortWarned = new Set()
const CUT_SHORT_WARNED_MAX = 1000
const { assertSafeQuery, assertSafeProjection } = require('./query-guard')
const { redactSecrets } = require('./redact')

const isNil = (value) => value === null || value === undefined

const AUTHZ_PREFIX = 'authz!'

const RANGE_KEYS = ['gt', 'gte', 'lt', 'lte']

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** `spans` sorted by start, with overlapping and touching ones joined. */
function mergeSpans (spans) {
  const out = []
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1]
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else out.push({ ...span })
  }
  return out
}

/**
 * The parts of `spans` that `covered` does not already hold. Both are merged
 * span lists over integer ids, so a gap is bounded by the neighbouring id.
 */
function subtractSpans (spans, covered) {
  if (!covered.length) return spans
  const out = []
  for (const span of spans) {
    let start = span.start
    for (const gap of covered) {
      if (gap.end < start) continue
      if (gap.start > span.end) break
      if (gap.start > start) out.push({ start, end: gap.start - 1 })
      start = Math.max(start, gap.end + 1)
      if (start > span.end) break
    }
    if (start <= span.end) out.push({ start, end: span.end })
  }
  return out
}

// Whether an id falls inside the range the caller's filter asked for. The
// store applies the range to the query's own read; this is for the records
// groupBatch reaches past that read, which the store was never asked for.
function withinRange (range, id) {
  if (!range) return true
  return (range.gt === undefined || id > range.gt) && (range.gte === undefined || id >= range.gte) &&
    (range.lt === undefined || id < range.lt) && (range.lte === undefined || id <= range.lte)
}

/**
 * Builds the store read for one action.query entry. Nothing the caller sent
 * reaches the store as is: the range keeps only integer gt/gte/lt/lte, and
 * the read options are only a clamped limit and a boolean reverse.
 */
function buildQueryRange (filter) {
  if (isNil(filter)) return undefined
  if (!isPlainObject(filter)) throw new Error('ERR_QUERY_INVALID: filter must be an object')
  const range = {}
  for (const key of RANGE_KEYS) {
    const value = filter[key]
    if (value === undefined) continue
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`ERR_QUERY_INVALID: filter.${key} must be a non-negative integer`)
    }
    range[key] = value
  }
  return range
}

function buildQueryOpts (opts) {
  if (!isNil(opts) && !isPlainObject(opts)) throw new Error('ERR_QUERY_INVALID: opts must be an object')
  const limit = opts?.limit
  return {
    limit: Number.isInteger(limit) && limit >= 1 ? Math.min(limit, ACTION_QUERY_MAX_LIMIT) : ACTION_QUERY_DEFAULT_LIMIT,
    reverse: opts?.reverse === true
  }
}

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
    await this._forgetEnded()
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
    const res = await this._actionApprover.cancelActionsBatch({ ids, voter })
    await this._forgetEnded(res.filter((r) => r.success).map((r) => r.id))
    return res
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
    // A rejecting vote ends the action; an approving one that lost a race with a
    // cancel has just recorded a principal for an action already in `done`.
    try {
      await this._actionApprover.voteAction({ id, voter, approve })
    } finally {
      await this._forgetEnded([id])
    }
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

  async _records (prefix) {
    const nodes = []
    for await (const node of this._authzStore.createReadStream({ gt: prefix, lt: `${prefix}\xff` })) nodes.push(node)
    return nodes
  }

  // One batch: deleted one at a time, a backlog of 20000 records took 10x longer and held ~60 MB.
  async _deleteRecords (keys) {
    if (!keys.length) return
    const batch = this._authzStore.batch()
    for (const key of keys) await batch.del(key)
    await batch.flush()
  }

  async _recordedActionIds () {
    const nodes = await this._records(AUTHZ_PREFIX)
    return [...new Set(nodes.map(({ key }) => Number(key.split('!')[1])))]
  }

  // An action cancelled or voted down never executes, so _reauthorize never
  // consumes its records. They go once the approver holds the action in
  // `done`, where it has ended for good. Nothing short of that is trusted:
  // deleting the records of an action that can still execute would make
  // _reauthorize skip its check. Without ids (at start) every recorded action
  // is looked at, for records a crash or a Kernel before this cleanup left.
  async _forgetEnded (ids) {
    if (!this._authzStore) return
    try {
      const keys = await async.mapLimit(ids || await this._recordedActionIds(), 25, async (id) => {
        try {
          await this._actionApprover.getAction('done', id)
        } catch (err) {
          if (err.message === 'ERR_ACTION_ID_NOT_FOUND') return []
          throw err
        }
        return (await this._records(this._authzPrefix(id))).map(({ key }) => key)
      })
      await this._deleteRecords(keys.flat())
    } catch (err) {
      // Housekeeping: a store failure is reported, never turned into a failed cancel, vote or start.
      console.warn(`[mdk-kernel] action authz cleanup: ${err.message}`)
    }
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

    const nodes = await this._records(this._authzPrefix(actionId))
    if (!nodes.length) return
    const principals = nodes.map(({ value }) => JSON.parse(value.toString()))
    // Executed once: the records are not needed again whatever the outcome.
    await this._deleteRecords(nodes.map(({ key }) => key))

    for (const principal of principals) {
      const denied = this._deniedCalls(action, targets, (deviceId) => this._canWriteAs(principal, deviceId))
      if (denied.length) {
        const who = principal.actor ? `${principal.actor.sub} (via ${principal.identity.sub})` : principal.identity.sub
        throw new Error(`ERR_KERNEL_ACTION_FORBIDDEN: ${who} may no longer write ${denied.join(', ')}`)
      }
    }
  }

  // Without cursor the answer has no place to say a read stopped at its limit,
  // so a caller that left opts.limit to the default and got that many records
  // back may be missing older ones without knowing. Said once per type (a
  // bounded set), so a dashboard polling it does not flood the log.
  _warnCutShort (reads, read) {
    reads.forEach(({ type, opts, readOpts }, i) => {
      if (opts?.limit !== undefined || read[i].length < readOpts.limit) return
      if (cutShortWarned.has(type) || cutShortWarned.size >= CUT_SHORT_WARNED_MAX) return
      cutShortWarned.add(type)
      console.warn(`[mdk-kernel] action.query: a "${type}" query without opts.limit stopped at the default ${readOpts.limit} records and the answer cannot say so; send cursor: true and page with filter.gt (filter.lt with reverse) to read the rest`)
    })
  }

  async queryActions (req) {
    const { queries, suffix } = req
    // A boolean from here on. The strings 'true' and 'false' are read as such,
    // as @tetherto/mdk-protocol admits them.
    const groupBatch = req.groupBatch === true || req.groupBatch === 'true'

    if (!Array.isArray(queries)) {
      throw new Error('ERR_QUERIES_INVALID')
    }

    const reads = queries.map(query => {
      if (!query || !query.type || typeof query.type !== 'string') {
        throw new Error('ERR_QUERIES_TYPE_INVALID')
      }
      assertSafeQuery(query.query)
      assertSafeProjection(query.fields)
      return { ...query, range: buildQueryRange(query.filter), readOpts: buildQueryOpts(query.opts) }
    })

    // The answer (and `next`, with cursor) is keyed by type: a type named twice
    // would have one entry's records, or cursor, overwrite the other's (a wrong
    // cursor quietly pages the wrong range next call) while both spent the read
    // budget, so it is refused rather than answered.
    const seen = new Set()
    for (const { type } of reads) {
      if (seen.has(type)) throw new Error(`ERR_QUERIES_TYPE_DUPLICATE: each type may appear once per request, "${type}" appears more than once; send it in its own request`)
      seen.add(type)
    }

    // One budget for every record this request reads, queries and batch
    // expansions together.
    const budget = { left: ACTION_QUERY_READ_BUDGET }

    // Every query's own read first: they are bounded by opts.limit. The
    // approver rewrites the range it is given, numeric bounds to binary keys,
    // so it gets a copy: `range` stays numeric for withinRange below, which
    // compares it against record ids.
    const read = await async.mapLimit(reads, 25, async ({ type, range, readOpts }) =>
      this._getActionsFromQueryStream(this._actionApprover.query(type, range && { ...range }, readOpts), budget))

    // With cursor: true the answer is { actions, next }: `next[type]` is the
    // id of the last record that query's read reached when it stopped at its
    // limit, null when it read to the end of its range. It is taken before
    // query, fields and suffix filter anything, so it moves on even when none
    // of the records read matched; the caller resumes with filter.gt (lt with
    // reverse) set to it. Without cursor the answer is the type map alone.
    // `stopped[i]` is where query i's read ran out: the last id it reached when
    // it stopped at its limit, or null when it read its range to the end and
    // has no page after it. groupBatch moves it on past a batch it had to
    // finish (see below).
    const stopped = reads.map(({ readOpts }, i) => read[i].length >= readOpts.limit ? read[i][read[i].length - 1].id : null)

    const answer = (res) => {
      if (req.cursor !== true) {
        this._warnCutShort(reads, read)
        return res
      }
      const next = {}
      reads.forEach(({ type }, i) => { next[type] = stopped[i] })
      return { actions: res, next }
    }

    const res = {}
    if (!groupBatch) {
      reads.forEach(({ type, query, fields }, i) => { res[type] = this._filterData(read[i], { query, fields, suffix }) })
      return answer(res)
    }

    // groupBatch: count the batches every query would expand, across the
    // whole request, before any expansion is read, so a request over the
    // budget is refused before it does that work rather than after.
    const state = reads.map(({ type, range, readOpts }, i) => ({
      type,
      range,
      reverse: !!readOpts.reverse,
      uids: new Set(this._getOneActionPerBatch(read[i]).filter(a => a.batchActionUID).map(a => a.batchActionUID)),
      // Records the page reached past its limit to finish a batch, by id.
      extra: new Map(),
      // Every record the window reads have returned for this type, by id, and
      // the spans those reads covered, so no span is charged to the budget twice.
      records: new Map(),
      covered: [],
      done: false
    }))
    const countBatches = () => state.reduce((n, s) => n + s.uids.size, 0)
    const refuseOverCap = () => {
      const n = countBatches()
      if (n > ACTION_QUERY_MAX_GROUP_BATCHES) {
        throw new Error(`ERR_QUERY_GROUP_BATCH_TOO_MANY: groupBatch expands at most ${ACTION_QUERY_MAX_GROUP_BATCHES} batches per request, this one ${n}; lower opts.limit, narrow filter or send fewer queries`)
      }
    }
    refuseOverCap()

    // A batch whose members run past where the read stopped would otherwise be
    // given whole on this page and again on the next, which reads those later
    // members and expands it a second time. So the page reaches on to the end
    // of that batch and the cursor goes with it. Everything the page passed
    // over on the way joins it, or the cursor would step over records that
    // were never answered; any of those that belong to a batch of their own
    // pull that batch in too, until the page covers whole batches and nothing
    // else moved. Only a read that stopped at its limit has a page after it,
    // so without `cursor` this settles on the first round and the answer is
    // exactly what it was.
    const members = new Map()
    for (;;) {
      await async.eachLimit(state.filter(s => s.uids.size && !s.done), 10, async (s) => {
        // Only the spans not read yet: a batch added by a later round often
        // shares a window with one already read, and paying for those records
        // again can exhaust the budget over ground already covered.
        const { seen, spans } = await this._readBatchWindows(s.type, [...s.uids], budget, s.covered)
        for (const action of seen) s.records.set(action.id, action)
        s.covered = mergeSpans([...s.covered, ...spans])
        s.seen = [...s.records.values()].sort((a, b) => a.id - b.id)
        s.mem = s.seen.filter(a => s.uids.has(a.batchActionUID))
      })
      let grew = false
      state.forEach((s, i) => {
        if (!s.mem || s.done) return
        if (req.cursor !== true || stopped[i] === null) { s.done = true; return }
        const past = (id) => s.reverse ? id < stopped[i] : id > stopped[i]
        const furthest = s.mem.reduce((m, a) => past(a.id) ? (s.reverse ? Math.min(m, a.id) : Math.max(m, a.id)) : m, stopped[i])
        if (furthest === stopped[i]) { s.done = true; return }
        // Only as far as the caller's filter reaches: a batch running past the
        // end of the range still comes whole, but the records it passed over
        // out there were never asked for and are no one's to page past.
        const between = s.seen.filter(a => past(a.id) && (s.reverse ? a.id >= furthest : a.id <= furthest) && withinRange(s.range, a.id))
        const added = between.filter(a => a.batchActionUID && !s.uids.has(a.batchActionUID))
        for (const a of between) s.extra.set(a.id, a)
        for (const a of added) s.uids.add(a.batchActionUID)
        stopped[i] = furthest
        if (added.length) grew = true
        else s.done = true
      })
      if (!grew) break
      refuseOverCap()
    }
    // Seeded first: a batch the window read found nothing for still answers
    // with an empty member list rather than no list at all.
    for (const s of state) for (const uid of s.uids) members.set(`${s.type}\n${uid}`, [])
    for (const s of state) {
      for (const action of s.mem || []) members.get(`${s.type}\n${action.batchActionUID}`)?.push(action)
    }

    reads.forEach(({ type, query, fields }, i) => {
      const s = state[i]
      const rows = s.extra.size
        ? [...read[i], ...[...s.extra.values()].sort((a, b) => s.reverse ? b.id - a.id : a.id - b.id)]
        : read[i]
      const grouped = this._getOneActionPerBatch(rows).map((action) => {
        const batchActionUID = action.batchActionUID
        if (!batchActionUID) return action
        return { batchActionUID, id: batchActionUID.split('-')[0], actions: members.get(`${type}\n${batchActionUID}`) }
      })
      res[type] = this._filterData(grouped, { query, fields, suffix })
    })
    return answer(res)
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

  async _getActionsFromQueryStream (queryStream, budget = null) {
    const res = []
    for await (const entry of queryStream) {
      if (budget && --budget.left < 0) {
        throw new Error(`ERR_QUERY_READ_BUDGET: one action.query reads at most ${ACTION_QUERY_READ_BUDGET} records across its queries and groupBatch expansions; lower opts.limit, narrow filter, send fewer queries or leave out groupBatch`)
      }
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

  // The approver keys actions by push time only, with no index by batch: a
  // batch is found by reading its time window (from the timestamp its UID
  // starts with) and keeping its members. The windows of one type's batches
  // are merged where they overlap, so a span several batches share is read
  // once; each span is read in pages of BATCH_ACTION_QUERY_SCAN_LIMIT until it
  // ends, so a busy window costs more reads (against the request's budget),
  // never a partial batch.
  //
  // `covered` is the spans of this type already read by an earlier round, which
  // are skipped: paging can add a batch whose window overlaps one just read, and
  // charging the request for those records twice can exhaust the read budget
  // over a span it has already paid for. Returns `{ seen, spans }`: every record
  // the reads actually returned, and the whole span set the uids cover (covered
  // part included), which the caller folds back into `covered`.
  async _readBatchWindows (type, uids, budget = null, covered = []) {
    const spans = mergeSpans(uids.map(uid => {
      const start = Number(uid.split('-')[0])
      return { start, end: start + BATCH_ACTION_QUERY_WINDOW_MS }
    }))
    const seen = []
    for (const { start, end } of subtractSpans(spans, covered)) {
      let after = null
      for (;;) {
        // A new range object each page: the approver rewrites the one it is given.
        const range = after === null ? { gte: start, lte: end } : { gt: after, lte: end }
        const page = await this._getActionsFromQueryStream(
          this._actionApprover.query(type, range, { limit: BATCH_ACTION_QUERY_SCAN_LIMIT }), budget)
        for (const action of page) seen.push(action)
        if (page.length < BATCH_ACTION_QUERY_SCAN_LIMIT) break
        after = page[page.length - 1].id
      }
    }
    // `seen` holds records, members or not. Paging needs the non-members: a
    // page that reaches past its limit to finish a batch must carry the records
    // it passed over on the way, or the cursor would step over them. The caller
    // keeps them all and picks the members out, so a batch added later is found
    // in what was already read rather than read again.
    return { seen, spans }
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
