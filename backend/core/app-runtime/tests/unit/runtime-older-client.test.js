'use strict'

const test = require('brittle')
const createTestnet = require('hyperdht/testnet')
const { ECHO_APP, identityFor, capturingLogger, connectClient } = require('../fixtures/helpers')

// createAppRuntime loaded against an @tetherto/mdk-client that predates
// withContext: its auto-connecting client answers a method it does not know
// with a rejected promise, as the 0.14.0 one does.
function runtimeWithOlderClient () {
  const clientPath = require.resolve('@tetherto/mdk-client')
  const runtimePath = require.resolve('../../lib/runtime')
  const real = require(clientPath)
  const loaded = require.cache[runtimePath]
  require.cache[clientPath].exports = {
    ...real,
    createMdkClient: (...args) => new Proxy(real.createMdkClient(...args), {
      get: (target, prop) => prop === 'withContext'
        ? () => Promise.reject(new Error('ERR_MDK_CLIENT_NO_SUCH_METHOD: withContext'))
        : target[prop]
    })
  }
  delete require.cache[runtimePath]
  try {
    return require(runtimePath).createAppRuntime
  } finally {
    require.cache[clientPath].exports = real
    if (loaded) require.cache[runtimePath] = loaded
    else delete require.cache[runtimePath]
  }
}

test('runtime - a client that predates withContext serves an account as the app', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const caller = identityFor()
  const runtime = runtimeWithOlderClient()({
    name: 'echo', appDir: ECHO_APP, bootstrap: testnet.bootstrap, dhtHost: '127.0.0.1', logger: capturingLogger(), allowedKeys: [caller.publicKey]
  })
  const { publicKey } = await runtime.start()
  t.teardown(() => runtime.stop())
  const client = await connectClient(t, testnet, publicKey, caller)

  const agent = { kind: 'serviceaccount', sub: 'operator-agent' }
  const served = await client.invoke('kernel-client', {}, { identity: agent, account: 'agent-token', approvedBy: 'ops@example.com' })
  t.is(served.canCommand, true, 'req.mdk is a client, not a rejected promise')
  t.is(served.leaked, false)
  // The rejected withContext() must not surface as an unhandled rejection, which ends the process.
  await new Promise((resolve) => setImmediate(resolve))
})
