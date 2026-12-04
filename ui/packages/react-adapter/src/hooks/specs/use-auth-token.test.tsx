import {
  authStore,
  bearerTokenAuth,
  createAuthStore,
  gatewayRedirectAuth,
  passwordAuth,
} from '@tetherto/mdk-ui-foundation'
import { renderHook } from '@testing-library/react'
import { act, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MdkProvider } from '@/provider/mdk-provider'
import { useAuthToken } from '../use-auth-token'

const NONCE = 'nonce-1234'

const setLocation = (search: string, pathname = '/') => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, pathname, search, hash: '' },
  })
}

/** The pending-flow nonce `gatewayRedirectAuth.bootstrap` checks for. */
const pendSignIn = (nonce: string | null = NONCE) => {
  window.sessionStorage.clear()
  if (nonce !== null) window.sessionStorage.setItem('mdk:auth:oauth-state', nonce)
}

const withAuth =
  (auth: Parameters<typeof MdkProvider>[0]['auth']) =>
  ({ children }: { children: ReactNode }) => <MdkProvider auth={auth}>{children}</MdkProvider>

describe('useAuthToken', () => {
  let replaceStateSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    authStore.getState().reset()
    window.sessionStorage.clear()
    replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {})
  })

  afterEach(() => {
    replaceStateSpy.mockRestore()
    authStore.getState().reset()
  })

  describe('under the Gateway redirect provider', () => {
    it('persists a state-verified ?authToken= into the store', () => {
      pendSignIn()
      setLocation(`?authToken=tok-1&state=${NONCE}`)

      renderHook(() => useAuthToken(), { wrapper: withAuth(gatewayRedirectAuth()) })

      expect(authStore.getState().token).toBe('tok-1')
    })

    it('strips the param from the URL via history.replaceState', () => {
      pendSignIn()
      setLocation(`?authToken=tok-1&state=${NONCE}&foo=bar`, '/dashboard')

      renderHook(() => useAuthToken(), { wrapper: withAuth(gatewayRedirectAuth()) })

      expect(replaceStateSpy).toHaveBeenCalledOnce()
      const [, , url] = replaceStateSpy.mock.calls[0]!
      expect(url).toBe('/dashboard?foo=bar')
    })

    it('does nothing when the URL has no authToken param', () => {
      setLocation('?foo=bar')

      const { result } = renderHook(() => useAuthToken(), {
        wrapper: withAuth(gatewayRedirectAuth()),
      })

      expect(result.current).toBeNull()
      expect(replaceStateSpy).not.toHaveBeenCalled()
    })

    it('returns the token from the store so consumers can react to it', () => {
      pendSignIn()
      setLocation(`?authToken=fresh&state=${NONCE}`)

      const { result } = renderHook(() => useAuthToken(), {
        wrapper: withAuth(gatewayRedirectAuth()),
      })

      expect(result.current).toBe('fresh')
    })
  })

  it('does not capture ?authToken= under the default provider', () => {
    setLocation('?authToken=tok-from-a-link')

    const { result } = renderHook(() => useAuthToken())

    expect(result.current).toBeNull()
    expect(authStore.getState().token).toBeNull()
  })

  describe('provider-supplied store', () => {
    it('reads the token out of the store the provider was built with', () => {
      const store = createAuthStore()
      store.getState().setToken('in-memory-token')
      setLocation('')

      const { result } = renderHook(() => useAuthToken(), {
        wrapper: withAuth(bearerTokenAuth({ store })),
      })

      expect(result.current).toBe('in-memory-token')
      expect(authStore.getState().token, 'the singleton must stay untouched').toBeNull()
    })

    it('re-renders when that store changes, not when the singleton does', () => {
      const store = createAuthStore()
      setLocation('')

      const { result } = renderHook(() => useAuthToken(), {
        wrapper: withAuth(bearerTokenAuth({ store })),
      })
      expect(result.current).toBeNull()

      act(() => authStore.getState().setToken('singleton-noise'))
      expect(result.current).toBeNull()

      act(() => store.getState().setToken('provider-token'))
      expect(result.current).toBe('provider-token')
    })

    it('reads a password session, which keeps its token out of the singleton', async () => {
      // The end-to-end statement behind `passwordAuth()`'s in-memory default:
      // the hook finds the session, and `localStorage` never sees it. Asserted
      // here rather than in ui-foundation because it takes both halves — the
      // provider choosing its own store, and the hook following it there.
      setLocation('')
      const auth = passwordAuth({
        baseUrl: 'http://gw',
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({ tokenType: 'Bearer', accessToken: 'password-token', expiresIn: 600 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )) as unknown as typeof fetch,
      })

      const { result } = renderHook(() => useAuthToken(), { wrapper: withAuth(auth) })
      expect(result.current).toBeNull()

      await act(() => auth.signInWithPassword({ username: 'qa-user', password: 'right' }))

      expect(result.current).toBe('password-token')
      expect(authStore.getState().token, 'the singleton must stay untouched').toBeNull()
      expect(window.localStorage.getItem('mdk:auth')).toBeNull()
    })
  })
})

