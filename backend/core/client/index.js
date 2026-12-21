'use strict'

const { HRPCClient } = require('./lib/hrpc-client')
const { build, isApprover } = require('@tetherto/mdk-protocol/envelope')
const { ACTIONS, MESSAGE_TYPES } = require('@tetherto/mdk-protocol/actions')
const { ServiceAccountTokenSource } = require('@tetherto/mdk-identity')
const { dhtPortOpts } = require('@tetherto/mdk-protocol/dht')

/**
 * createRawMdkClient
 *
 * Low-level factory for an MDK protocol client. Opens a persistent connection
 * to a Kernel listener and exposes typed request helpers for every
 * Gateway → Kernel action defined in the MDK protocol. Transport is the RPC
 * listener (HRPC) over Hyperswarm: `opts.hrpc = { key }`. The caller owns the
 * lifecycle: call connect() before the first request. Most consumers want
 * createMdkClient instead, which connects itself.
 *
 * Every action method takes an optional trailing `callOpts` ({ timeout } in
 * ms) that overrides the transport's default per-request timeout (30 s) for
 * that call.
 *
 * The Kernel authorizes every request by an access token. With
 * `opts.credential` (a service account's `{ name, privateKey }`) the client
 * signs in itself, keeps a valid token, and sends it with every request but
 * sign-in; `opts.tokenSource` (`{ getToken, reset }`) plugs in any other
 * source, such as a user session. A request the Kernel refuses for its token
 * is retried once with a fresh one.
 *
 * @param {object} opts
 * @param {object} [opts.hrpc]     - HRPC transport opts ({ key, keyPair?, seed?, bootstrap?, dhtHost?, timeout?, dht?, rpc? })
 * @param {object} [opts.transport] - Pre-built transport ({ connect, close, request }); test seam
 * @param {{ name: string, privateKey: string }} [opts.credential] - service-account credential
 * @param {{ getToken: () => Promise<string>, reset: () => void }} [opts.tokenSource]
 * @returns {object} Client with connect/close and action methods
 */
function createRawMdkClient (opts) {
  const transport = _createTransport(opts)

  // `context`: a checked withContext() context ({ actor?, account?, approvedBy? }).
  function send (action, payload, deviceId, callOpts, auth, context) {
    return transport.request(build({
      action,
      type: MESSAGE_TYPES.REQUEST,
      sender: 'gateway',
      deviceId: deviceId || null,
      payload: payload || {},
      ...(auth ? { auth } : {}),
      ...context
    }), _callOpts(callOpts))
  }

  const tokenSource = opts.tokenSource || (opts.credential
    ? new ServiceAccountTokenSource({
      name: opts.credential.name,
      privateKey: opts.credential.privateKey,
      ...(opts.credential.audience ? { audience: opts.credential.audience } : {}),
      request: (action, payload) => send(action, payload, null, {})
    })
    : null)

  // A sign-in that fails after a request stopped waiting for it is reported by
  // the next request whose wait times out: it holds the reason (see _withTimeout).
  let signInFailure = null
  function token (callOpts) {
    const pending = tokenSource.getToken()
    pending.then(() => { signInFailure = null }, (err) => { signInFailure = err })
    if (!callOpts || callOpts.timeout === undefined) return pending
    return _withTimeout(pending, callOpts.timeout, 'ERR_MDK_REQUEST_TIMEOUT', () => signInFailure)
  }

  // `context`: who the request is made for, sent beside this client's own token (see withContext).
  async function request (action, payload, deviceId, callOpts, context) {
    if (action.startsWith('auth.')) return _raiseRefusal(await send(action, payload, deviceId, callOpts))
    if (!tokenSource) return _raiseRefusal(await send(action, payload, deviceId, callOpts, null, context))
    let res = await send(action, payload, deviceId, callOpts, await token(callOpts), context)
    // Refused before the action ran (expired, rotated key), so a retry is safe.
    // An invalid actor or account token is its owner's to renew: it is not retried.
    if (res && typeof res.error === 'string' && res.error.startsWith('ERR_KERNEL_TOKEN_INVALID')) {
      tokenSource.reset()
      res = await send(action, payload, deviceId, callOpts, await token(callOpts), context)
    }
    return _raiseRefusal(res)
  }

  const client = {
    // Opt-in warmup issues a best-effort listWorkers() after connecting so the
    // first real request is stable. Never throws — commands must not be retried.
    // `warmupTimeoutMs` bounds each try (default: the transport's timeout).
    async connect ({ warmup = false, warmupRetries = 3, warmupDelayMs = 600, warmupTimeoutMs } = {}) {
      await transport.connect()
      if (!warmup) return
      for (let i = 0; i < warmupRetries; i++) {
        try {
          await client.listWorkers(warmupTimeoutMs !== undefined ? { timeout: warmupTimeoutMs } : undefined)
          return
        } catch (err) {
          if (i === warmupRetries - 1) return
          await _sleep(warmupDelayMs)
        }
      }
    },

    close () {
      return transport.close()
    },

    // Read-only WORKER_LIST aggregator. Retries are safe here because it only
    // reads; command ops are never retried (the Kernel dedups, not the transport).
    async getStatus ({ retries = 3, retryDelayMs = 600, timeoutMs = 8000 } = {}) {
      let lastErr
      for (let i = 0; i < retries; i++) {
        try {
          const resp = await _withTimeout(client.listWorkers({ timeout: timeoutMs }), timeoutMs, 'ERR_MDK_STATUS_TIMEOUT')
          const workers = (resp && resp.workers) || []
          return {
            workers: workers.map((w) => ({
              workerId: w.workerId,
              state: w.state,
              healthState: w.healthState,
              deviceIds: w.deviceIds || [],
              deviceCount: (w.deviceIds || []).length,
              rpcKey: w.rpcKey,
              deviceFamily: w.deviceFamily ?? null,
              brand: w.brand ?? null
            })),
            totalDevices: workers.reduce((n, w) => n + ((w.deviceIds || []).length), 0)
          }
        } catch (err) {
          lastErr = err
          if (i < retries - 1) await _sleep(retryDelayMs)
        }
      }
      throw lastErr
    },

    // Poll until `count` workers are READY (with ≥1 device unless requireDevices
    // is false), or throw ERR_MDK_WAIT_WORKERS_TIMEOUT. retries:1 leaves the poll
    // cadence to this loop.
    async waitForWorkers ({ count = 1, requireDevices = true, timeoutMs = 30000, intervalMs = 1000 } = {}) {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        const { workers } = await client.getStatus({ retries: 1 }).catch(() => ({ workers: [] }))
        const ready = workers.filter((w) => w.state === 'READY' && (!requireDevices || (w.deviceIds || []).length > 0))
        if (ready.length >= count) return ready
        await _sleep(intervalMs)
      }
      throw new Error('ERR_MDK_WAIT_WORKERS_TIMEOUT')
    },

    // Poll until `deviceId` appears in the registry (optionally under a specific
    // worker), or throw ERR_MDK_WAIT_DEVICE_TIMEOUT.
    async waitForDevice (deviceId, { workerId = null, timeoutMs = 30000, intervalMs = 1000 } = {}) {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        const { workers } = await client.getStatus({ retries: 1 }).catch(() => ({ workers: [] }))
        const hit = workers.some((w) => (!workerId || w.workerId === workerId) && (w.deviceIds || []).includes(deviceId))
        if (hit) return true
        await _sleep(intervalMs)
      }
      throw new Error('ERR_MDK_WAIT_DEVICE_TIMEOUT')
    },

    // Resolve a worker's RPC public key (hex) from the Kernel registry, or null.
    async getWorkerKey (workerId) {
      const { workers } = await client.getStatus()
      const w = workers.find((x) => x.workerId === workerId)
      return (w && w.rpcKey) || null
    },

    /**
     * The same Kernel actions, made for an operator: each request carries the
     * operator's access token (`envelope.actor`) beside this client's own, and
     * the Kernel allows it only when spec.rbac allows both. For an app runtime
     * serving a Gateway request (see req.mdk); the token is not readable back.
     */
    withActor (actorToken) {
      if (typeof actorToken !== 'string' || !actorToken) throw new Error('ERR_MDK_CLIENT_ACTOR_REQUIRED')
      return client.withContext({ actor: actorToken })
    },

    /**
     * The same Kernel actions, made for whoever an app runtime serves a request
     * for: `{ actor }` an operator (as withActor), or `{ account, approvedBy? }`
     * a service account (an agent whose MCP call the app serves) and the
     * operator it reports approved the call. The Kernel authorizes the app
     * alone for an account, and records the account `via` the app, with the
     * approver, in the write-command log. Absent fields (undefined or null)
     * are left out; the tokens are not readable back.
     */
    withContext (context) {
      const checked = _context(context)
      return Object.freeze(_kernelActions((action, payload, deviceId, callOpts) => request(action, payload, deviceId, callOpts, checked)))
    },

    ..._kernelActions(request)
  }

  return client
}

// The Kernel request wrappers, over `request(action, payload, deviceId, callOpts)`.
function _kernelActions (request) {
  return {
    listWorkers (callOpts) {
      return request(ACTIONS.WORKER_LIST, {}, null, callOpts)
    },

    getCapabilities (deviceId, callOpts) {
      return request(ACTIONS.DEVICE_CAPABILITIES, {}, deviceId, callOpts)
    },

    /**
     * queryDevices({ query?, fields?, limit? }) → `{ devices: [{ deviceId, workerId, metadata }] }`:
     * the devices whose Worker-declared metadata matches `query` (a mingo filter,
     * e.g. `{ 'metadata.container': 'container-1' }`), projected by `fields`,
     * in deviceId order. Only devices this caller may read are returned.
     */
    queryDevices (req, callOpts) {
      return request(ACTIONS.DEVICE_QUERY, req || {}, null, callOpts)
    },

    pullTelemetry (deviceId, query, callOpts) {
      // query may be a string (the query type) or a full query object
      // ({ type, key, tag, start, end, limit, ... }) forwarded to the worker.
      const q = (query && typeof query === 'object')
        ? { type: 'metrics', ...query }
        : { type: query || 'metrics' }
      return request(ACTIONS.TELEMETRY_PULL, { query: q }, deviceId, callOpts)
    },

    /**
     * pullSnapshot({ workers, metrics?, from?, to?, granularity? }) → the listed workers'
     * stored telemetry, no device round-trip: `{ devices: { [deviceId]: { metrics } }, snapshotTs, errors? }`.
     * With `from`, each metric carries `points` instead of a single `value`; `errors` maps a
     * failed worker to its error while the others are still returned.
     */
    pullSnapshot (query, callOpts) {
      return request(ACTIONS.TELEMETRY_PULL, { query: { ...query, type: 'snapshot' } }, null, callOpts)
    },

    /**
     * pullAggregate({ workers, ops }) → one result per op over the listed Workers' stored
     * telemetry: `{ ops: { [name]: result }, deviceCount, errors? }`. `ops` is
     * `{ name: { op, src?, group?, filter?: { src, eq }, srcs?, objOps?, nestedOps? } }` with sources
     * `metrics.<name>`, `metadata.<field>` (a label the Worker's metadata schema declares) or `deviceId`, never the device's `config`
     * block, which holds connection details. An op the Kernel cannot fold refuses the whole call; each Worker
     * then validates the ops against its contract's declared metric types, so a Worker whose metrics cannot
     * answer the spec lands in `errors` while the others are still merged. Each Worker returns accumulators,
     * never raw points; the Kernel folds them.
     */
    pullAggregate (query, callOpts) {
      return request(ACTIONS.TELEMETRY_PULL, { query: { ...query, type: 'aggregate' } }, null, callOpts)
    },

    /**
     * pullWorkerQuery({ workers, type, ...params }) → the query run on each listed worker with no
     * device addressed, answered per worker as the Worker returned it:
     * `{ workers: { [workerId]: payload }, errors? }`. For a Worker's store builtins (`list`, `count`,
     * `logs` on a `stat-*` key, `historical_logs`, `stats`, `settings`, `ext_data`). The Kernel checks
     * `devices: read` on every device of each listed worker; `snapshot` and `aggregate` are merged
     * instead, as pullSnapshot / pullAggregate answer them.
     */
    pullWorkerQuery ({ workers, type, ...params } = {}, callOpts) {
      return request(ACTIONS.TELEMETRY_PULL, { query: { ...params, workers, type } }, null, callOpts)
    },

    pullState (deviceId, callOpts) {
      return request(ACTIONS.STATE_PULL, {}, deviceId, callOpts)
    },

    sendCommand (deviceId, command, params, callOpts) {
      return request(ACTIONS.COMMAND_REQUEST, { command, params: params || {} }, deviceId, callOpts)
    },

    /**
     * One command to each device: `{ status, queued, rejected, results }`, `status` QUEUED (all),
     * PARTIAL or REJECTED (none), `results` one `{ deviceId, commandId, status, error? }` per device.
     */
    sendCommandBatch (deviceIds, command, params, callOpts) {
      return request(ACTIONS.COMMAND_REQUEST_BATCH, { deviceIds, command, params: params || {} }, null, callOpts)
    },

    getCommandStatus (commandId, callOpts) {
      return request(ACTIONS.COMMAND_STATUS, { commandId }, null, callOpts)
    },

    /** getCommandStatus for each id: `{ commands, counts, verification, settled }`. */
    getCommandStatusBatch (commandIds, callOpts) {
      return request(ACTIONS.COMMAND_STATUS_BATCH, { commandIds }, null, callOpts)
    },

    // Write-command log, newest first; needs `commands: read`.
    getCommandLog ({ start, end, limit } = {}, callOpts) {
      return request(ACTIONS.COMMAND_LOG, { start, end, limit }, null, callOpts)
    },

    terminateWorker (workerId, callOpts) {
      return request(ACTIONS.WORKER_TERMINATE, { workerId }, null, callOpts)
    },

    /** The RBAC record in force: `{ record: { version, appliedAt, source, policy, ... } | null }`. Admin only. */
    getRbac (callOpts) {
      return request(ACTIONS.RBAC_GET, {}, null, callOpts)
    },

    /**
     * Apply spec.rbac (null = deny-all). Resolves `{ changed, version, appliedAt, previous? }`,
     * or `{ error, errors? }` when the Kernel refuses it (the policy in force is kept). Admin only.
     */
    applyRbac (rbac, callOpts) {
      return request(ACTIONS.RBAC_APPLY, { rbac }, null, callOpts)
    },

    // Sign-in. Each resolves `{ tokenType, accessToken, expiresIn, refreshToken, refreshExpiresIn }`,
    // or `{ error }` when the issuer refuses (ERR_IDENTITY_*).

    /** Password sign-in for a user. */
    login (username, password, callOpts) {
      return request(ACTIONS.AUTH_LOGIN, { username, password }, null, callOpts)
    },

    /** Trade a refresh token for new tokens; the old one is used up. */
    refreshToken (refreshToken, callOpts) {
      return request(ACTIONS.AUTH_REFRESH, { refreshToken }, null, callOpts)
    },

    /**
     * Service-account sign-in with an assertion (see createAssertion in
     * @tetherto/mdk-identity). Tokens are bound to this client's key unless `bind: false`.
     */
    serviceAccountToken (assertion, { bind } = {}, callOpts) {
      return request(ACTIONS.AUTH_TOKEN, { assertion, ...(bind === false ? { bind: false } : {}) }, null, callOpts)
    },

    /** End the session a refresh token belongs to: `{ revoked }`. */
    logout (refreshToken, callOpts) {
      return request(ACTIONS.AUTH_LOGOUT, { refreshToken }, null, callOpts)
    },

    /** The issuer's public keys, for verifying access tokens: `{ keys }`. */
    getJwks (callOpts) {
      return request(ACTIONS.AUTH_JWKS, {}, null, callOpts)
    },

    // Identity administration: the list calls need `identities: read`, the rest `identities: write`.

    listUsers (callOpts) {
      return request(ACTIONS.IDENTITY_USER_LIST, {}, null, callOpts)
    },

    /** Create or update a user: `{ name, email?, groups?, password?, disabled? }`. */
    upsertUser (user, callOpts) {
      return request(ACTIONS.IDENTITY_USER_UPSERT, user, null, callOpts)
    },

    deleteUser (name, callOpts) {
      return request(ACTIONS.IDENTITY_USER_DELETE, { name }, null, callOpts)
    },

    listServiceAccounts (callOpts) {
      return request(ACTIONS.IDENTITY_SA_LIST, {}, null, callOpts)
    },

    /** Register a service account's public key: `{ name, publicKey }`. */
    upsertServiceAccount (serviceAccount, callOpts) {
      return request(ACTIONS.IDENTITY_SA_UPSERT, serviceAccount, null, callOpts)
    },

    deleteServiceAccount (name, callOpts) {
      return request(ACTIONS.IDENTITY_SA_DELETE, { name }, null, callOpts)
    },

    rotateSigningKey (callOpts) {
      return request(ACTIONS.IDENTITY_KEYS_ROTATE, {}, null, callOpts)
    },

    pushAction ({ query, action, params, voter, batchActionUID }, callOpts) {
      return request(ACTIONS.ACTION_PUSH, { query, action, params, voter, batchActionUID }, null, callOpts)
    },

    pushActionsBatch ({ batchActionsPayload, voter, batchActionUID, suffix }, callOpts) {
      return request(ACTIONS.ACTION_PUSH_BATCH, { batchActionsPayload, voter, batchActionUID, suffix }, null, callOpts)
    },

    getAction ({ id, type }, callOpts) {
      return request(ACTIONS.ACTION_GET, { id, type }, null, callOpts)
    },

    getActionsBatch ({ ids }, callOpts) {
      return request(ACTIONS.ACTION_GET_BATCH, { ids }, null, callOpts)
    },

    queryActions ({ queries, suffix, groupBatch, cursor }, callOpts) {
      return request(ACTIONS.ACTION_QUERY, { queries, suffix, groupBatch, ...(cursor === undefined ? {} : { cursor }) }, null, callOpts)
    },

    voteAction ({ id, voter, approve }, callOpts) {
      return request(ACTIONS.ACTION_VOTE, { id, voter, approve }, null, callOpts)
    },

    cancelActionsBatch ({ ids, voter }, callOpts) {
      return request(ACTIONS.ACTION_CANCEL_BATCH, { ids, voter }, null, callOpts)
    },

    /**
     * Hand an operator's or a service account's authority to one app: trades
     * its access token for a short-lived one only the service account `to`
     * (`app:<name>`) may present, an operator's as `envelope.actor` (see
     * withActor) and a service account's as `envelope.account`. The Gateway
     * and MCP server forward this to an app runtime, never the token itself.
     * Resolves `{ tokenType, accessToken, expiresIn }`, or `{ error }`.
     */
    delegateToken (token, to, callOpts) {
      return request(ACTIONS.AUTH_DELEGATE, { token, to }, null, callOpts)
    }
  }
}

/**
 * createMdkClient
 *
 * The client most consumers want: instantiate once from an ambient plugin
 * config ({ kernelKey, kernelKeyPair, kernelBootstrap, kernelDhtHost }) and call action methods directly —
 * `mdkClient.listWorkers()` — like any connection-pooling DB client. The
 * first call connects (memoized); a failed connect resets the memo so the
 * next request retries. A host booted without a reachable Kernel keeps its
 * routes up and fails per request with `opts.errorCode`
 * (default ERR_MDK_CLIENT_UNAVAILABLE).
 *
 * connect() is optional (explicit warm-up); close() tears the connection
 * down and lets a later call reconnect.
 *
 * @param {object} config - Ambient plugin config; reads kernelKey/kernelKeyPair/kernelBootstrap/kernelDhtHost and
 *                          kernelCredential (`{ name, privateKey }`, the service account to sign in as)
 * @param {object} [opts]
 * @param {string} [opts.errorCode]  - ERR_ code for missing key / failed connect / failed Kernel request
 * @param {number} [opts.timeout]    - Default per-request timeout in ms (30000); each call can override it
 * @param {object} [opts.transport]  - Pre-built transport; test seam
 * @param {object} [opts.tokenSource] - Token source instead of `config.kernelCredential` (see createRawMdkClient)
 * @returns {object} Auto-connecting client with the raw client's surface
 */
function createMdkClient (config = {}, opts = {}) {
  const errCode = opts.errorCode || 'ERR_MDK_CLIENT_UNAVAILABLE'
  const auth = {
    ...(config.kernelCredential ? { credential: config.kernelCredential } : {}),
    ...(opts.tokenSource ? { tokenSource: opts.tokenSource } : {})
  }
  const raw = opts.transport
    ? createRawMdkClient({ transport: opts.transport, ...auth })
    : config.kernelKey
      ? createRawMdkClient({
        hrpc: {
          key: config.kernelKey,
          ...(config.kernelKeyPair ? { keyPair: config.kernelKeyPair } : {}),
          ...(config.kernelBootstrap ? { bootstrap: config.kernelBootstrap } : {}),
          ...(config.kernelDhtHost ? { dhtHost: config.kernelDhtHost } : {}),
          ...(opts.timeout !== undefined ? { timeout: opts.timeout } : {})
        },
        ...auth
      })
      : null

  let connecting = null

  const ensure = (connectOpts) => {
    if (!raw) {
      const err = new Error(errCode)
      err.code = errCode
      return Promise.reject(err)
    }
    if (!connecting) {
      connecting = raw.connect(connectOpts).then(() => raw, (err) => {
        connecting = null
        const wrapped = new Error(`${errCode}: ${err.message}`)
        wrapped.code = errCode
        throw wrapped
      })
    }
    return connecting
  }

  // Every method access resolves against the connected raw client, so the
  // connection is established exactly once, on first use — `then` must stay
  // undefined or awaiting the client itself would treat it as a thenable.
  // withActor(token) and withContext(context) are synchronous: a view whose
  // calls connect the same way.
  const methods = (resolve) => new Proxy({}, {
    get (_target, prop) {
      if (typeof prop !== 'string' || prop === 'then') return undefined
      if (resolve === ensure) {
        if (prop === 'connect') return (connectOpts) => ensure(connectOpts).then(() => undefined)
        if (prop === 'close') {
          return async () => {
            if (!raw || !connecting) return
            connecting = null
            await raw.close()
          }
        }
        if (prop === 'withActor') {
          return (actorToken) => {
            if (typeof actorToken !== 'string' || !actorToken) throw new Error('ERR_MDK_CLIENT_ACTOR_REQUIRED')
            return methods(() => ensure().then((client) => client.withActor(actorToken)))
          }
        }
        if (prop === 'withContext') {
          return (context) => {
            const checked = _context(context)
            return methods(() => ensure().then((client) => client.withContext(checked)))
          }
        }
      }
      return async (...args) => {
        const client = await resolve()
        // Own methods only: inherited Object.prototype members (constructor,
        // toString, __proto__ ...) are not client actions.
        if (!Object.hasOwn(client, prop) || typeof client[prop] !== 'function') {
          throw new Error(`ERR_MDK_CLIENT_NO_SUCH_METHOD: ${prop}`)
        }
        try {
          return await client[prop](...args)
        } catch (err) {
          if (/^ERR_/.test(err.code || err.message)) throw err
          const wrapped = new Error(`${errCode}: ${err.message}`, { cause: err })
          wrapped.code = errCode
          throw wrapped
        }
      }
    }
  })
  return methods(ensure)
}

function _createTransport (opts) {
  // `transport` is an injection seam (tests): any { connect, close, request }.
  if (opts && opts.transport) return opts.transport
  if (opts && opts.hrpc) return new HRPCClient(opts.hrpc)
  throw new Error('ERR_MDK_CLIENT_TRANSPORT_REQUIRED')
}

// An authorization refusal is thrown, never returned: a caller reading
// `res.workers || []` must not mistake "you may not" for "there are none".
// Every other Kernel error stays a `{ error }` reply, as the protocol has it.
const REFUSAL = /^ERR_KERNEL_(ACTION_FORBIDDEN|TOKEN_REQUIRED|TOKEN_INVALID|ACTOR_INVALID|ACCOUNT_INVALID)\b/

function _raiseRefusal (res) {
  if (res && typeof res.error === 'string' && REFUSAL.test(res.error)) {
    const err = new Error(res.error)
    err.code = res.error.split(':')[0]
    throw err
  }
  return res
}

const CONTEXT_FIELDS = ['actor', 'account', 'approvedBy']

// A withContext() context as the envelope fields it sends, absent ones left
// out. One request is made for one identity, and an approver is only ever
// reported by a service account.
function _context (context) {
  if (!context || typeof context !== 'object') throw new Error('ERR_MDK_CLIENT_CONTEXT_INVALID')
  const unknown = Object.keys(context).find((k) => !CONTEXT_FIELDS.includes(k))
  if (unknown) throw new Error(`ERR_MDK_CLIENT_CONTEXT_INVALID: ${unknown}`)
  const { actor, account, approvedBy } = context
  if (actor != null && (typeof actor !== 'string' || !actor)) throw new Error('ERR_MDK_CLIENT_ACTOR_REQUIRED')
  if (account != null && (typeof account !== 'string' || !account)) throw new Error('ERR_MDK_CLIENT_ACCOUNT_INVALID')
  if (approvedBy != null && !isApprover(approvedBy)) throw new Error('ERR_MDK_CLIENT_APPROVED_BY_INVALID')
  if (actor && account) throw new Error('ERR_MDK_CLIENT_CONTEXT_INVALID: actor and account together')
  if (approvedBy && !account) throw new Error('ERR_MDK_CLIENT_CONTEXT_INVALID: approvedBy needs an account')
  return Object.freeze({ ...(actor ? { actor } : {}), ...(account ? { account } : {}), ...(approvedBy ? { approvedBy } : {}) })
}

// Only `timeout` is forwarded; an absent one leaves the transport default.
function _callOpts (callOpts) {
  return callOpts && callOpts.timeout !== undefined ? { timeout: callOpts.timeout } : {}
}

function _sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// A sign-in is shared by every request waiting on it, so it keeps the transport's
// timeout; each request waits on it only as long as its own `timeout` allows.
// `lastFailure()` names an earlier failure for the timeout error to carry.
function _withTimeout (promise, ms, errCode, lastFailure) {
  let timer
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const cause = lastFailure && lastFailure()
      const err = cause
        ? new Error(`${errCode}: the last failed attempt ended with ${cause.message}`, { cause })
        : new Error(errCode)
      err.code = errCode
      reject(err)
    }, ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

module.exports = { createMdkClient, createRawMdkClient, dhtPortOpts }
