'use strict'

// `mdk sa rotate app:<name>` against a running app: the credential file gets a
// new key and the Kernel registers it, ending the old key's sessions. The
// runtime re-reads the file at its next sign-in, with no restart.

const test = require('brittle')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const DHT = require('hyperdht')
const createTestnet = require('hyperdht/testnet')
const { createKernel } = require('@tetherto/mdk-kernel')
const { createAppRuntime, createRuntimeClient } = require('@tetherto/mdk-app-runtime')
const { generateCredential } = require('@tetherto/mdk-identity')
const { capturingLogger } = require('./fixtures/gateway')

const COMMAND_APP = path.join(__dirname, 'fixtures', 'command-app')
const LOOPBACK = '127.0.0.1'
const POLICY = {
  roles: [{ name: 'app-echo', rules: [{ resources: ['devices'], verbs: ['read', 'write'] }] }],
  bindings: [{ role: 'app-echo', subjects: [{ kind: 'ServiceAccount', name: 'app:echo' }] }]
}

test('a running app signs in with the key rotated into its credential file', { timeout: 120000 }, async (t) => {
  const testnet = await createTestnet(4, t.teardown)
  const { bootstrap } = testnet
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-key-rotation-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }), { order: 1 })

  const kernel = createKernel({ db: path.join(dir, 'store'), root: dir, listeners: { hrpc: { bootstrap, dhtHost: LOOPBACK } } })
  await kernel.init()
  await kernel.start()
  t.teardown(() => kernel.stop())
  await kernel.rbac.apply(POLICY, { source: 'test' })

  const credentialFile = path.join(dir, 'echo.json')
  const rotate = async (body, registered = generateCredential()) => {
    fs.writeFileSync(credentialFile, JSON.stringify(body(registered)))
    await kernel.identity.upsertServiceAccount({ name: 'app:echo', publicKey: registered.publicKey })
  }
  await rotate((c) => ({ name: 'app:echo', privateKeyPem: c.privateKeyPem }))

  const callerSeed = crypto.randomBytes(32)
  const logger = capturingLogger()
  const runtime = createAppRuntime({
    name: 'echo',
    appDir: COMMAND_APP,
    bootstrap,
    dhtHost: LOOPBACK,
    storeDir: path.join(dir, 'echo'),
    allowedKeys: [DHT.keyPair(callerSeed).publicKey.toString('hex')],
    kernelKey: kernel.getPublicKey(),
    kernelBootstrap: bootstrap,
    kernelDhtHost: LOOPBACK,
    credentialFile,
    logger
  })
  kernel.allowKey(runtime.getKernelPublicKey())
  const { publicKey } = await runtime.start()
  t.teardown(() => runtime.stop())

  const client = createRuntimeClient({ seed: callerSeed, bootstrap, dhtHost: LOOPBACK })
  await client.connect()
  t.teardown(() => client.close())
  // No worker owns AM-001: ERR_DEVICE_NOT_FOUND means the Kernel let the app in.
  const command = () => client.invoke(publicKey, 'kernel-command', { body: { deviceId: 'AM-001', command: 'reboot' } })

  t.is((await command()).error, 'ERR_DEVICE_NOT_FOUND')
  await rotate((c) => ({ name: 'app:echo', privateKeyPem: c.privateKeyPem }))
  t.is((await command()).error, 'ERR_DEVICE_NOT_FOUND', 'the rotated key, with no restart')

  // A file the runtime cannot use keeps the last key, which the Kernel no longer takes.
  await rotate(() => ({ name: 'app:echo', privateKeyPem: 'not a key' }))
  await t.exception(command(), /ERR_IDENTITY_ASSERTION_INVALID/)
  await rotate((c) => ({ name: 'app:other', privateKeyPem: c.privateKeyPem }))
  await t.exception(command(), /ERR_IDENTITY_ASSERTION_INVALID/, 'another account\'s key is not taken')
  t.is(logger.lines.filter((l) => l.startsWith('warn:signing in with the last key read')).length, 2)

  await rotate((c) => ({ name: 'app:echo', privateKeyPem: c.privateKeyPem }))
  t.is((await command()).error, 'ERR_DEVICE_NOT_FOUND', 'a good file again')
})
