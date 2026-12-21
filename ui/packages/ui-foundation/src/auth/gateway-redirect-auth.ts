/**
 * The Gateway redirect session flow, as an `AuthProvider`.
 *
 * **Deprecated in 1.0 (MDK-DEP-0007): this targets the legacy mining Gateway, not an MDK one.**
 * For a redirect sign-in against an MDK stack use `passwordAuth()` and call its
 * `restore()` — see {@link gatewayRedirectAuth} for why, and what to change.
 *
 * Sign-in is a full-page redirect to `${oauthBaseUrl}/oauth/google`, the
 * identity app bounces back with `?authToken=`, the token is captured and
 * scrubbed from the address bar, then refreshed via `POST /auth/token` every
 * 250 s. A 401 or 500 on the refresh ends the session.
 *
 * The round trip is bound to a one-time `state` nonce — see
 * {@link beginGatewayRedirect}. A token that arrives without the nonce this tab
 * is waiting for is refused, because otherwise any link could hand an operator
 * a session of the sender's choosing. Your identity app must echo `state` back
 * unchanged; {@link GatewayRedirectAuthOptions.requireState} turns the check
 * off while you get there.
 *
 * Gathering it here is what makes it replaceable: an app on a different backend
 * passes a different provider and none of this runs.
 *
 * @category auth
 */

import type { QueryClient } from '@tanstack/query-core'

import { mdkFetch } from '../query/mdk-fetch.js'
import { buildUrl, type Fetcher, getApiBaseUrl, getFetcher } from '../query/runtime.js'
import { claimActiveAuthStore } from '../store/active-auth-store.js'
import { authStore } from '../store/auth-store.js'
import type { AuthTokenRequest, AuthTokenResponse } from '../types/api-mining.types.js'
import { MdkFetchError } from '../types/api-mining.types.js'
import { getRolesFromAuthToken } from '../utils/token-utils.js'
import {
  extractAuthTokenFromUrl,
  extractOauthStateFromUrl,
  hasAuthTokenInUrl,
  OAUTH_STATE_QUERY_PARAM,
  stripAuthTokenFromUrl,
} from '../utils/url-utils.js'
import {
  applySession,
  type AuthProvider,
  type AuthTokenStore,
  bearerTokenAuth,
} from './provider.js'
import { beginSessionEpoch } from './session-epoch.js'

/** The Gateway's token refresh route. */
const AUTH_TOKEN_PATH = '/auth/token'

/**
 * `POST /auth/token` — exchanges the current session for a fresh token. The
 * refresh call `gatewayRedirectAuth` makes on its cadence.
 *
 * @category auth
 */
export const authTokenMutation = (
  client: QueryClient,
  fetcher: Fetcher = getFetcher(client) ?? mdkFetch,
) => ({
  mutationKey: ['auth', 'token'] as const,
  mutationFn: (body: AuthTokenRequest = {}) =>
    fetcher<AuthTokenResponse>(buildUrl(getApiBaseUrl(client), AUTH_TOKEN_PATH), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
})

/**
 * Refresh cadence — 250 s. The Gateway's
 * token TTL defaults to 5 min, so this refreshes comfortably inside the window.
 */
export const GATEWAY_REFRESH_INTERVAL_MS = 250_000

/** Path appended to `oauthBaseUrl` to begin the Google sign-in redirect. */
const GOOGLE_OAUTH_PATH = '/oauth/google'

/* A 500 from the token endpoint is the Gateway's shape for "this token is no
 * longer valid", not a transient fault — retrying it never recovers, so it ends
 * the session the same way a 401 does. */
const GATEWAY_SESSION_ENDED_STATUSES = new Set([401, 500])

/* Warn at most once per process: the renewal runs on a timer, so an unguarded
 * message would repeat every `refreshIntervalMs` for as long as the tab is open. */
let routeMismatchWarned = false

/**
 * Say so when the renewal is failing because this provider is pointed at an
 * MDK Gateway rather than the legacy mining one.
 *
 * `POST /auth/token` means "renew this session" there and "sign a service
 * account in with a signed assertion" here, and the MDK route's schema requires
 * `assertion` — so the body this sends is rejected with 400 by schema
 * validation, before any handler runs.
 *
 * A 400 is deliberately *not* treated as the session ending: it says the
 * request was wrong, not that the operator's session is over, and signing them
 * out over a misconfiguration would be worse. But left silent it is a renewal
 * that fails on a timer until the access token's TTL lapses and the next
 * request 401s — a session that dies minutes after sign-in, for no visible
 * reason. The integrator is the only one who can fix it, so tell them.
 */
const warnIfNotALegacyGateway = (error: unknown): void => {
  if (routeMismatchWarned) return
  if (!(error instanceof MdkFetchError) || error.status !== 400) return
  routeMismatchWarned = true
  // oxlint-disable-next-line no-console -- a misconfiguration only the integrator can fix, once per process
  console.warn(
    'gatewayRedirectAuth: POST /auth/token was rejected with 400. On an MDK Gateway that '
    + 'route signs a service account in with an `assertion` and does not renew a session, so '
    + 'this session will stop being renewed and will lapse when its token expires. '
    + 'gatewayRedirectAuth targets the legacy mining Gateway; on an MDK stack use '
    + 'passwordAuth() and await its restore(), which presents the Gateway refresh cookie.',
  )
}

/* Trim trailing slashes without a regex: an unanchored `/\/+$/` backtracks
 * polynomially (ReDoS) on long slash-heavy input; this linear scan does not. */
const trimTrailingSlashes = (value: string): string => {
  let end = value.length
  while (end > 0 && value.charAt(end - 1) === '/') end -= 1
  return value.slice(0, end)
}

/**
 * Where the pending sign-in's `state` nonce is parked between leaving for the
 * identity app and coming back.
 *
 * `sessionStorage`, not `localStorage`: it is scoped to this tab, survives the
 * full-page redirect, and is gone when the tab closes — a nonce that outlived
 * its flow would be a nonce an attacker could wait for.
 */
const OAUTH_STATE_STORAGE_KEY = 'mdk:auth:oauth-state'

const readPendingState = (): string | null => {
  try {
    return globalThis.sessionStorage?.getItem(OAUTH_STATE_STORAGE_KEY) ?? null
  } catch {
    /* Storage blocked (Safari private mode, a sandboxed iframe). Treated as
     * "no flow pending", which fails closed. */
    return null
  }
}

const writePendingState = (nonce: string | null): void => {
  try {
    if (nonce === null) globalThis.sessionStorage?.removeItem(OAUTH_STATE_STORAGE_KEY)
    else globalThis.sessionStorage?.setItem(OAUTH_STATE_STORAGE_KEY, nonce)
  } catch {
    // Storage blocked: the redirect still happens, and `bootstrap` will reject
    // the token it returns with. Better than adopting an unverifiable session.
  }
}

/**
 * A fresh, unguessable `state` value.
 *
 * `crypto.randomUUID` exists only in a secure context, and a Gateway on a site
 * LAN is routinely reached over plain http — `http://10.0.0.4:3000` is an
 * ordinary deployment here, not an edge case (see `ui-agent`'s `uuid.ts`, which
 * hit this first). Calling it there throws, which would take sign-in down
 * entirely. `getRandomValues` is available in insecure contexts, so the bytes
 * come from it instead.
 *
 * There is deliberately no `Math.random` last resort: this value is the only
 * thing standing between the callback and login CSRF, and a predictable nonce
 * is worse than a loud failure. Every browser since IE11 has `getRandomValues`.
 */
const createStateNonce = (): string => {
  const source = globalThis.crypto as Crypto | undefined

  if (typeof source?.randomUUID === 'function') return source.randomUUID()
  if (typeof source?.getRandomValues === 'function') {
    return [...source.getRandomValues(new Uint8Array(16))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  }

  throw new Error(
    'gatewayRedirectAuth: no WebCrypto available to generate an OAuth `state` nonce, '
    + 'so sign-in cannot be started safely.',
  )
}

/**
 * Start the Gateway's sign-in redirect, binding the round trip to a one-time
 * nonce this tab remembers.
 *
 * The nonce goes out as the OAuth `state` parameter and must come back
 * unchanged next to `?authToken=`; `bootstrap` rejects a token that arrives
 * without it. That is what stops a link of the attacker's choosing —
 * `https://app/?authToken=<their token>` — from silently signing an operator
 * into the attacker's session (login CSRF / session fixation).
 *
 * Exported because the sign-in button must mint the nonce the same way this
 * provider does; a hand-rolled `window.location.href` skips it and the
 * resulting token is refused.
 *
 * `oauthBaseUrl` may be `''`, meaning "this origin". That is the ordinary
 * same-origin deployment — the Gateway behind the same host as the UI, which is
 * what `apiBaseUrl: ''` already describes and what the `SameSite=Strict`
 * refresh cookie requires — and the sign-in button has always spelled it that
 * way. It is resolved against the current document rather than demanded
 * absolute, so `''` navigates to `/oauth/google` here.
 *
 * Ends the current session before leaving. Signing in while a token is already
 * held is reachable — the sign-in route is not behind the auth guard — and the
 * callback would otherwise write the new identity's token straight over the
 * old one, which is indistinguishable from a refresh to anything watching the
 * store. Per-session state elsewhere (`@tetherto/mdk-ui-agent`'s transcripts)
 * keys off exactly that, so the previous operator's data would survive the
 * change of operator.
 *
 * @category auth
 */
export const beginGatewayRedirect = ({
  oauthBaseUrl,
  store = authStore,
}: {
  oauthBaseUrl: string
  /** The session to end. Defaults to the `authStore` singleton. */
  store?: AuthTokenStore
}): void => {
  if (typeof window === 'undefined') return

  store.getState().reset()
  /* Whoever comes back is a new login, even if it turns out to be the same
   * person: per-session state must not carry across the round trip. */
  beginSessionEpoch()

  const nonce = createStateNonce()
  writePendingState(nonce)

  /* Resolved against the current page: an absolute `oauthBaseUrl` wins and the
   * base is ignored, while `''` or a path becomes this origin. Without the base
   * the empty case throws, which took same-origin sign-in down entirely. */
  const url = new URL(
    `${trimTrailingSlashes(oauthBaseUrl)}${GOOGLE_OAUTH_PATH}`,
    /* `|| undefined` so an environment without a usable document URL falls back
     * to "no base" rather than passing `''`, which `URL` rejects outright. An
     * absolute `oauthBaseUrl` still resolves there; only the same-origin form
     * needs a document to be relative to. */
    window.location?.href || undefined,
  )
  url.searchParams.set(OAUTH_STATE_QUERY_PARAM, nonce)
  window.location.href = url.toString()
}

export type GatewayRedirectAuthOptions = {
  /**
   * Base URL of the OAuth backend, no trailing slash.
   *
   * Absolute for an identity app on another host. `''` for the same-origin
   * deployment, where the Gateway sits behind the UI's own host — it resolves
   * to `/oauth/google` here. Omitting it entirely is the error: `signIn()` then
   * has nowhere to go and says so.
   */
  oauthBaseUrl?: string
  /**
   * Token store. Defaults to the **persisted** `authStore` singleton, which
   * writes the access token to `localStorage['mdk:auth']`.
   *
   * That is a readable token on disk: it outlives the tab and any injected
   * script can read it. It is the default here because this flow has nothing
   * else to restore a session from — the token arrives on the address bar once
   * and is never reissuable without another full redirect.
   *
   * `passwordAuth()` does not have that problem and so does not make that
   * trade: it defaults to an in-memory store and rebuilds the session from the
   * refresh cookie. Pass your own `createAuthStore()` here if you would rather
   * lose the session on reload than keep the token on disk.
   */
  store?: AuthTokenStore
  /** Override the refresh cadence (ms). Pass `0` to disable polling. */
  refreshIntervalMs?: number
  /**
   * Derive `authStore.permissions` from a token. Unset by default: no Gateway
   * token or endpoint carries a permission document, so there is nothing to
   * derive one from, and inventing a mapping from the role list would widen what
   * the UI offers. See `AuthProvider.getPermissions`.
   */
  getPermissions?: (token: string) => unknown
  /**
   * Require the OAuth `state` nonce to come back with `?authToken=`. Defaults
   * to `true`, and should stay that way.
   *
   * **`false` reopens a login-CSRF hole.** Without the check, any link —
   * `https://your-app/?authToken=<attacker's token>` — silently adopts that
   * token as the session and persists it, so the operator reads and acts on
   * the attacker's data believing it is theirs.
   *
   * It exists only as a migration aid: the identity app that issues the
   * redirect is yours, not MDK's, and it has to be taught to echo `state` back
   * unchanged. Set this to `false` for as long as that takes, and no longer.
   */
  requireState?: boolean
}

/**
 * Build the legacy mining Gateway auth provider.
 *
 * ```tsx
 * <MdkProvider
 *   apiBaseUrl={API_BASE_URL}
 *   auth={gatewayRedirectAuth({ oauthBaseUrl: OAUTH_BASE_URL })}
 * >
 * ```
 *
 * ## Use `passwordAuth()` instead on an MDK stack
 *
 * This provider predates the Gateway's own session routes and is built for a
 * different backend. Two concrete consequences, neither of which is a bug in
 * the code below:
 *
 * 1. **`refresh()` cannot work against an MDK 1.0 Gateway.** It posts to
 *    `POST /auth/token`, which on the legacy mining Gateway renews a session.
 *    On an MDK Gateway that same path signs a *service account* in with a
 *    signed assertion, and its schema requires `assertion` — so the call is
 *    rejected with 400 before the handler runs. 400 is not one of the statuses
 *    that end a session here, so nothing signs the operator out: the renewal
 *    simply fails every `refreshIntervalMs` until the access token's own TTL
 *    lapses. See the warning `refresh()` now logs.
 * 2. **The session is weaker than `passwordAuth`'s by construction.** The token
 *    is persisted (see {@link GatewayRedirectAuthOptions.store}), `signOut()`
 *    is local only (see the `signOut` note below), and `refresh()` has to decode
 *    the token in the browser to echo its roles back — not an escalation path
 *    (the Gateway only lets that list narrow), but work `passwordAuth` does not
 *    do at all, on a token format only this backend writes.
 *
 * A redirect sign-in against an MDK stack does not need any of that.
 * `passwordAuth().restore()` presents the Gateway's httpOnly, rotating refresh
 * cookie, and works for a session the page never signed in for — which is
 * exactly what an OAuth callback is. The access token then lives in memory,
 * sign-out ends the session at the issuer, and no roles cross the wire:
 *
 * ```tsx
 * const session = passwordAuth({ baseUrl: API_BASE_URL })
 * await session.restore()            // presents the cookie the callback set
 * <MdkProvider apiBaseUrl={API_BASE_URL} auth={session} fetcher={session.fetcher}>
 * ```
 *
 * That puts one requirement on your identity app: on the way back it must set
 * the Gateway's refresh cookie, rather than appending `?authToken=` to the
 * redirect.
 *
 * @deprecated MDK-DEP-0007: use `passwordAuth()` with `restore()`. Removal: 2.0.0.
 * It targets the legacy mining Gateway.
 * @category auth
 */
export const gatewayRedirectAuth = (
  options: GatewayRedirectAuthOptions = {},
): AuthProvider => {
  const store = options.store ?? authStore
  claimActiveAuthStore(store)
  const requireState = options.requireState ?? true
  const base = bearerTokenAuth({ store, getPermissions: options.getPermissions })

  const provider: AuthProvider = {
    ...base,

    /**
     * Clears the token here and nowhere else.
     *
     * Inherited from `bearerTokenAuth`, and it is as much as this flow can do:
     * the legacy mining Gateway has no revoke route this provider can call, so
     * the bearer token stays valid there until its own TTL lapses. A copy taken
     * off `localStorage` before the operator signed out keeps working until
     * then.
     *
     * Spelled out rather than left implicit because the word "sign out" implies
     * otherwise, and because `passwordAuth().signOut()` does end the session at
     * the issuer — `POST /auth/logout` — which is the behavior to expect on an
     * MDK stack.
     */
    signOut: base.signOut,

    /**
     * Adopt `?authToken=` off the OAuth redirect — but only when it carries the
     * `state` nonce `signIn` left in this tab — and strip both from the URL, so
     * neither lingers in the address bar or in browser history.
     *
     * The nonce is consumed whatever the outcome: it authenticates exactly one
     * round trip. A token that fails the check is still scrubbed from the URL,
     * because leaving someone else's token on the address bar helps nobody.
     */
    bootstrap: () => {
      if (typeof window === 'undefined') return

      const search = window.location.search
      /* No callback on this URL at all — the ordinary case on every navigation
       * that is not a sign-in return. Leave the URL untouched. */
      if (!hasAuthTokenInUrl(search)) return

      /* `null` here means a callback *did* arrive and its token failed the
       * shape checks (whitespace, control characters, over the length cap). It
       * is not adoptable, but it still has to be cleaned up below. */
      const token = extractAuthTokenFromUrl(search)

      /* Already the live session, so there is nothing to adopt and no nonce to
       * spend. `MdkProvider` bootstraps during render and `useAuthToken`
       * bootstraps again in an effect — without this, the second call would
       * find the nonce spent and reject the session the first one just
       * accepted. Idempotence is part of this method's contract. */
      if (token !== null && token === store.getState().token) return

      const expected = readPendingState()
      writePendingState(null)

      const accepted
        = token !== null
        && (requireState === false
          || (expected !== null && extractOauthStateFromUrl(search) === expected))

      if (accepted) {
        applySession(provider, store, token)
      } else {
        // oxlint-disable-next-line no-console -- a refused session is silent otherwise, and the integrator needs to know why sign-in stopped working
        console.warn(
          token === null
            ? 'gatewayRedirectAuth: ignored a malformed `?authToken=` — it carried whitespace '
              + 'or control characters, or exceeded the length cap. Removed from the URL.'
            : 'gatewayRedirectAuth: ignored an `?authToken=` that this app did not ask for — '
              + 'no matching OAuth `state` nonce. If your identity app does not echo `state` '
              + 'back yet, teach it to; `requireState: false` disables the check and reopens '
              + 'the login-CSRF hole it closes.',
        )
      }

      const cleaned = stripAuthTokenFromUrl(search)
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${cleaned}${window.location.hash}`,
      )
    },

    signIn: () => {
      if (typeof window === 'undefined') return
      /* `undefined` means the provider was never told where to sign in, which
       * is a configuration mistake worth failing loudly on. `''` is not: it
       * says "this origin", the same-origin deployment, and is resolved by
       * `beginGatewayRedirect`. Conflating the two broke every same-origin
       * sign-in. */
      if (options.oauthBaseUrl === undefined) {
        throw new Error(
          'gatewayRedirectAuth: signIn needs an `oauthBaseUrl`. Pass it when building '
          + "the provider (typically from VITE_OAUTH_BASE_URL), or '' for this origin.",
        )
      }
      beginGatewayRedirect({ oauthBaseUrl: options.oauthBaseUrl, store })
    },

    refresh: async (client: QueryClient): Promise<string | null> => {
      const token = store.getState().token
      if (token === null || token.length === 0) return null

      /* Re-sends the current roles, and has to: the legacy mining Gateway's
       * `regenerateToken` defaults this list to empty and issues against what it
       * is given, so a refresh that sends nothing hands back a token carrying no
       * roles at all — a session that silently loses every grant on the next
       * tick rather than ending.
       *
       * It cannot widen anything. The Gateway verifies the presented token
       * first, then requires every role asked for to be one that token already
       * holds (`ERR_ROLES_INVALID` otherwise), and the roles are read off the
       * token string that is itself the lookup key — so a rewritten one is
       * `ERR_OLD_TOKEN_INVALID`. This list may only narrow.
       *
       * Still a reason the provider is deprecated, but a narrower one than it
       * looks: the browser has to parse the token to echo it, which
       * `passwordAuth` never does. */
      try {
        const response = await authTokenMutation(client).mutationFn({
          roles: getRolesFromAuthToken(token),
        })
        const next = response?.token ?? null
        if (next !== null) applySession(provider, store, next)
        return next
      } catch (error) {
        warnIfNotALegacyGateway(error)
        throw error
      }
    },

    refreshIntervalMs: options.refreshIntervalMs ?? GATEWAY_REFRESH_INTERVAL_MS,

    getRoles: getRolesFromAuthToken,

    isSessionEnded: (error: unknown): boolean =>
      error instanceof MdkFetchError && GATEWAY_SESSION_ENDED_STATUSES.has(error.status),
  }

  return provider
}
