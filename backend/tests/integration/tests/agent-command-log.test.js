'use strict'

// An agent's write through an app runtime, against a real Kernel: the MCP
// server forwards the agent's service-account token, delegated to the app
// (auth.delegate, as accountToken() does), and the approver it reported, the runtime sends them beside the app's own token, and the
// Kernel's write-command log names the agent via the app.

const test = require('brittle')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const DHT = require('hyperdht')
const createTestnet = require('hyperdht/testnet')
const { createKernel } = require('@tetherto/mdk-kernel')
const { grantTestAdmin, mintToken } = require('@tetherto/mdk-kernel/testing')
const { createAppRuntime, createRuntimeClient } = require('@tetherto/mdk-app-runtime')
const { createMdkClient } = require('@tetherto/mdk-client')
const { generateCredential } = require('@tetherto/mdk-identity')
const { capturingLogger } = require('./fixtures/gateway')

// Its own app: the echo app counts its loads, which another suite in this process reads.
const COMMAND_APP = path.join(__dirname, 'fixtures', 'command-app')

const LOOPBACK = '127.0.0.1'
// The app may write devices; the agent's account is bound to nothing in the
// Kernel's policy, as with an agent granted only app routes.
const POLICY = {
  roles: [
    { name: 'test-admin', rules: [{ resources: ['*'], verbs: ['*'] }] },
    { name: 'app-echo', rules: [{ resources: ['devices'], verbs: ['read', 'write'] }] }
  ],
  bindings: [
    { role: 'test-admin', subjects: [{ kind: 'ServiceAccount', name: 'test-admin' }] },
    { role: 'app-echo', subjects: [{ kind: 'ServiceAccount', name: 'app:echo' }] }
  ]
}

function createTmpDir (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-agent-log-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }), { order: 1 })
  return dir
}

test('an agent\'s write is logged as the agent, via the app, with the approver it reported', { timeout: 120000 }, async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const { bootstrap } = testnet
  const dir = createTmpDir(t)

  const kernel = createKernel({ db: path.join(dir, 'store'), root: dir, listeners: { hrpc: { bootstrap, dhtHost: LOOPBACK } } })
  await kernel.init()
  await kernel.start()
  t.teardown(() => kernel.stop())

  const admin = await grantTestAdmin(kernel)
  const app = generateCredential()
  await kernel.identity.upsertServiceAccount({ name: 'app:echo', publicKey: app.publicKey })
  const agent = generateCredential()
  await kernel.identity.upsertServiceAccount({ name: 'operator-agent', publicKey: agent.publicKey })
  await kernel.rbac.apply(POLICY, { source: 'test' })
  // As over the Gateway's /auth/token: an agent's token bound to no transport key.
  const agentToken = await mintToken(kernel.identity, { name: 'operator-agent', privateKey: agent.privateKeyPem })

  const callerSeed = crypto.randomBytes(32)
  const caller = DHT.keyPair(callerSeed)
  const runtime = createAppRuntime({
    name: 'echo',
    appDir: COMMAND_APP,
    bootstrap,
    dhtHost: LOOPBACK,
    storeDir: path.join(dir, 'echo'),
    allowedKeys: [caller.publicKey.toString('hex')],
    kernelKey: kernel.getPublicKey(),
    kernelBootstrap: bootstrap,
    kernelDhtHost: LOOPBACK,
    credential: { name: 'app:echo', privateKey: app.privateKeyPem },
    logger: capturingLogger()
  })
  kernel.allowKey(runtime.getKernelPublicKey())
  const { publicKey } = await runtime.start()
  t.teardown(() => runtime.stop())

  const client = createRuntimeClient({ seed: callerSeed, bootstrap, dhtHost: LOOPBACK })
  await client.connect()
  t.teardown(() => client.close())
  const command = (opts) => client.invoke(publicKey, 'kernel-command', { body: { deviceId: 'AM-001', command: 'reboot' } }, opts)

  // No worker owns AM-001, so the Kernel rejects each command once it has
  // authorized the app; every attempt is logged.
  // What the MCP server and the Gateway forward: the agent's token delegated to
  // the app, never the agent's own, which the app could replay at a front door.
  const { accessToken: handed } = await kernel.identity.delegate({ token: agentToken, to: 'app:echo' })
  const served = await command({ identity: { kind: 'serviceaccount', sub: 'operator-agent' }, account: handed, approvedBy: 'ops@example.com' })
  t.is(served.error, 'ERR_DEVICE_NOT_FOUND', 'the app\'s grant alone authorizes the write')
  await command({ identity: { kind: 'serviceaccount', sub: 'operator-agent' } })

  const keyPair = DHT.keyPair()
  kernel.allowKey(keyPair.publicKey)
  const reader = createMdkClient({ kernelKey: kernel.getPublicKey().toString('hex'), kernelKeyPair: () => keyPair, kernelBootstrap: bootstrap, kernelDhtHost: LOOPBACK, kernelCredential: admin })
  t.teardown(() => reader.close(), { order: -1 })
  const { entries } = await reader.getCommandLog({ limit: 10 })
  const attempts = entries.filter((e) => e.event === 'attempt')
  t.is(attempts.length, 2)

  const byAgent = attempts.find((e) => e.caller.key === 'operator-agent')
  t.alike(byAgent.caller, { key: 'operator-agent', roles: [] })
  t.alike(byAgent.via, { key: 'app:echo', roles: ['app-echo'] })
  t.alike(byAgent.approvedBy, { key: 'ops@example.com', reportedBy: 'operator-agent' })
  t.alike([byAgent.command, byAgent.deviceId, byAgent.outcome], ['reboot', 'AM-001', 'REJECTED'])

  const byApp = attempts.find((e) => e !== byAgent)
  t.alike(byApp.caller, { key: 'app:echo', roles: ['app-echo'] }, 'without the token forwarded, the app alone, as before')
  t.absent('via' in byApp || 'approvedBy' in byApp)

  // Checked last, so the refused attempt is not among the entries above.
  await t.exception(command({ identity: { kind: 'serviceaccount', sub: 'operator-agent' }, account: agentToken }), /ERR_KERNEL_ACCOUNT_INVALID/, 'the agent\'s own token is refused as an account')
})
