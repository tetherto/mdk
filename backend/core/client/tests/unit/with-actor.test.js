'use strict'

// withActor(token): the same Kernel actions, each carrying the operator's
// access token as `envelope.actor` beside the client's own `auth`. Hermetic,
// via the { transport } and { tokenSource } injection seams.

const test = require('brittle')
const { createRawMdkClient, createMdkClient } = require('../../index')
const { ACTIONS } = require('@tetherto/mdk-protocol/actions')

function captureTransport (reply = () => ({ ok: true })) {
  const t = { requests: [] }
  t.connect = async () => {}
  t.close = async () => {}
  t.request = async (envelope) => {
    t.requests.push(envelope)
    return reply(envelope)
  }
  return t
}

function tokenSource () {
  let n = 0
  return { resets: 0, async getToken () { return `app-token-${n}` }, reset () { this.resets++; n++ } }
}

test('withActor - sends the operator token beside the app token', async (t) => {
  const transport = captureTransport()
  const client = createRawMdkClient({ transport, tokenSource: tokenSource() })
  await client.connect()

  await client.withActor('user-token').sendCommand('d1', 'reboot', { delay: 1 })
  const env = transport.requests[0]
  t.is(env.action, ACTIONS.COMMAND_REQUEST)
  t.is(env.auth, 'app-token-0')
  t.is(env.actor, 'user-token')
  t.alike(env.payload, { command: 'reboot', params: { delay: 1 } }, 'no self-asserted requester')

  await client.sendCommand('d1', 'reboot')
  t.absent('actor' in transport.requests[1], 'the app client itself acts as the app')
})

test('withActor - the same Kernel actions, nothing else, and no way to read the token back', async (t) => {
  const client = createRawMdkClient({ transport: captureTransport(), tokenSource: tokenSource() })
  const view = client.withActor('user-token')
  for (const name of ['listWorkers', 'pullTelemetry', 'sendCommand', 'getCommandStatus', 'pushAction', 'voteAction', 'cancelActionsBatch']) {
    t.is(typeof view[name], 'function', name)
  }
  for (const name of ['connect', 'close', 'withActor', 'getStatus']) t.absent(view[name], `no ${name}`)
  t.absent(JSON.stringify(Object.values(view).map(String)).includes('user-token'))
  t.ok(Object.isFrozen(view))
  t.exception(() => client.withActor(''), /ERR_MDK_CLIENT_ACTOR_REQUIRED/)
})

test('withActor - an expired app token is renewed; a refused operator token is thrown, not retried', async (t) => {
  const source = tokenSource()
  const transport = captureTransport((env) => env.auth === 'app-token-0'
    ? { error: 'ERR_KERNEL_TOKEN_INVALID: ERR_IDENTITY_TOKEN_EXPIRED' }
    : { error: 'ERR_KERNEL_ACTOR_INVALID: ERR_IDENTITY_TOKEN_REVOKED' })
  const client = createRawMdkClient({ transport, tokenSource: source })
  await t.exception(client.withActor('user-token').listWorkers(), /ERR_KERNEL_ACTOR_INVALID/)
  t.is(source.resets, 1)
  t.alike(transport.requests.map((e) => [e.auth, e.actor]), [['app-token-0', 'user-token'], ['app-token-1', 'user-token']])
})

test('withActor - on the auto-connecting client it is synchronous and connects on first use', async (t) => {
  const transport = captureTransport()
  const mdkClient = createMdkClient({}, { transport, tokenSource: tokenSource() })
  const view = mdkClient.withActor('user-token')
  await view.pullState('d2')
  t.is(transport.requests[0].actor, 'user-token')
  t.is(transport.requests[0].deviceId, 'd2')
  await t.exception(view.connect(), /ERR_MDK_CLIENT_NO_SUCH_METHOD/)
  t.exception(() => mdkClient.withActor(null), /ERR_MDK_CLIENT_ACTOR_REQUIRED/)
})

test('withContext - a service account token and its approver ride beside the app token', async (t) => {
  const transport = captureTransport()
  const client = createRawMdkClient({ transport, tokenSource: tokenSource() })
  await client.connect()

  await client.withContext({ account: 'agent-token', approvedBy: 'ops@example.com' }).sendCommand('d1', 'reboot')
  await client.withContext({ account: 'agent-token', actor: null, approvedBy: undefined }).listWorkers()
  await client.withContext({ actor: 'user-token' }).listWorkers()
  await client.withContext({}).listWorkers()
  const fields = (env) => ({ auth: env.auth, actor: env.actor, account: env.account, approvedBy: env.approvedBy })
  t.alike(transport.requests.map(fields), [
    { auth: 'app-token-0', actor: undefined, account: 'agent-token', approvedBy: 'ops@example.com' },
    { auth: 'app-token-0', actor: undefined, account: 'agent-token', approvedBy: undefined },
    { auth: 'app-token-0', actor: 'user-token', account: undefined, approvedBy: undefined },
    { auth: 'app-token-0', actor: undefined, account: undefined, approvedBy: undefined }
  ])
  t.absent('account' in transport.requests[2] || 'approvedBy' in transport.requests[3], 'absent fields are left out')

  const view = client.withContext({ account: 'agent-token' })
  t.ok(Object.isFrozen(view))
  for (const name of ['connect', 'close', 'withActor', 'withContext']) t.absent(view[name], `no ${name}`)
  t.absent(JSON.stringify(Object.values(view).map(String)).includes('agent-token'))
})

test('withContext - malformed contexts are refused up front', (t) => {
  const client = createRawMdkClient({ transport: captureTransport(), tokenSource: tokenSource() })
  t.exception(() => client.withContext(null), /^Error: ERR_MDK_CLIENT_CONTEXT_INVALID$/)
  t.exception(() => client.withContext({ acount: 'x' }), /ERR_MDK_CLIENT_CONTEXT_INVALID: acount/)
  t.exception(() => client.withContext({ actor: '' }), /ERR_MDK_CLIENT_ACTOR_REQUIRED/)
  t.exception(() => client.withContext({ account: 42 }), /ERR_MDK_CLIENT_ACCOUNT_INVALID/)
  t.exception(() => client.withContext({ account: 'a', approvedBy: 'x'.repeat(257) }), /ERR_MDK_CLIENT_APPROVED_BY_INVALID/)
  t.exception(() => client.withContext({ account: 'a', approvedBy: '' }), /ERR_MDK_CLIENT_APPROVED_BY_INVALID/)
  t.exception(() => client.withContext({ account: 'a', approvedBy: 'ops\nroot' }), /ERR_MDK_CLIENT_APPROVED_BY_INVALID/, 'one line, as the envelope check has it')
  t.exception(() => client.withContext({ actor: 'u', account: 'a' }), /ERR_MDK_CLIENT_CONTEXT_INVALID: actor and account together/)
  t.exception(() => client.withContext({ approvedBy: 'ops' }), /ERR_MDK_CLIENT_CONTEXT_INVALID: approvedBy needs an account/)
})

test('withContext - an expired app token is renewed; a refused account token is thrown, not retried', async (t) => {
  const source = tokenSource()
  const transport = captureTransport((env) => env.auth === 'app-token-0'
    ? { error: 'ERR_KERNEL_TOKEN_INVALID: ERR_IDENTITY_TOKEN_EXPIRED' }
    : { error: 'ERR_KERNEL_ACCOUNT_INVALID: ERR_IDENTITY_TOKEN_REVOKED' })
  const client = createRawMdkClient({ transport, tokenSource: source })
  const err = await client.withContext({ account: 'agent-token' }).listWorkers().catch((e) => e)
  t.is(err.code, 'ERR_KERNEL_ACCOUNT_INVALID', 'thrown as a refusal, never returned as a reply')
  t.is(source.resets, 1)
  t.alike(transport.requests.map((e) => [e.auth, e.account]), [['app-token-0', 'agent-token'], ['app-token-1', 'agent-token']])
})

test('withContext - on the auto-connecting client it is synchronous and connects on first use', async (t) => {
  const transport = captureTransport()
  const mdkClient = createMdkClient({}, { transport, tokenSource: tokenSource() })
  const view = mdkClient.withContext({ account: 'agent-token', approvedBy: 'ops@example.com' })
  await view.pullState('d2')
  t.alike([transport.requests[0].account, transport.requests[0].approvedBy, transport.requests[0].deviceId], ['agent-token', 'ops@example.com', 'd2'])
  await t.exception(view.withContext({}), /ERR_MDK_CLIENT_NO_SUCH_METHOD/)
  t.exception(() => mdkClient.withContext({ approvedBy: 'ops' }), /ERR_MDK_CLIENT_CONTEXT_INVALID/, 'checked before it connects')
})

test('a request waits on a shared sign-in only as long as its own timeout', async (t) => {
  let release
  const source = { getToken: () => new Promise((resolve) => { release = resolve }), reset () {} }
  const transport = captureTransport()
  const client = createRawMdkClient({ transport, tokenSource: source })
  await client.connect()

  const started = Date.now()
  await t.exception(client.listWorkers({ timeout: 50 }), /ERR_MDK_REQUEST_TIMEOUT/)
  t.ok(Date.now() - started < 1000, 'gave up at its own timeout')
  t.is(transport.requests.length, 0, 'nothing was sent without a token')

  const waiting = client.listWorkers()
  release('late-token')
  await waiting
  t.is(transport.requests.at(-1).auth, 'late-token', 'a request without a timeout still gets the shared token')
})

test('a sign-in wait that times out has a code, and carries an earlier sign-in failure', async (t) => {
  const closed = Object.assign(new Error('CHANNEL_CLOSED: channel closed: the Kernel is not running'), { code: 'CHANNEL_CLOSED' })
  let fail
  const source = { getToken: () => new Promise((resolve, reject) => { fail = reject }), reset () {} }
  const client = createRawMdkClient({ transport: captureTransport(), tokenSource: source })
  await client.connect()

  const first = await client.listWorkers({ timeout: 20 }).catch((err) => err)
  t.is(first.message, 'ERR_MDK_REQUEST_TIMEOUT')
  t.is(first.code, 'ERR_MDK_REQUEST_TIMEOUT')
  fail(closed)
  await new Promise((resolve) => setImmediate(resolve))

  const second = await client.listWorkers({ timeout: 20 }).catch((err) => err)
  t.is(second.code, 'ERR_MDK_REQUEST_TIMEOUT')
  t.is(second.message, `ERR_MDK_REQUEST_TIMEOUT: the last failed attempt ended with ${closed.message}`)
  t.is(second.cause, closed)
})

test('connect - warmupTimeoutMs bounds each warmup try', async (t) => {
  const seen = []
  const transport = captureTransport()
  transport.request = async (envelope, opts) => {
    seen.push(opts)
    throw new Error('ERR_MDK_REQUEST_TIMEOUT')
  }
  const client = createRawMdkClient({ transport })
  await client.connect({ warmup: true, warmupRetries: 2, warmupDelayMs: 0, warmupTimeoutMs: 5000 })
  t.alike(seen, [{ timeout: 5000 }, { timeout: 5000 }])

  seen.length = 0
  await client.connect({ warmup: true, warmupRetries: 1 })
  t.alike(seen, [{}], 'without it, the transport default')
})
