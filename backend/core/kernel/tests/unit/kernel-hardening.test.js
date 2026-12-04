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

test('testing helpers - refuse to grant full access when NODE_ENV is production', async (t) => {
  const testing = require('../../lib/testing')
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  t.teardown(() => { process.env.NODE_ENV = previous })
  await t.exception(() => testing.grantTestAdmin({}), /ERR_KERNEL_TESTING_IN_PRODUCTION: grantTestAdmin/)
  await t.exception(() => testing.grantTestToken({}), /ERR_KERNEL_TESTING_IN_PRODUCTION: grantTestAdmin/)
  await t.exception(() => testing.createTestAuth(), /ERR_KERNEL_TESTING_IN_PRODUCTION: createTestAuth/)
})
