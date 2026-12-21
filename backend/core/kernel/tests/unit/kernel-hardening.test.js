'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')
const KernelManager = require('../../lib/kernel.manager')
const { publicErrorMessage } = require('../../lib/transport/hrpc-listener')

function tmpRoot (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-kernel-hardening-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('hrpc listener - only ERR_ coded messages reach the caller', (t) => {
  t.is(publicErrorMessage(new Error('ERR_KERNEL_ACTION_FORBIDDEN: may not write AM-002')), 'ERR_KERNEL_ACTION_FORBIDDEN: may not write AM-002')
  t.is(publicErrorMessage(new TypeError("Cannot read properties of undefined (reading 'payload')")), 'ERR_KERNEL_INTERNAL')
  t.is(publicErrorMessage(new Error('ENOENT: no such file or directory, open /srv/mdk/store/x')), 'ERR_KERNEL_INTERNAL')
  t.is(publicErrorMessage('ERR_NOT_AN_ERROR'), 'ERR_KERNEL_INTERNAL')
  t.is(publicErrorMessage(undefined), 'ERR_KERNEL_INTERNAL')
})

test('kernel-manager - creates its store directory owner-only', { skip: process.platform === 'win32' }, async (t) => {
  const root = tmpRoot(t)
  const storeDir = path.join(root, 'store', 'kernel-db')
  const kernel = new KernelManager({}, { storeDir, root })
  await kernel.init()
  await kernel.stop()
  t.is(fs.statSync(storeDir).mode & 0o777, 0o700)
})

test('kernel-manager - tightens an existing store directory other users can read', { skip: process.platform === 'win32' }, async (t) => {
  const root = tmpRoot(t)
  const storeDir = path.join(root, 'store')
  fs.mkdirSync(storeDir, { mode: 0o755 })
  fs.chmodSync(storeDir, 0o755)
  const kernel = new KernelManager({}, { storeDir, root })
  await kernel.init()
  await kernel.stop()
  t.is(fs.statSync(storeDir).mode & 0o777, 0o700)
})

test('kernel-manager - refuses a store path that is not a directory', async (t) => {
  const root = tmpRoot(t)
  const storeDir = path.join(root, 'store')
  fs.writeFileSync(storeDir, '')
  const kernel = new KernelManager({}, { storeDir, root })
  await t.exception(() => kernel.init(), /ERR_KERNEL_STORE_DIR_INVALID|EEXIST/)
})

// Restores NODE_ENV and MDK_ALLOW_TESTING as they were before the test, however many times setEnv ran.
function envScope (t) {
  const keys = ['NODE_ENV', 'MDK_ALLOW_TESTING']
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  const set = (vars) => {
    for (const [key, value] of Object.entries(vars)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  t.teardown(() => set(saved))
  return set
}

test('testing helpers - refuse to grant full access when NODE_ENV is production, even with the opt-in', async (t) => {
  const testing = require('../../lib/testing')
  envScope(t)({ NODE_ENV: 'production', MDK_ALLOW_TESTING: '1' })
  await t.exception(() => testing.grantTestAdmin({}), /ERR_KERNEL_TESTING_IN_PRODUCTION: grantTestAdmin/)
  await t.exception(() => testing.grantTestToken({}), /ERR_KERNEL_TESTING_IN_PRODUCTION: grantTestAdmin/)
  await t.exception(() => testing.createTestAuth(), /ERR_KERNEL_TESTING_IN_PRODUCTION: createTestAuth/)
  await t.exception(() => testing.mintToken({}, {}), /ERR_KERNEL_TESTING_IN_PRODUCTION: mintToken/)
})

test('testing helpers - refuse outside NODE_ENV=test unless MDK_ALLOW_TESTING=1', async (t) => {
  const testing = require('../../lib/testing')
  const setEnv = envScope(t)
  t.is(testing.OPT_IN_ENV, 'MDK_ALLOW_TESTING')
  for (const nodeEnv of [undefined, '', 'development', 'staging']) {
    setEnv({ NODE_ENV: nodeEnv, MDK_ALLOW_TESTING: undefined })
    await t.exception(() => testing.grantTestAdmin({}), /ERR_KERNEL_TESTING_DISABLED: grantTestAdmin .*NODE_ENV=test.*MDK_ALLOW_TESTING=1/, `NODE_ENV ${nodeEnv}`)
    await t.exception(() => testing.grantTestToken({}), /ERR_KERNEL_TESTING_DISABLED: grantTestAdmin/)
    await t.exception(() => testing.createTestAuth(), /ERR_KERNEL_TESTING_DISABLED: createTestAuth/)
    await t.exception(() => testing.mintToken({}, {}), /ERR_KERNEL_TESTING_DISABLED: mintToken/)
  }
  setEnv({ NODE_ENV: 'development', MDK_ALLOW_TESTING: 'true' })
  await t.exception(() => testing.createTestAuth(), /ERR_KERNEL_TESTING_DISABLED/, 'only the value 1 opts in')

  setEnv({ NODE_ENV: undefined, MDK_ALLOW_TESTING: '1' })
  const auth = await testing.createTestAuth()
  t.teardown(() => auth.close())
  t.ok(await auth.token(), 'MDK_ALLOW_TESTING=1 opts in outside a test runner')

  setEnv({ NODE_ENV: 'test', MDK_ALLOW_TESTING: undefined })
  t.ok(await auth.token(), 'NODE_ENV=test allows the helpers')
})
