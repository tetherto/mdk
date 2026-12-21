import { afterEach, describe, expect, it, vi } from 'vitest'

import { authStore, createAuthStore } from '../store/auth-store'
import { MdkFetchError } from '../types/api-mining.types'
import { passwordAuth } from './password-auth'

type Call = { url: string; init?: RequestInit }

/** A Gateway stand-in: `/auth/*` by the cookie it holds, app routes by the bearer token. */
const gateway = (opts: { valid?: Set<string>; refreshOk?: boolean; refreshStatus?: number } = {}) => {
  const calls: Call[] = []
  const valid = opts.valid ?? new Set(['t1', 't2'])
  let issued = 0
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (url.endsWith('/auth/login')) {
      const { password } = JSON.parse(String(init?.body)) as { password: string }
      return password === 'right'
        ? json(200, { tokenType: 'Bearer', accessToken: 't1', expiresIn: 600 })
        : json(401, { message: 'ERR_IDENTITY_INVALID_CREDENTIALS' })
    }
    if (url.endsWith('/auth/refresh')) {
      issued++
      if (opts.refreshStatus) return json(opts.refreshStatus, { message: 'ERR_AUTH_UNAVAILABLE' })
      return opts.refreshOk === false
        ? json(401, { message: 'ERR_AUTH_UNAUTHORIZED' })
        : json(200, { tokenType: 'Bearer', accessToken: 't2', expiresIn: 600 })
    }
    if (url.endsWith('/auth/logout')) return json(200, { revoked: true })
    const auth = new Headers(init?.headers).get('Authorization')
    const token = auth?.replace(/^Bearer /, '') ?? ''
    if (!valid.has(token)) return json(401, { message: 'ERR_AUTH_UNAUTHORIZED' })
    return url.endsWith('/auth/me')
      ? json(200, { kind: 'user', sub: 'qa-user' })
      : json(200, { ok: token })
  })
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch, issued: () => issued }
}

describe('passwordAuth', () => {
  it('signs in, keeping the access token in memory and the refresh token to the cookie', async () => {
    const gw = gateway()
    const store = createAuthStore()
    const auth = passwordAuth({ baseUrl: 'http://gw/', store, fetchImpl: gw.fetchImpl })
    expect(auth.getToken()).toBeNull()

    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
    expect(auth.getToken()).toBe('t1')
    expect(store.getState().token).toBe('t1')
    const login = gw.calls[0]!
    expect(login.url).toBe('http://gw/auth/login')
    expect(login.init?.credentials).toBe('include')
    expect(JSON.parse(String(login.init?.body))).toEqual({ username: 'qa-user', password: 'right' })
  })

  it('passes through no session on the way in, so a new sign-in is not a refresh', async () => {
    // Reaching /signin while a token is still held is ordinary — the route is
    // not behind the auth guard. Writing the new token straight over the old one
    // makes an account change indistinguishable from a renewal to anything
    // watching the store, and `@tetherto/mdk-ui-agent` keys its transcript's
    // lifetime on exactly that.
    const gw = gateway()
    const store = createAuthStore()
    const auth = passwordAuth({ baseUrl: 'http://gw/', store, fetchImpl: gw.fetchImpl })
    store.getState().setToken('someone-elses-token')

    const seen: Array<string | null> = []
    store.subscribe((state) => seen.push(state.token))
    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })

    expect(seen).toContain(null)
    expect(seen.indexOf(null)).toBeLessThan(seen.lastIndexOf('t1'))
    expect(store.getState().token).toBe('t1')
  })

  it('rejects bad credentials with the status, leaving no session', async () => {
    const gw = gateway()
    const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
    const err = await auth
      .signInWithPassword({ username: 'qa-user', password: 'wrong' })
      .catch((e) => e)
    expect(err).toBeInstanceOf(MdkFetchError)
    expect((err as MdkFetchError).status).toBe(401)
    expect(auth.getToken()).toBeNull()
  })

  it('a 401 on a request renews once from the cookie and retries', async () => {
    const gw = gateway({ valid: new Set(['t2']) })
    const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
    expect(await auth.fetcher<{ ok: string }>('/apps/demo/x')).toEqual({ ok: 't2' })
    expect(auth.getToken()).toBe('t2')
    expect(gw.issued()).toBe(1)
  })

  it('concurrent 401s share one renewal', async () => {
    const gw = gateway({ valid: new Set(['t2']) })
    const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
    await Promise.all([auth.fetcher('/a'), auth.fetcher('/b'), auth.fetcher('/c')])
    expect(gw.issued()).toBe(1)
  })

  it('refreshes under a lock every tab shares', async () => {
    const gw = gateway()
    const names: string[] = []
    const locks = {
      request: async <T>(name: string, fn: () => Promise<T>) => {
        names.push(name)
        return fn()
      },
    }
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks })
    try {
      const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      expect(await auth.refreshNow()).toBe('t2')
      expect(names).toEqual(['mdk-auth-refresh'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a refresh the Gateway refuses ends the session; the request then fails as 401', async () => {
    const gw = gateway({ valid: new Set([]), refreshOk: false })
    const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
    const err = await auth.fetcher('/apps/demo/x').catch((e) => e)
    expect((err as MdkFetchError).status).toBe(401)
    expect(auth.getToken()).toBeNull()
    expect(auth.isSessionEnded?.(err)).toBe(true)
  })

  it('a busy Gateway surfaces as busy, not as the session ending', async () => {
    // The query client signs the operator out on a session-expired error, and
    // `signOut()` posts `/auth/logout` — which would end a cookie session that
    // is still good. A 503 on the renewal must not wear a 401's clothes.
    const gw = gateway({ valid: new Set([]), refreshStatus: 503 })
    const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
    auth.store!.getState().setToken('t1')

    const err = await auth.fetcher('/apps/demo/x').catch((e) => e)

    expect((err as MdkFetchError).status).toBe(503)
    expect(auth.isSessionEnded?.(err), 'so the client does not sign the operator out').toBe(false)
    expect(auth.getToken(), 'and the session is still here').toBe('t1')
  })

  it('restores a session after a reload, or reports there is none', async () => {
    const ok = passwordAuth({ store: createAuthStore(), fetchImpl: gateway().fetchImpl })
    expect(await ok.restore()).toBe(true)
    expect(ok.getToken()).toBe('t2')
    const none = passwordAuth({
      store: createAuthStore(),
      fetchImpl: gateway({ refreshOk: false }).fetchImpl,
    })
    expect(await none.restore()).toBe(false)
    const offline = passwordAuth({
      store: createAuthStore(),
      fetchImpl: (async () => {
        throw new TypeError('offline')
      }) as unknown as typeof fetch,
    })
    expect(await offline.restore()).toBe(false)
  })

  /**
   * `restore()` presents the refresh cookie, every time. Development builds
   * before 0.15.0 tried to skip that call using a `mdk:auth:session` flag
   * recording whether this browser had signed in — see `session-hint.ts` for why that is gone. These assert
   * the request happens even when nothing local suggests a session, because
   * a session can begin where the page cannot see it.
   */
  describe('restore()', () => {
    const stubStorage = () => {
      const map = new Map<string, string>()
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => void map.set(key, value),
        removeItem: (key: string) => void map.delete(key),
      })
      return map
    }
    const refreshes = (gw: ReturnType<typeof gateway>) =>
      gw.calls.filter((c) => c.url.endsWith('/auth/refresh')).length

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('asks on a browser it has never seen, because a cookie may exist', async () => {
      stubStorage()
      const gw = gateway({ refreshOk: false })

      expect(await passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl }).restore())
        .toBe(false)

      expect(refreshes(gw), 'asked rather than assuming').toBe(1)
    })

    it('keeps asking on later loads, because the answer can change between them', async () => {
      // The case the removed flag got wrong: a refusal is not durable. An OAuth
      // callback can set the cookie between two loads without this page
      // learning anything, so a remembered "no" would bury the session.
      stubStorage()
      const gw = gateway({ refreshOk: false })

      await passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl }).restore()
      await passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl }).restore()

      expect(refreshes(gw)).toBe(2)
    })

    it('restores after a sign-in, and after a sign-out asks again', async () => {
      stubStorage()
      const gw = gateway()
      const first = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      await first.signInWithPassword({ username: 'qa-user', password: 'right' })

      const reloaded = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      expect(await reloaded.restore()).toBe(true)
      expect(reloaded.getToken()).toBe('t2')

      reloaded.signOut()
      const afterSignOut = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      // Signing out ends the session at the Gateway, so this comes back true
      // only because the stand-in keeps honouring the cookie. What matters is
      // that the request was made: a real Gateway answers 401 and the guard
      // shows the sign-in page.
      await afterSignOut.restore()
      expect(refreshes(gw), 'both loads asked; sign-in itself is not a refresh').toBe(2)
    })

    it('leaves no session flag behind in storage', async () => {
      // Nothing reads one any more, and a key this package stopped using should
      // not linger in a consumer's localStorage.
      const storage = stubStorage()
      storage.set('mdk:auth:session', '1')
      const gw = gateway()

      const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
      expect(storage.has('mdk:auth:session'), 'the pre-0.15.0 flag is cleaned up').toBe(false)

      auth.signOut()
      expect(storage.has('mdk:auth:session')).toBe(false)
    })

    it('keeps the session when the Gateway is briefly unavailable', async () => {
      // A 503 is the Gateway being busy, not the session ending. Dropping the
      // token was survivable while it was persisted; held in memory it puts
      // the operator on the sign-in page mid-shift and reads to `ui-agent` as
      // a sign-out, which wipes the transcripts.
      stubStorage()
      for (const status of [429, 503]) {
        const gw = gateway()
        const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
        await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
        expect(auth.getToken()).toBe('t1')

        const flaky = gateway({ refreshStatus: status })
        const during = passwordAuth({ store: auth.store!, fetchImpl: flaky.fetchImpl })
        expect(await during.refreshNow()).toBeNull()

        expect(auth.getToken(), `a ${status} must not end the session`).toBe('t1')
      }
    })

    it('ends the session when the Gateway refuses the cookie', async () => {
      stubStorage()
      const gw = gateway()
      const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      await auth.signInWithPassword({ username: 'qa-user', password: 'right' })

      const refused = passwordAuth({ store: auth.store!, fetchImpl: gateway({ refreshOk: false }).fetchImpl })
      expect(await refused.refreshNow()).toBeNull()

      expect(auth.getToken(), 'a 401 is the session being over').toBeNull()
    })

    it('asks when storage reads but will not take a write (full)', async () => {
      vi.stubGlobal('localStorage', {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError')
        },
        removeItem: () => {},
      })
      const gw = gateway()
      expect(await passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl }).restore()).toBe(true)
      expect(refreshes(gw)).toBe(1)
    })

    it('asks when storage cannot be read at all', async () => {
      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('SecurityError')
        },
        setItem: () => {
          throw new Error('SecurityError')
        },
        removeItem: () => {
          throw new Error('SecurityError')
        },
      })
      const gw = gateway()
      const auth = passwordAuth({ store: createAuthStore(), fetchImpl: gw.fetchImpl })
      expect(await auth.restore()).toBe(true)
      expect(refreshes(gw)).toBe(1)
    })
  })

  it('polls only while signed in, and signs out at the Gateway', async () => {
    const gw = gateway()
    const auth = passwordAuth({
      store: createAuthStore(),
      fetchImpl: gw.fetchImpl,
      refreshIntervalMs: 1000,
    })
    expect(auth.refreshIntervalMs).toBe(1000)
    expect(await auth.refresh?.({} as never)).toBeNull()
    expect(gw.issued()).toBe(0)
    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
    expect(await auth.refresh?.({} as never)).toBe('t2')

    auth.signOut()
    expect(auth.getToken()).toBeNull()
    await vi.waitFor(() => expect(gw.calls.some((c) => c.url.endsWith('/auth/logout'))).toBe(true))
  })

  it('whoami asks the Gateway; permissions follow the token', async () => {
    const gw = gateway()
    const store = createAuthStore()
    const auth = passwordAuth({
      store,
      fetchImpl: gw.fetchImpl,
      getPermissions: (t) => ({ from: t }),
    })
    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })
    expect(store.getState().permissions).toEqual({ from: 't1' })
    expect(await auth.whoami()).toEqual({ kind: 'user', sub: 'qa-user' })
    const other = passwordAuth({ fetchImpl: gw.fetchImpl })
    expect(other.refreshIntervalMs).toBe(240000)
    await other.signInWithPassword({ username: 'qa-user', password: 'right' })
    expect(other.getToken()).toBe('t1')
    expect(
      authStore.getState().token,
      'its own store by default, so the session never reaches the persisted singleton',
    ).toBeNull()
    expect(
      other.store?.getState().token,
      'published, so the React hooks read the session from here',
    ).toBe('t1')
  })
})

/**
 * Where the access token physically ends up.
 *
 * The rest of this file passes an explicit `createAuthStore()`, so none of it
 * exercises the default — which is how `passwordAuth()` came to write the token
 * to `localStorage['mdk:auth']` while every description of it, including the
 * spec named "keeping the access token in memory", said otherwise.
 *
 * These assert against a real storage map rather than against the provider,
 * because the two are indistinguishable from the outside: `getToken()` returns
 * the token either way. Only reading the map tells you whether it is on disk.
 *
 * `vitest.config.js` runs this package in `environment: 'node'`, so there is no
 * `localStorage` and `authStore`'s persist middleware quietly falls back to an
 * in-memory map — the reason the gap was invisible. {@link inABrowser} supplies
 * one and re-imports the modules under it: `createJSONStorage` resolves its
 * backing store when `auth-store` is evaluated, so stubbing after the import
 * would be too late.
 */
describe('passwordAuth — where the access token lives', () => {
  type Browser = {
    disk: Map<string, string>
    passwordAuth: typeof passwordAuth
    authStore: typeof authStore
    createAuthStore: typeof createAuthStore
  }

  const inABrowser = async (seed: Record<string, string> = {}): Promise<Browser> => {
    const disk = new Map(Object.entries(seed))
    const api = {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => void disk.set(key, value),
      removeItem: (key: string) => void disk.delete(key),
    }
    vi.resetModules()
    vi.stubGlobal('window', { localStorage: api })
    vi.stubGlobal('localStorage', api)
    const auth = await import('./password-auth.js')
    const store = await import('../store/auth-store.js')
    return {
      disk,
      passwordAuth: auth.passwordAuth,
      authStore: store.authStore,
      createAuthStore: store.createAuthStore,
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('writes no token to localStorage when it picks the store itself', async () => {
    const browser = await inABrowser()
    const gw = gateway()
    const auth = browser.passwordAuth({ baseUrl: 'http://gw', fetchImpl: gw.fetchImpl })

    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })

    expect(auth.getToken(), 'the session is live').toBe('t1')
    /* The login id is written, and is not a secret: it proves nothing and
     * grants nothing. The token is the thing that must not be here. */
    expect([...browser.disk.keys()]).toEqual(['mdk:auth:epoch'])
    expect(browser.disk.get('mdk:auth:epoch')).not.toBe('t1')
    // Said the other way round, because this is the claim the docs make: no
    // value anywhere on disk contains the token.
    expect([...browser.disk.values()].join('|')).not.toContain('t1')
  })

  it('still persists when the caller asks for the singleton by name', async () => {
    const browser = await inABrowser()
    const gw = gateway()
    const auth = browser.passwordAuth({
      baseUrl: 'http://gw',
      store: browser.authStore,
      fetchImpl: gw.fetchImpl,
    })

    await auth.signInWithPassword({ username: 'qa-user', password: 'right' })

    expect(browser.disk.get('mdk:auth')).toContain('t1')
  })

  it('survives a reload through the refresh cookie, not through storage', async () => {
    const browser = await inABrowser()
    const gw = gateway()
    await browser.passwordAuth({ baseUrl: 'http://gw', fetchImpl: gw.fetchImpl })
      .signInWithPassword({ username: 'qa-user', password: 'right' })
    expect(browser.disk.has('mdk:auth')).toBe(false)

    // A reload: same disk, a new provider that starts with nothing in memory.
    const reloaded = browser.passwordAuth({ baseUrl: 'http://gw', fetchImpl: gw.fetchImpl })
    expect(reloaded.getToken()).toBeNull()

    expect(await reloaded.restore()).toBe(true)
    expect(reloaded.getToken(), 'a fresh token the Gateway issued against the cookie').toBe('t2')
  })

  it('drops a token an older version left on disk, memory copy included', async () => {
    // What upgrading finds: 0.15 persisted the access token here, and nothing
    // would ever come back for it. The flag no release wrote: it is here for a
    // browser that also ran a development build before 0.15.0.
    const browser = await inABrowser({
      'mdk:auth': JSON.stringify({ state: { token: 'stale-from-0.15' }, version: 0 }),
      'mdk:auth:session': '1',
    })
    expect(browser.authStore.getState().token, 'rehydrated at import').toBe('stale-from-0.15')

    browser.passwordAuth({ baseUrl: 'http://gw', fetchImpl: gateway().fetchImpl })

    expect(browser.disk.has('mdk:auth')).toBe(false)
    expect(browser.authStore.getState().token).toBeNull()
    expect(browser.disk.has('mdk:auth:session'), 'the pre-0.15.0 flag is cleaned up too').toBe(false)
  })

  it('keeps the session when upgrading from a version that wrote no hint', async () => {
    // 0.13/0.14 persisted the access token but never wrote `mdk:auth:session`.
    // Construction drops that token, so the only thing left to go on is the
    // refresh cookie — and with no hint, `restore()` has to ask rather than
    // assume. The tri-state hint is what makes that safe; reading an absent
    // hint as "signed out" would log every upgrading user out on first load.
    const browser = await inABrowser({
      'mdk:auth': JSON.stringify({ state: { token: 'token-from-0.14' }, version: 0 }),
    })
    const gw = gateway()

    const auth = browser.passwordAuth({ baseUrl: 'http://gw', fetchImpl: gw.fetchImpl })
    expect(browser.disk.has('mdk:auth'), 'the old token is still dropped').toBe(false)

    expect(await auth.restore()).toBe(true)
    expect(auth.getToken(), 'a fresh token, issued against the surviving cookie').toBe('t2')
  })

  it('leaves a persisted session alone when the caller supplied a store', async () => {
    // A bearerTokenAuth or gatewayRedirectAuth app legitimately keeps its
    // session in `mdk:auth`; constructing a password provider beside one must
    // not sign it out.
    const browser = await inABrowser({
      'mdk:auth': JSON.stringify({ state: { token: 'someone-elses' }, version: 0 }),
    })

    browser.passwordAuth({ store: browser.createAuthStore(), fetchImpl: gateway().fetchImpl })

    expect(browser.disk.get('mdk:auth')).toContain('someone-elses')
  })
})

/**
 * The sequence that broke Google sign-in three times over, now asserted
 * end to end: a visitor lands on the app before signing in, that first
 * `restore()` is answered 401, and the OAuth callback then sets the refresh
 * cookie where the page cannot see it. Nothing the page remembers may be
 * allowed to suppress the next request.
 */
describe('passwordAuth — a session the page did not start', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('restores after an OAuth sign-in that follows a refused one', async () => {
    const disk = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => void disk.set(key, value),
      removeItem: (key: string) => void disk.delete(key),
    })

    let hasCookie = false
    let refreshes = 0
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const fetchImpl = (async (url: string) => {
      if (!url.endsWith('/auth/refresh')) return json(200, {})
      refreshes += 1
      return hasCookie
        ? json(200, { tokenType: 'Bearer', accessToken: 'from-the-cookie', expiresIn: 600 })
        : json(401, { message: 'ERR_AUTH_UNAUTHORIZED' })
    }) as unknown as typeof fetch

    // A first visit with no session: the refresh is refused.
    expect(await passwordAuth({ store: createAuthStore(), fetchImpl }).restore()).toBe(false)

    // The operator signs in with Google. The Gateway's callback sets the
    // cookie and redirects back; this page ran no sign-in of its own and so
    // has no way to know anything changed.
    hasCookie = true

    const reloaded = passwordAuth({ store: createAuthStore(), fetchImpl })
    expect(await reloaded.restore(), 'the cookie exists, so the session comes back').toBe(true)
    expect(reloaded.getToken()).toBe('from-the-cookie')
    expect(refreshes, 'it asked again rather than trusting the earlier refusal').toBe(2)
    expect([...disk.keys()], 'and remembered nothing that could go stale').toEqual([])
  })
})
