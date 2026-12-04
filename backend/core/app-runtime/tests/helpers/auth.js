'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const Corestore = require('corestore')
const Hyperbee = require('hyperbee')
const { TokenIssuer } = require('@tetherto/mdk-identity')
const { PolicyStore } = require('@tetherto/mdk-rbac')

// Cheap scrypt cost so password hashing does not slow the tests down.
const FAST_SCRYPT = Object.freeze({ N: 1024, r: 8, p: 1 })

// A real token issuer and policy store on a temporary Hyperbee, with `policy`
// applied: what an authority talks to. `close()` removes the store.
async function createTestAuth ({ policy }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-app-runtime-auth-'))
  const store = new Corestore(dir)
  const bee = new Hyperbee(store.get({ name: 'auth' }), { keyEncoding: 'utf-8' })
  await bee.ready()

  const identity = new TokenIssuer({ bee: bee.sub('identity'), scryptParams: FAST_SCRYPT })
  await identity.ready()
  const rbac = new PolicyStore({ bee: bee.sub('rbac') })
  await rbac.apply(policy)

  return {
    identity,
    rbac,
    async close () {
      await bee.close()
      await store.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
}

module.exports = { createTestAuth }
