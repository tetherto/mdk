'use strict'

const test = require('brittle')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { createAppRuntime } = require('../../index')
const { _readCredential } = require('../../lib/runtime')
const { ECHO_APP, tmpDir, capturingLogger } = require('../fixtures/helpers')

const PEM = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIIgYjDtNeDdBPu4fDLtPQz1t4h8bOTK2ZeJbfpt1Zp8M\n-----END PRIVATE KEY-----\n'

function file (t, body) {
  const f = path.join(tmpDir(t), 'cred.json')
  fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body))
  return f
}

test('the credential must be the app\'s own account', async (t) => {
  const ok = createAppRuntime({ name: 'echo', appDir: ECHO_APP, kernelKey: 'ab'.repeat(32), credentialFile: file(t, { name: 'app:echo', privateKeyPem: PEM }), logger: capturingLogger() })
  t.ok(ok)
  await ok.stop()

  t.exception(() => createAppRuntime({ name: 'echo', appDir: ECHO_APP, credentialFile: file(t, { name: 'app:other', privateKeyPem: PEM }) }), /ERR_APP_RUNTIME_CREDENTIAL_MISMATCH/)
  t.exception(() => createAppRuntime({ name: 'echo', appDir: ECHO_APP, credential: { name: 'app:echo' } }), /ERR_APP_RUNTIME_CREDENTIAL_MISMATCH/)
  t.exception(() => createAppRuntime({ name: 'echo', appDir: ECHO_APP, credentialFile: file(t, '{not json') }), /ERR_APP_RUNTIME_CREDENTIAL_UNREADABLE/)
  t.exception(() => createAppRuntime({ name: 'echo', appDir: ECHO_APP, credentialFile: '/nope/cred.json' }), /ERR_APP_RUNTIME_CREDENTIAL_UNREADABLE/)
})

test('a runtime with a Kernel but no credential warns', async (t) => {
  const logger = capturingLogger()
  const rt = createAppRuntime({ name: 'echo', appDir: ECHO_APP, kernelKey: 'ab'.repeat(32), logger })
  t.ok(logger.lines.some((l) => l.startsWith('warn:') && l.includes('no service-account credential for app:echo')))
  await rt.stop()
})

test('a credential file is re-read at every sign-in; one that cannot be used keeps the last key and warns', (t) => {
  const rotated = crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' })
  const f = file(t, { name: 'app:echo', privateKeyPem: PEM })
  const logger = capturingLogger()
  const cred = _readCredential({ credentialFile: f }, 'echo', logger)
  t.is(cred.privateKey(), PEM)
  fs.writeFileSync(f, JSON.stringify({ name: 'app:echo', privateKeyPem: rotated }))
  t.is(cred.privateKey(), rotated, 'a rotated file gives the new key')

  for (const body of [`{"name":"app:echo","privateKeyPem":${rotated.split('\n')[1]}}`, { name: 'app:echo', privateKeyPem: 'not a key' }, { name: 'app:other', privateKeyPem: PEM }]) {
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body))
    t.is(cred.privateKey(), rotated)
  }
  const warned = logger.lines.filter((l) => l.startsWith('warn:signing in with the last key read'))
  t.is(warned.length, 3)
  t.absent(warned[0].includes(rotated.split('\n')[1].slice(0, 8)), 'no key text from the JSON error')
  t.ok(warned[2].includes('ERR_APP_RUNTIME_CREDENTIAL_MISMATCH'), 'another account is named as at boot')

  t.is(_readCredential({ credential: { name: 'app:echo', privateKey: PEM } }, 'echo', logger).privateKey, PEM, 'an inline credential is kept as given')
})
