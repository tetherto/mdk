'use strict'

const test = require('brittle')
const { actorToken, ACTOR_CACHE_MAX } = require('../../lib/forwarding')

// A fake authority: each delegation is a fresh token, counted.
function authority ({ expiresIn = 60, fail } = {}) {
  const calls = []
  return {
    calls,
    async delegate (token, to) {
      calls.push([token, to])
      if (fail) throw fail
      return { accessToken: `d${calls.length}:${token}:${to}`, expiresIn }
    }
  }
}

test('actorToken: forwards the operator token delegated to the app, never the token itself', async (t) => {
  const a = authority()
  const out = await actorToken(a, 'raw-operator-token', 'echo')
  t.is(out, 'd1:raw-operator-token:app:echo')
  t.alike(a.calls, [['raw-operator-token', 'app:echo']])
})

test('actorToken: cached per operator token and app until shortly before it expires; concurrent calls share one', async (t) => {
  let now = 1_000_000
  const clock = { now: () => now }
  const a = authority({ expiresIn: 60 })
  const [x, y] = await Promise.all([actorToken(a, 'tok', 'echo', clock), actorToken(a, 'tok', 'echo', clock)])
  t.is(x, y)
  t.is(a.calls.length, 1, 'one delegation for concurrent requests')
  t.is(await actorToken(a, 'tok', 'echo', clock), x, 'reused')
  t.not(await actorToken(a, 'tok', 'other', clock), x, 'per app')
  t.not(await actorToken(a, 'tok2', 'echo', clock), x, 'per operator token')
  now += 51_000 // within 10 s of expiry
  t.not(await actorToken(a, 'tok', 'echo', clock), x, 'renewed before it expires')
})

test('actorToken: refusals are 401, anything else 503, and neither is cached', async (t) => {
  const refused = authority({ fail: Object.assign(new Error('ERR_IDENTITY_DELEGATE_INVALID: x'), { code: 'ERR_IDENTITY_DELEGATE_INVALID' }) })
  const e1 = await actorToken(refused, 'tok', 'echo').catch((e) => e)
  t.is(e1.statusCode, 401)
  t.ok(e1.message.startsWith('ERR_GATEWAY_ACTOR_REFUSED'))
  await actorToken(refused, 'tok', 'echo').catch(() => {})
  t.is(refused.calls.length, 2, 'a refusal is not cached')

  const down = authority({ fail: new Error('connection reset') })
  const e2 = await actorToken(down, 'tok', 'echo').catch((e) => e)
  t.is(e2.statusCode, 503)
  t.ok(e2.message.startsWith('ERR_GATEWAY_ACTOR_UNAVAILABLE'))

  const none = await actorToken({}, 'tok', 'echo').catch((e) => e)
  t.is(none.statusCode, 503, 'an authority that cannot delegate is never bypassed')
})

test('actorToken: the cache stays bounded', async (t) => {
  const a = authority()
  for (let i = 0; i < ACTOR_CACHE_MAX + 50; i++) await actorToken(a, `tok${i}`, 'echo')
  await actorToken(a, 'tok0', 'echo')
  t.is(a.calls.length, ACTOR_CACHE_MAX + 51, 'the oldest entry was evicted, so tok0 is delegated again')
})
