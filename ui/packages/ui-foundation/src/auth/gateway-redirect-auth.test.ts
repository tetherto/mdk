import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GATEWAY_REFRESH_INTERVAL_MS, gatewayRedirectAuth } from './gateway-redirect-auth'
import { createMdkQueryClient } from '@/query/client'
import { createAuthStore } from '@/store/auth-store'
import { MdkFetchError } from '@/types/api-mining.types'

const freshStore = () => createAuthStore()

/* The shape the legacy mining Gateway issues — `pub:api:<uuid>-<userId>-roles:…`,
 * from `_issueDbToken` in `@tetherto/svc-facs-auth`. The uuid is synthetic.
 *
 * The `-roles:` run is what `getRoles` reads and what the refresh call echoes
 * back, and the hyphen is the whole point: this file used to assert against
 * `session:abc:roles:admin:site_manager`, a shape no producer emits, so it kept
 * passing while the parse returned nothing for every real token. */
const TOKEN = 'pub:api:00000000-0000-4000-8000-000000000000-7-roles:admin:site_manager'

const NONCE = 'nonce-1234'

/* The nonce `signIn` parks in the tab and `bootstrap` checks on the way back.
 * A `Map` rather than a stub object so a test can watch it being consumed. */
const stubSessionStorage = (initial: string | null = null) => {
  const entries = new Map<string, string>()
  if (initial !== null) entries.set('mdk:auth:oauth-state', initial)
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  })
  return entries
}

const stubLocation = (search: string) => {
  const replaceState = vi.fn()
  vi.stubGlobal('window', {
    location: { search, pathname: '/dashboard', hash: '' },
    history: { state: null, replaceState },
  })
  return replaceState
}

describe('gatewayRedirectAuth', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('bootstrap', () => {
    it('captures a token whose state matches the pending nonce, and scrubs both from the URL', () => {
      const store = freshStore()
      stubSessionStorage(NONCE)
      const replaceState = stubLocation(`?authToken=${TOKEN}&state=${NONCE}&tab=live`)

      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(store.getState().token).toBe(TOKEN)
      expect(replaceState).toHaveBeenCalledWith(null, '', '/dashboard?tab=live')
    })

    it('drops the query string entirely when the token and state were the only params', () => {
      const store = freshStore()
      stubSessionStorage(NONCE)
      const replaceState = stubLocation(`?authToken=${TOKEN}&state=${NONCE}`)

      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(replaceState).toHaveBeenCalledWith(null, '', '/dashboard')
    })

    it('refuses a token nobody asked for — the login-CSRF case — but still scrubs the URL', () => {
      const store = freshStore()
      stubSessionStorage(null) // no sign-in started in this tab
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const replaceState = stubLocation(`?authToken=${TOKEN}`)

      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(store.getState().token).toBeNull()
      expect(replaceState).toHaveBeenCalledWith(null, '', '/dashboard')
      expect(warn).toHaveBeenCalledOnce()
    })

    it('refuses a token whose state does not match the pending nonce', () => {
      const store = freshStore()
      stubSessionStorage(NONCE)
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      stubLocation(`?authToken=${TOKEN}&state=someone-elses-nonce`)

      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(store.getState().token).toBeNull()
    })

    it('consumes the nonce, so a replayed callback URL no longer works', () => {
      const entries = stubSessionStorage(NONCE)
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      const first = freshStore()
      stubLocation(`?authToken=${TOKEN}&state=${NONCE}`)
      gatewayRedirectAuth({ store: first }).bootstrap?.()
      expect(first.getState().token).toBe(TOKEN)
      expect(entries.has('mdk:auth:oauth-state')).toBe(false)

      const replayed = freshStore()
      stubLocation(`?authToken=${TOKEN}&state=${NONCE}`)
      gatewayRedirectAuth({ store: replayed }).bootstrap?.()
      expect(replayed.getState().token).toBeNull()
    })

    /* A rejected callback still has to be cleaned up. Leaving it on the URL
     * puts a token in history, and `RequireAuth` persists the current path to
     * sessionStorage on its way past — which is how a token ends up somewhere
     * it was never meant to go. */
    it('scrubs a malformed token from the URL instead of leaving it there', () => {
      const store = freshStore()
      stubSessionStorage(NONCE)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const replaceState = stubLocation(`?authToken=abc%20def&state=${NONCE}&tab=live`)

      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(store.getState().token).toBeNull()
      expect(replaceState).toHaveBeenCalledWith(null, '', '/dashboard?tab=live')
      expect(warn.mock.calls[0]?.[0]).toMatch(/malformed/)
    })

    it('spends the pending nonce on a malformed token, so it cannot be reused', () => {
      const entries = stubSessionStorage(NONCE)
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      stubLocation(`?authToken=${'a'.repeat(5000)}&state=${NONCE}`)

      gatewayRedirectAuth({ store: freshStore() }).bootstrap?.()

      expect(entries.has('mdk:auth:oauth-state')).toBe(false)
    })

    it('leaves a URL with no callback on it completely alone', () => {
      const entries = stubSessionStorage(NONCE)
      const replaceState = stubLocation('?tab=live')

      gatewayRedirectAuth({ store: freshStore() }).bootstrap?.()

      expect(replaceState).not.toHaveBeenCalled()
      expect(entries.get('mdk:auth:oauth-state'), 'an unrelated navigation must not spend it')
        .toBe(NONCE)
    })

    it('adopts an unverified token when requireState is explicitly disabled', () => {
      const store = freshStore()
      stubSessionStorage(null)
      stubLocation(`?authToken=${TOKEN}`)

      gatewayRedirectAuth({ store, requireState: false }).bootstrap?.()

      expect(store.getState().token).toBe(TOKEN)
    })

    it('is a no-op with no token on the URL, leaving a rehydrated session intact', () => {
      const store = freshStore()
      store.getState().setToken('rehydrated')
      stubSessionStorage(null)
      const replaceState = stubLocation('?tab=live')

      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(store.getState().token).toBe('rehydrated')
      expect(replaceState).not.toHaveBeenCalled()
    })

    it('applies getPermissions to the captured token', () => {
      const store = freshStore()
      stubSessionStorage(NONCE)
      stubLocation(`?authToken=${TOKEN}&state=${NONCE}`)

      gatewayRedirectAuth({
        store,
        getPermissions: (token) => ({ caps: token.split(':').slice(-2) }),
      }).bootstrap?.()

      expect(store.getState().permissions).toEqual({ caps: ['admin', 'site_manager'] })
    })
  })

  describe('signIn', () => {
    /**
     * `href` is a real absolute URL, as a browser's always is. It is what a
     * same-origin `oauthBaseUrl` resolves against, so an empty-string stub
     * would be testing a page that cannot exist.
     */
    const stubRedirectTarget = () => {
      const location = {
        href: 'https://app.test/dashboard',
        search: '',
        pathname: '/dashboard',
        hash: '',
      }
      vi.stubGlobal('window', { location, history: { state: null, replaceState: vi.fn() } })
      vi.stubGlobal('crypto', { randomUUID: () => NONCE })
      return location
    }

    it('redirects to the Google OAuth path carrying a state nonce', () => {
      const location = stubRedirectTarget()
      const entries = stubSessionStorage()

      gatewayRedirectAuth({ oauthBaseUrl: 'https://oauth.test' }).signIn?.()

      expect(location.href).toBe(`https://oauth.test/oauth/google?state=${NONCE}`)
      expect(entries.get('mdk:auth:oauth-state')).toBe(NONCE)
    })

    it('ends the current session before leaving, so the return is a sign-in', () => {
      // Reaching the sign-in page with a token still held is ordinary. Letting
      // `bootstrap` write the new identity's token over the old one would make
      // an account change look like a refresh to anything watching the store —
      // and `@tetherto/mdk-ui-agent` keys its transcript's lifetime on that.
      stubRedirectTarget()
      stubSessionStorage()
      const store = freshStore()
      store.getState().setToken('someone-elses-token')

      gatewayRedirectAuth({ oauthBaseUrl: 'https://oauth.test', store }).signIn?.()

      expect(store.getState().token).toBeNull()
    })

    it('trims trailing slashes off the base URL', () => {
      const location = stubRedirectTarget()
      stubSessionStorage()

      gatewayRedirectAuth({ oauthBaseUrl: 'https://oauth.test///' }).signIn?.()

      expect(location.href).toBe(`https://oauth.test/oauth/google?state=${NONCE}`)
    })

    it('round-trips: the nonce signIn parked is the one bootstrap accepts', () => {
      const location = stubRedirectTarget()
      stubSessionStorage()
      const provider = gatewayRedirectAuth({ oauthBaseUrl: 'https://oauth.test' })

      provider.signIn?.()
      const returned = new URL(location.href).searchParams.get('state')

      const store = freshStore()
      stubLocation(`?authToken=${TOKEN}&state=${returned}`)
      gatewayRedirectAuth({ store }).bootstrap?.()

      expect(store.getState().token).toBe(TOKEN)
    })

    it('throws a directive error when no oauthBaseUrl was configured', () => {
      stubRedirectTarget()
      stubSessionStorage()

      expect(() => gatewayRedirectAuth().signIn?.()).toThrow(/oauthBaseUrl/)
    })

    /* `''` is not a missing config — it is the same-origin deployment, where
     * the Gateway sits behind the UI's own host. That is what `apiBaseUrl: ''`
     * already means, what the SameSite=Strict refresh cookie needs, and what
     * `<SignInGoogleButton oauthBaseUrl="" />` has always passed. Demanding an
     * absolute URL here threw on click and took those deployments' sign-in
     * down entirely. */
    it("treats '' as this origin rather than a missing config", () => {
      const location = stubRedirectTarget()
      const entries = stubSessionStorage()

      gatewayRedirectAuth({ oauthBaseUrl: '' }).signIn?.()

      expect(location.href).toBe(`https://app.test/oauth/google?state=${NONCE}`)
      expect(entries.get('mdk:auth:oauth-state'), 'the nonce is still minted').toBe(NONCE)
    })

    it('resolves a path-only base against this origin too', () => {
      const location = stubRedirectTarget()
      stubSessionStorage()

      gatewayRedirectAuth({ oauthBaseUrl: '/gateway' }).signIn?.()

      expect(location.href).toBe(`https://app.test/gateway/oauth/google?state=${NONCE}`)
    })

    it('still lets an absolute base win over the current origin', () => {
      const location = stubRedirectTarget()
      stubSessionStorage()

      gatewayRedirectAuth({ oauthBaseUrl: 'https://id.example' }).signIn?.()

      expect(location.href).toBe(`https://id.example/oauth/google?state=${NONCE}`)
    })

    /* `crypto.randomUUID` is secure-context only, and a Gateway on a site LAN
     * is reached over plain http — `http://10.0.0.4:3000`. Without a fallback
     * the click throws before the nonce is stored or the page leaves, which
     * takes sign-in down on exactly those deployments. */
    it('mints a nonce on an insecure origin, where randomUUID does not exist', () => {
      const location = {
        href: 'https://app.test/dashboard',
        search: '',
        pathname: '/dashboard',
        hash: '',
      }
      vi.stubGlobal('window', { location, history: { state: null, replaceState: vi.fn() } })
      vi.stubGlobal('crypto', {
        getRandomValues: (array: Uint8Array) => {
          for (let i = 0; i < array.length; i += 1) array[i] = i
          return array
        },
      })
      const entries = stubSessionStorage()

      gatewayRedirectAuth({ oauthBaseUrl: 'https://oauth.test' }).signIn?.()

      const state = new URL(location.href).searchParams.get('state')
      expect(state).toBe('000102030405060708090a0b0c0d0e0f')
      expect(entries.get('mdk:auth:oauth-state')).toBe(state)
    })

    it('refuses to start sign-in rather than use a guessable nonce', () => {
      vi.stubGlobal('window', {
        location: { href: '', search: '', pathname: '/', hash: '' },
        history: { state: null, replaceState: vi.fn() },
      })
      vi.stubGlobal('crypto', {})
      stubSessionStorage()

      expect(() =>
        gatewayRedirectAuth({ oauthBaseUrl: 'https://oauth.test' }).signIn?.(),
      ).toThrow(/WebCrypto/)
    })
  })

  describe('refresh', () => {
    it('posts the current roles and returns the reissued token', async () => {
      const store = freshStore()
      store.getState().setToken(TOKEN)

      const fetchSpy = vi.fn(async () =>
        new Response(JSON.stringify({ token: 'reissued' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      vi.stubGlobal('fetch', fetchSpy)

      const auth = gatewayRedirectAuth({ store })
      const client = createMdkQueryClient({ apiBaseUrl: 'http://api.test', auth })

      await expect(auth.refresh?.(client)).resolves.toBe('reissued')
      /* The provider adopts the new token itself — the caller only schedules. */
      expect(store.getState().token).toBe('reissued')

      const [url, init] = fetchSpy.mock.calls[0] ?? []
      expect(url).toBe('http://api.test/auth/token')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body))).toEqual({ roles: ['admin', 'site_manager'] })
    })

    it('resolves null without a request when there is no session to refresh', async () => {
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)

      const auth = gatewayRedirectAuth({ store: freshStore() })
      const client = createMdkQueryClient({ apiBaseUrl: 'http://api.test', auth })

      await expect(auth.refresh?.(client)).resolves.toBeNull()
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('resolves null when the Gateway answers without a token', async () => {
      const store = freshStore()
      store.getState().setToken(TOKEN)
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      )

      const auth = gatewayRedirectAuth({ store })
      const client = createMdkQueryClient({ apiBaseUrl: 'http://api.test', auth })

      await expect(auth.refresh?.(client)).resolves.toBeNull()
    })

    /* The 400 an MDK Gateway answers with: `/auth/token` there requires an
     * `assertion`, so the body this provider sends is refused by schema
     * validation. Verified against a running 1.0 Gateway:
     *   {"statusCode":400,"message":"body must have required property 'assertion'"} */
    it('says why the renewal failed when it is pointed at an MDK Gateway', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const store = freshStore()
      store.getState().setToken(TOKEN)
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(
            JSON.stringify({ message: "body must have required property 'assertion'" }),
            { status: 400, headers: { 'content-type': 'application/json' } },
          ),
        ),
      )

      const auth = gatewayRedirectAuth({ store })
      const client = createMdkQueryClient({ apiBaseUrl: 'http://api.test', auth })

      await expect(auth.refresh?.(client)).rejects.toThrow()

      /* Three failing renewals, the last from a provider of its own: the
       * renewal runs on a timer, so a limit that only held within one call —
       * or only within one provider — would still fill the console for as long
       * as the tab stayed open. Without the module-level guard this is three
       * warnings rather than one, which is what makes the limit tested rather
       * than merely present. */
      await expect(auth.refresh?.(client)).rejects.toThrow()
      await expect(gatewayRedirectAuth({ store }).refresh?.(client)).rejects.toThrow()

      expect(warn).toHaveBeenCalledOnce()
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/passwordAuth\(\)/)

      /* A 400 says the request was wrong, not that the session is over —
       * signing the operator out over a misconfiguration would be worse. */
      expect(auth.isSessionEnded?.(new MdkFetchError(400, 'x'))).toBe(false)
      warn.mockRestore()
    })
  })

  describe('session contract', () => {
    it('counts both 401 and 500 as the session ending', () => {
      const auth = gatewayRedirectAuth({ store: freshStore() })

      expect(auth.isSessionEnded?.(new MdkFetchError(401, 'x'))).toBe(true)
      expect(auth.isSessionEnded?.(new MdkFetchError(500, 'x'))).toBe(true)
      expect(auth.isSessionEnded?.(new MdkFetchError(404, 'x'))).toBe(false)
      expect(auth.isSessionEnded?.(new Error('500'))).toBe(false)
    })

    it('exposes the 250 s refresh cadence by default and honours an override', () => {
      expect(gatewayRedirectAuth().refreshIntervalMs).toBe(GATEWAY_REFRESH_INTERVAL_MS)
      expect(GATEWAY_REFRESH_INTERVAL_MS).toBe(250_000)
      expect(gatewayRedirectAuth({ refreshIntervalMs: 0 }).refreshIntervalMs).toBe(0)
    })

    it('reads roles out of the token', () => {
      expect(gatewayRedirectAuth().getRoles?.(TOKEN)).toEqual(['admin', 'site_manager'])
      expect(gatewayRedirectAuth().getRoles?.('no-roles')).toEqual([])
    })

    it('clears token and permissions on signOut', () => {
      const store = freshStore()
      store.getState().setToken(TOKEN)
      store.getState().setPermissions({ superAdmin: true })

      gatewayRedirectAuth({ store }).signOut()

      expect(store.getState().token).toBeNull()
      expect(store.getState().permissions).toBeNull()
    })

    it('derives no permissions unless the app supplies a mapping', () => {
      expect(gatewayRedirectAuth().getPermissions).toBeUndefined()
    })
  })
})
