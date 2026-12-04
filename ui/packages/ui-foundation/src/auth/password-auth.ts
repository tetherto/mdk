/**
 * Password sign-in against an MDK Gateway, through the Kernel's token issuer.
 *
 * The Gateway answers `POST /auth/login` with a short-lived access token in the
 * body and keeps the refresh token in an httpOnly, SameSite=Strict cookie the
 * page cannot read. This provider holds the access token in memory only, renews
 * it from the cookie on a timer and whenever a request comes back 401, and
 * restores the session on reload with one silent refresh, skipped only once
 * this browser has signed out. Signing out ends the session at the issuer.
 *
 * Nothing it holds is written to `localStorage`. Keeping the refresh token in a
 * cookie scripts cannot read buys nothing if the access token sits on disk next
 * to it, where any injected script can read it and where it outlives the tab —
 * so the default store is a fresh {@link createAuthStore}, not the persisted
 * `authStore` singleton. Reload is covered by the cookie, not by the token:
 * call {@link PasswordAuthProvider.restore} before the first render.
 *
 * @category auth
 */

import type { QueryClient } from '@tanstack/query-core'

import { createBearerFetcher } from '../query/mdk-fetch.js'
import type { Fetcher } from '../query/runtime.js'
import { claimActiveAuthStore } from '../store/active-auth-store.js'
import { authStore, createAuthStore } from '../store/auth-store.js'
import { MdkFetchError } from '../types/api-mining.types.js'
import { beginSessionEpoch, endSessionEpoch } from './session-epoch.js'
import { forgetSessionHint } from './session-hint.js'
import {
  applySession,
  type AuthProvider,
  type AuthTokenStore,
  isSessionExpiredError,
} from './provider.js'

export type PasswordAuthOptions = {
  /** The Gateway's origin; `''` (default) for relative URLs through the dev proxy. */
  baseUrl?: string
  /**
   * Token store. Defaults to a fresh {@link createAuthStore} — in memory, never
   * written to `localStorage`. Whatever you pass is published as
   * {@link AuthProvider.store}, so the React hooks read that store and not the
   * singleton.
   *
   * Pass the `authStore` singleton to persist the access token across reloads
   * instead. That is a readable token on disk, surviving the tab and available
   * to any injected script, and it is not needed: `restore()` rebuilds the
   * session from the refresh cookie.
   */
  store?: AuthTokenStore
  /** Override `fetch` (tests). */
  fetchImpl?: typeof fetch
  /** How often to renew the access token. Defaults to 4 minutes (the Gateway's tokens last 10). */
  refreshIntervalMs?: number
  /** See {@link AuthProvider.getPermissions}. */
  getPermissions?: (token: string) => unknown
}

export type PasswordCredentials = { username: string; password: string }

/** The identity a token carries, as `GET /auth/me` reports it. */
export type GatewayIdentity = {
  kind: 'user' | 'serviceaccount'
  sub: string
  email?: string
  groups?: string[]
}

export type PasswordAuthProvider = AuthProvider & {
  /**
   * The store this session lives in — always present, unlike
   * {@link AuthProvider.store}, which is optional because a provider need not
   * keep one (`noAuth()` does not).
   *
   * Narrowed here so reading it does not need a non-null assertion. A consumer
   * that wants the token out of the provider — to subscribe to it, or to seed
   * a dev session — otherwise has to write `provider.store!` to assert
   * something this function guarantees.
   */
  store: AuthTokenStore
  /** Sign in; resolves once the access token is stored, rejects with an `MdkFetchError` (401 for bad credentials, 429 when throttled). */
  signInWithPassword: (credentials: PasswordCredentials) => Promise<void>
  /** Renew the access token from the refresh cookie now; `null` when there is no session to renew. */
  refreshNow: () => Promise<string | null>
  /**
   * Restore a session after a reload (one silent refresh); resolves whether one was found. Await it before the first render.
   *
   * Works for a session this page never signed in for — an OAuth callback that
   * set the refresh cookie at the Gateway and redirected back — because the
   * cookie, not any local record, is what it presents. It skips the request
   * only once this browser has signed out here, which is the one state that
   * proves there is nothing to find.
   */
  restore: () => Promise<boolean>
  /** Who the current token belongs to, from the Gateway. */
  whoami: () => Promise<GatewayIdentity>
  /** A `Fetcher` that sends the token and, on a 401, renews it once and retries. Pass it to `createMdkQueryClient`. */
  fetcher: Fetcher
}

const DEFAULT_REFRESH_INTERVAL_MS = 4 * 60 * 1000

/**
 * Drop the access token an older version of this package persisted.
 *
 * Up to 0.15 the default store was the `authStore` singleton, so every
 * `passwordAuth()` app has a readable token sitting in `localStorage['mdk:auth']`
 * that nothing would ever come back for — the fix removes the write, not the
 * writes already made. `reset()` as well as `clearStorage()`, because the
 * singleton rehydrated that token into memory when the module was imported and
 * anything still reading the singleton directly would otherwise keep seeing it.
 *
 * Only called when the caller passed no `store`, which is exactly the case where
 * this provider just stopped using the singleton. A `bearerTokenAuth` or
 * `gatewayRedirectAuth` app needs `mdk:auth` and never reaches here.
 *
 * The session hint is deliberately left in place: it holds no secret, and
 * `restore()` reads it to decide whether a refresh is worth asking for. Clearing
 * it would sign an upgrading user out, which is the one outcome this change owes
 * them against.
 */
const forgetPersistedSession = (): void => {
  try {
    /* `reset()` before `clearStorage()`, not after: `reset()` is a `set`, and
     * the persist middleware writes the new state straight back — clearing
     * first would leave `{"token":null}` on disk under the key we just removed. */
    authStore.getState().reset()
    authStore.persist.clearStorage()
  } catch {
    // Storage blocked, or no DOM: there was nothing persisted to forget.
  }
}

/** Web Locks name every tab of this origin refreshes under, so they take turns. */
const REFRESH_LOCK = 'mdk-auth-refresh'

type LockManagerLike = { request: <T>(name: string, fn: () => Promise<T>) => Promise<T> }

/**
 * Run `fn` holding a lock shared by every tab, where the browser has Web Locks.
 * The refresh cookie is shared too, and it rotates: two tabs presenting it at
 * once would look like a stolen token.
 */
const acrossTabs = <T>(fn: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks
  return locks ? locks.request(REFRESH_LOCK, fn) : fn()
}

type TokenReply = { accessToken: string; expiresIn: number; tokenType: string }

/**
 * Trailing `/` stripped by index rather than with `/\/+$/`: that pattern retries
 * the same run of slashes from every start position, so a long run costs
 * quadratic time. Walking back once and slicing once is linear.
 */
const stripTrailingSlashes = (value: string): string => {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') end--
  return end === value.length ? value : value.slice(0, end)
}

/**
 * Signs a user in with a username and password through the Gateway, and keeps that
 * session alive. The access token is short-lived and held in memory; the refresh
 * token is an httpOnly cookie, renewed on a timer (`refreshIntervalMs`, four minutes by
 * default) and again whenever a request comes back 401, and restored once on reload by
 * calling `restore()`.
 *
 * This is the auth provider for a dashboard served by an MDK stack. Pass the result
 * to `MdkProvider` as `auth`, and its `fetcher` as `fetcher`.
 *
 * "In memory" is the default, not a hope: with no `store` the session goes in a
 * fresh {@link createAuthStore}, and any token an older version of this package
 * left in `localStorage` is dropped on construction. See
 * {@link PasswordAuthOptions.store} for how to opt back into persistence, and
 * why you should not.
 *
 * @category auth
 */
export const passwordAuth = (options: PasswordAuthOptions = {}): PasswordAuthProvider => {
  /* No `store` means this app takes the provider's own word for where the token
   * lives, so put it somewhere nothing can read off disk. Up to 0.15 this was
   * the persisted `authStore` singleton, which contradicted every description of
   * this provider — including the one above. */
  const store = options.store ?? createAuthStore()
  /* So the module-level `mdkFetch` sends this session's token: it is built once
   * at import and cannot be handed a provider. See `setActiveAuthStore`. */
  claimActiveAuthStore(store)
  if (options.store === undefined) forgetPersistedSession()
  /* Unconditional, unlike the token purge: this key is this package's alone,
   * holds no session, and nothing reads it any more. */
  forgetSessionHint()
  const base = stripTrailingSlashes(options.baseUrl ?? '')
  const fetchImpl = (): typeof fetch => options.fetchImpl ?? globalThis.fetch

  const post = async (path: string): Promise<Response> =>
    fetchImpl()(`${base}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    })

  const fail = async (response: Response): Promise<never> => {
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    throw new MdkFetchError(
      response.status,
      `HTTP ${response.status}: ${response.statusText}`,
      body,
    )
  }

  let provider: PasswordAuthProvider

  const setSession = (token: string | null): void => {
    applySession(provider, store, token)
  }

  // One renewal at a time: concurrent 401s share it, and the refresh token
  // (which rotates) is never presented twice, from this page (shared promise)
  // or from another tab (the cross-tab lock). Should two clients still present
  // it at once, the issuer gives both the same successor.
  /* Why the last renewal produced nothing, when it was not the session
   * ending. Read by `fetcher` below: a request that 401s while the Gateway is
   * merely busy must not surface as a session-expired error, or the query
   * client signs the operator out — and `signOut()` posts `/auth/logout`,
   * which ends the cookie session that was still perfectly good. */
  let renewalFailure: MdkFetchError | null = null
  let renewing: Promise<string | null> | null = null
  const refreshNow = (): Promise<string | null> => {
    if (!renewing) {
      renewing = acrossTabs(async () => {
        const response = await post('/auth/refresh')
        if (!response.ok) {
          /* Only a 401 says the session is over. A 429 or 503 is the Gateway
           * being busy or briefly away, and the refresh cookie is very likely
           * still good — so the token it issued stays, and the caller is told
           * this attempt produced nothing.
           *
           * Clearing on any failure used to be survivable because the token
           * was persisted and the next load picked it up again. Held in memory
           * it is not: one 503 on the renewal timer would drop the operator to
           * the sign-in page mid-shift, and `ui-agent` reads that same
           * transition as a sign-out and wipes the transcripts. */
          if (response.status !== 401) {
            renewalFailure = new MdkFetchError(
              response.status,
              `HTTP ${response.status}: ${response.statusText}`,
              undefined,
            )
            return null
          }

          renewalFailure = null
          applySession(provider, store, null)
          endSessionEpoch()
          return null
        }
        const { accessToken } = (await response.json()) as TokenReply
        renewalFailure = null
        setSession(accessToken)
        return accessToken
      }).finally(() => {
        renewing = null
      })
    }
    return renewing
  }

  const bearer = createBearerFetcher({
    getToken: () => store.getState().token,
    fetchImpl: options.fetchImpl,
  })
  const fetcher: Fetcher = async <T>(url: string, init?: RequestInit): Promise<T> => {
    try {
      return await bearer<T>(url, init)
    } catch (error) {
      if (!isSessionExpiredError(error)) throw error
      // An access token that ran out between renewals: renew once, then let a second 401 end the session.
      if ((await refreshNow()) === null) {
        /* A renewal the Gateway could not serve right now is not the session
         * ending, and must not be reported as one — the query client's guard
         * treats a 401 as "signed out" and calls `signOut()`, which would end
         * a cookie session that is still valid. Surface why the renewal
         * failed instead. */
        throw renewalFailure ?? error
      }
      return bearer<T>(url, init)
    }
  }

  provider = {
    getToken: () => store.getState().token,
    signInWithPassword: async ({ username, password }) => {
      const response = await fetchImpl()(`${base}/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      if (!response.ok) await fail(response)
      const { accessToken } = (await response.json()) as TokenReply
      /* Clear first, so the store passes through "no session" on the way in.
       * Signing in while a token is already held is reachable — the sign-in
       * route is not behind the auth guard — and writing the new token straight
       * over the old one makes an account change indistinguishable from a
       * refresh to anything watching the store. Per-session state elsewhere
       * (`@tetherto/mdk-ui-agent`'s transcripts) keys off exactly that, so the
       * previous operator's data would survive into the new session. */
      setSession(null)
      /* A person signing in, as distinct from a session coming back: this is
       * the one place `passwordAuth` can tell the difference, and per-session
       * state reads it to decide whether the operator changed. `restore()` and
       * the refresh timer deliberately leave it alone. */
      beginSessionEpoch()
      setSession(accessToken)
    },
    signOut: () => {
      endSessionEpoch()
      setSession(null)
      // Best effort: the cookie is cleared and the session ended even if the page is closing.
      void post('/auth/logout').catch(() => {})
    },
    refresh: async (_client: QueryClient) => (store.getState().token ? refreshNow() : null),
    refreshIntervalMs: options.refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS,
    refreshNow,
    /* Always asks. The cookie is httpOnly, so the only way to learn whether a
     * session exists is to present it — and the page cannot cache that answer,
     * because a session can begin where the page cannot see it (the OAuth
     * callback sets the cookie at the Gateway). See `session-hint.ts` for the
     * flag this used to consult and the three bugs it caused. */
    restore: async () => (await refreshNow().catch(() => null)) !== null,
    whoami: () => fetcher<GatewayIdentity>(`${base}/auth/me`),
    fetcher,
    isSessionEnded: isSessionExpiredError,
    store,
    ...(options.getPermissions ? { getPermissions: options.getPermissions } : {}),
  }
  return provider
}
