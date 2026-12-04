'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const Corestore = require('corestore')
const Hyperbee = require('hyperbee')
const { TokenIssuer, generateCredential, createAssertion } = require('@tetherto/mdk-identity')
const { PolicyStore } = require('@tetherto/mdk-rbac')

// Cheap scrypt cost so password hashing does not slow the tests down.
const FAST_SCRYPT = Object.freeze({ N: 1024, r: 8, p: 1 })

// An access token for a registered service account, as an agent gets one.
async function mintToken (identity, credential) {
  const assertion = createAssertion({ name: credential.name, privateKey: credential.privateKey, audience: identity.issuer })
  return (await identity.token({ assertion })).accessToken
}

// A real token issuer and policy store on a temporary Hyperbee: `policy`
// applied and a service account `name` registered, whose token `token()`
// mints. `close()` removes the store.
async function createTestAuth ({ policy, name = 'test-agent' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-mcp-auth-'))
  const store = new Corestore(dir)
  const bee = new Hyperbee(store.get({ name: 'auth' }), { keyEncoding: 'utf-8' })
  await bee.ready()

  const identity = new TokenIssuer({ bee: bee.sub('identity'), scryptParams: FAST_SCRYPT })
  await identity.ready()
  const rbac = new PolicyStore({ bee: bee.sub('rbac') })
  const cred = generateCredential()
  await identity.upsertServiceAccount({ name, publicKey: cred.publicKey })
  await rbac.apply(policy)

  return {
    identity,
    rbac,
    token: () => mintToken(identity, { name, privateKey: cred.privateKeyPem }),
    async close () {
      await bee.close()
      await store.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
}

module.exports = { createTestAuth, mintToken }
