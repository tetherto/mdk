'use strict'

const test = require('brittle')
const { createTestAuth } = require('../helpers/auth')
const { localAuthority, remoteAuthority } = require('../../lib/authority')

test('remote authority: verifies from the JWKS, refetches it for a new key, follows the policy', async (t) => {
  const auth = await createTestAuth({ policy: { roles: [{ name: 'r', rules: [{ resources: ['echo/*'], verbs: ['get'] }] }], bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u' }] }] } })
  t.teardown(() => auth.close())
  await auth.identity.upsertUser({ name: 'u', password: 'correct horse battery' })
  let jwksCalls = 0
  let rbacFails = false
  const client = {
    getJwks: async () => { jwksCalls++; return auth.identity.jwks() },
    getRbac: async () => { if (rbacFails) throw new Error('down'); return { record: auth.rbac.info() } },
    login: (u, p) => auth.identity.login({ username: u, password: p }).catch((e) => ({ error: e.message })),
    refreshToken: (r) => auth.identity.refresh({ refreshToken: r }),
    logout: (r) => auth.identity.logout({ refreshToken: r }),
    close: async () => {}
  }
  const remote = remoteAuthority({ client, pollMs: 60000 })
  await remote.start()
  t.teardown(() => remote.close())

  const { accessToken } = await remote.login({ username: 'u', password: 'correct horse battery' })
  t.alike(await remote.verify(accessToken), { kind: 'user', sub: 'u' })
  t.ok(remote.evaluate({ kind: 'user', sub: 'u' }, { resource: 'echo/x', verb: 'get' }).allowed)
  t.is(remote.policyVersion(), auth.rbac.current().version)
  await t.exception(remote.login({ username: 'u', password: 'wrong password!!' }), /ERR_IDENTITY_INVALID_CREDENTIALS/, 'a refusal reply is thrown')

  // A rotated key the Gateway has not seen: one JWKS fetch, once 10 s have passed since the last.
  await auth.identity.rotateSigningKey()
  const fresh = (await auth.identity.login({ username: 'u', password: 'correct horse battery' })).accessToken
  await t.exception(remote.verify(fresh), /ERR_IDENTITY_TOKEN_KEY_UNKNOWN/, 'too soon to refetch')
  const realNow = Date.now
  Date.now = () => realNow() + 11000
  try {
    t.alike(await remote.verify(fresh), { kind: 'user', sub: 'u' })
  } finally {
    Date.now = realNow
  }
  t.is(jwksCalls, 2)

  // A Kernel that cannot be reached keeps the policy in force.
  rbacFails = true
  const before = remote.policyVersion()
  await remote.start()
  t.is(remote.policyVersion(), before)
})

test('remote authority: refuses tokens the issuer would, from the polled token versions', async (t) => {
  const auth = await createTestAuth({ policy: { roles: [{ name: 'r', rules: [{ resources: ['echo/*'], verbs: ['get'] }] }], bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u' }] }] } })
  t.teardown(() => auth.close())
  await auth.identity.upsertUser({ name: 'u', password: 'correct horse battery', groups: ['ops'] })
  let polls = 0
  const client = {
    getJwks: async () => auth.identity.jwks(),
    getRbac: async () => { polls++; return { record: auth.rbac.info(), tokenVersions: auth.identity.tokenVersions() } },
    close: async () => {}
  }
  let clock = Date.now()
  const remote = remoteAuthority({ client, pollMs: 60000, now: () => clock })
  await remote.start()
  t.teardown(() => remote.close())

  const token = async () => (await auth.identity.login({ username: 'u', password: 'correct horse battery' })).accessToken
  const before = await token()
  t.alike(await remote.verify(before), { kind: 'user', sub: 'u', groups: ['ops'] })

  // A group change: from the next poll (every pollMs, 5 s by default) the old token is refused.
  await auth.identity.upsertUser({ name: 'u', groups: [] })
  await remote.start() // the poll pollMs would run
  await t.exception(remote.verify(before), /ERR_IDENTITY_TOKEN_REVOKED: issued before the subject changed/)
  t.alike(await remote.verify(await token()), { kind: 'user', sub: 'u' }, 'a token issued after the change is fine')

  // A user created after the last poll: one forced poll picks them up.
  await auth.identity.upsertUser({ name: 'new', password: 'correct horse battery' })
  clock += 2000
  const polled = polls
  const fresh = (await auth.identity.login({ username: 'new', password: 'correct horse battery' })).accessToken
  t.alike(await remote.verify(fresh), { kind: 'user', sub: 'new' })
  t.is(polls, polled + 1)

  // A deleted user's token is refused from the next poll.
  await auth.identity.deleteUser('new')
  await remote.start()
  await t.exception(remote.verify(fresh), /ERR_IDENTITY_TOKEN_REVOKED: the subject no longer exists/)
})

test('remote authority: a policy it cannot refresh for maxStaleMs allows nothing', async (t) => {
  const policy = { roles: [{ name: 'r', rules: [{ resources: ['echo/*'], verbs: ['get'] }] }], bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u' }] }] }
  const auth = await createTestAuth({ policy })
  t.teardown(() => auth.close())
  let down = false
  const client = { getJwks: async () => auth.identity.jwks(), getRbac: async () => { if (down) throw new Error('down'); return { record: auth.rbac.info() } }, close: async () => {} }
  let clock = Date.now()
  const remote = remoteAuthority({ client, pollMs: 60000, maxStaleMs: 30000, now: () => clock })
  await remote.start()
  t.teardown(() => remote.close())
  const read = { resource: 'echo/x', verb: 'get' }
  const u = { kind: 'user', sub: 'u' }

  down = true
  clock += 20000
  await remote.start() // a failed poll
  t.ok(remote.evaluate(u, read).allowed, 'a blip keeps the policy in force')
  clock += 20000
  t.alike([remote.evaluate(u, read).allowed, remote.evaluate(u, read).reason], [false, 'ERR_RBAC_POLICY_STALE'], 'past maxStaleMs it fails closed')
  t.absent(remote.allowsSome(u, read))
  down = false
  await remote.start()
  t.ok(remote.evaluate(u, read).allowed, 'a successful poll restores it')
})

test('local authority needs a started Kernel', (t) => {
  t.exception(() => localAuthority({}), /ERR_GATEWAY_AUTHORITY_KERNEL_INVALID/)
})

test('local authority: signs in, verifies and follows the in-process policy', async (t) => {
  const { generateCredential, createAssertion } = require('@tetherto/mdk-identity')
  const policy = {
    roles: [{ name: 'r', rules: [{ resources: ['echo/*'], verbs: ['get'] }] }],
    bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u' }, { kind: 'ServiceAccount', name: 'agent' }] }]
  }
  const auth = await createTestAuth({ policy })
  t.teardown(() => auth.close())
  await auth.identity.upsertUser({ name: 'u', password: 'correct horse battery' })
  const cred = generateCredential()
  await auth.identity.upsertServiceAccount({ name: 'agent', publicKey: cred.publicKey })

  const local = localAuthority(auth)
  t.is(local.kind, 'local')
  await local.start()

  const session = await local.login({ username: 'u', password: 'correct horse battery' })
  const identity = await local.verify(session.accessToken)
  t.is(identity.kind, 'user')
  t.is(identity.sub, 'u')
  t.ok(local.evaluate(identity, { resource: 'echo/x', verb: 'get' }).allowed, 'the policy allows the bound role')
  t.absent(local.evaluate(identity, { resource: 'echo/x', verb: 'delete' }).allowed, 'and nothing else')
  t.ok(local.allowsSome(identity, { resource: 'echo/x', verb: 'get' }))
  t.is(local.policyVersion(), auth.rbac.current().version)

  const refreshed = await local.refresh({ refreshToken: session.refreshToken })
  t.ok(refreshed.accessToken, 'a refresh token buys a new access token')
  t.ok((await local.logout({ refreshToken: refreshed.refreshToken })).revoked)

  const assertion = createAssertion({ name: 'agent', privateKey: cred.privateKeyPem, audience: auth.identity.issuer })
  const agent = await local.verify((await local.token({ assertion })).accessToken)
  t.is(agent.sub, 'agent', 'a service account signs in with an assertion')

  await t.exception(local.verify('not-a-token'), /ERR_IDENTITY_TOKEN/)
  await local.close()
})

test('delegate: both authorities hand an operator to an app, and neither front door accepts the result', async (t) => {
  const { generateCredential } = require('@tetherto/mdk-identity')
  const auth = await createTestAuth({ policy: { roles: [{ name: 'r', rules: [{ resources: ['echo/*'], verbs: ['get'] }] }], bindings: [{ role: 'r', subjects: [{ kind: 'User', name: 'u' }] }] } })
  t.teardown(() => auth.close())
  await auth.identity.upsertUser({ name: 'u', password: 'correct horse battery' })
  await auth.identity.upsertServiceAccount({ name: 'app:echo', publicKey: generateCredential().publicKey })
  const { accessToken } = await auth.identity.login({ username: 'u', password: 'correct horse battery' })

  const local = localAuthority(auth)
  const client = {
    getJwks: async () => auth.identity.jwks(),
    getRbac: async () => ({ record: auth.rbac.info(), tokenVersions: auth.identity.tokenVersions() }),
    delegateToken: (token, to) => auth.identity.delegate({ token, to }).catch((e) => ({ error: e.message })),
    close: async () => {}
  }
  const remote = remoteAuthority({ client, pollMs: 60000 })
  await remote.start()
  t.teardown(() => remote.close())

  for (const authority of [local, remote]) {
    const d = await authority.delegate(accessToken, 'app:echo')
    t.ok(d.accessToken && d.expiresIn <= 60, `${authority.kind}: a short-lived token`)
    t.is(auth.identity.verify(d.accessToken, { presenter: 'app:echo' }).azp, 'app:echo')
    for (const door of [local, remote]) {
      await t.exception(door.verify(d.accessToken), /ERR_IDENTITY_TOKEN_BINDING/, `${door.kind} refuses a delegated token over HTTP`)
    }
    await t.exception(authority.delegate('garbage', 'app:echo'), /ERR_IDENTITY_DELEGATE_INVALID/, `${authority.kind}: a bad token`)
  }
})
