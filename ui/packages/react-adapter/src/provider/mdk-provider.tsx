import type { AuthProvider, Fetcher } from '@tetherto/mdk-ui-foundation'
import { bearerTokenAuth, createMdkQueryClient, setActiveAuthStore } from '@tetherto/mdk-ui-foundation'
import type { QueryClient } from '@tanstack/react-query'
import { QueryClientProvider } from '@tanstack/react-query'
import { createContext, type FC, type ReactNode, useContext, useMemo, useRef } from 'react'

export type MdkContextValue = {
  apiBaseUrl: string
  /** How the session works. See {@link useMdkAuth}. */
  auth: AuthProvider
}

const MdkContext = createContext<MdkContextValue | null>(null)

/**
 * The session model an app gets when it names none: a bearer token in
 * `authStore`, cleared on a 401. Built once at module scope; construction has
 * no side effects.
 *
 * Deliberately *not* `gatewayRedirectAuth()`. That provider's `bootstrap`
 * adopts any `?authToken=` on the URL, so defaulting to it signed every app
 * rendering a bare `<MdkProvider>` — including apps on a backend that has no
 * Gateway — into whatever session a link handed it, and persisted it to
 * `localStorage`. An app that wants the OAuth-redirect flow now asks for it:
 * `auth={gatewayRedirectAuth({ oauthBaseUrl })}`.
 *
 * It has no `signIn`, because a redirect target cannot be guessed.
 */
/*
 * Built on first use, not at import. Constructing a provider registers the
 * store `mdkFetch` reads, so building this one eagerly meant that merely
 * importing this module re-pointed a live session at the `authStore`
 * singleton — an app whose own `passwordAuth()` ran first would keep working
 * in its hooks while every `mdkFetch` request went out unauthenticated. A
 * fallback nobody asked for must not have side effects.
 */
let defaultAuth: AuthProvider | null = null
const getDefaultAuth = (): AuthProvider => (defaultAuth ??= bearerTokenAuth())

export type MdkProviderProps = {
  /**
   * Gateway base URL. Defaults to `MDK_API_URL` on `process.env`, then
   * `http://localhost:3000`; pass `''` for relative URLs behind a proxy.
   *
   * A browser bundle has no `process`, so that fallback is a Node one (tests,
   * SSR) and an app in the browser passes the value here. To drive it from the
   * environment, read it in your own source and forward it:
   *
   * ```tsx
   * <MdkProvider apiBaseUrl={import.meta.env.VITE_MDK_API_URL}>…</MdkProvider>
   * ```
   *
   * MDK reads `process.env` rather than `import.meta.env` because the same
   * `dist/` is loaded outside a bundler too, where `import.meta.env` is
   * `undefined` and a bare read throws.
   */
  apiBaseUrl?: string
  /**
   * How the session works: token source, sign-in, refresh, sign-out. Defaults
   * to `bearerTokenAuth()` — a token in `authStore`, no sign-in, no capture
   * from the URL. Pass `passwordAuth({ baseUrl })` for a dashboard on an MDK
   * stack, `gatewayRedirectAuth({ oauthBaseUrl })` for the OAuth-redirect flow
   * (opt in: it is the only provider that adopts a token off the address bar),
   * or `noAuth()` for a fixture-backed demo: every app route on a real stack
   * answers 401.
   */
  auth?: AuthProvider
  /** Transport override, such as `passwordAuth().fetcher`. Defaults to a bearer fetcher reading from `auth`. */
  fetcher?: Fetcher
  /**
   * Fired after the session is cleared because the backend reported it ended.
   * Typically navigates to the host app's sign-in route. Forwarded to
   * `createMdkQueryClient`, which is what actually fires it.
   */
  onSessionExpired?: () => void
  /**
   * Pre-built TanStack QueryClient. Defaults to one produced by
   * `createMdkQueryClient` from `apiBaseUrl` / `auth` / `fetcher`. When supplied, those are
   * ignored for client construction — it already carries its own runtime — but
   * `auth` is still published on the context for the hooks that read it.
   */
  queryClient?: QueryClient
  children: ReactNode
}

/**
 * Top-level provider for the MDK React adapter. Wraps `QueryClientProvider` and
 * publishes the resolved API base URL and the auth provider to descendants.
 *
 * @example
 * ```tsx
 * <MdkProvider
 *   apiBaseUrl={API_BASE_URL}
 *   auth={gatewayRedirectAuth({ oauthBaseUrl: OAUTH_BASE_URL })}
 *   onSessionExpired={() => navigate('/signin')}
 * >
 *   <App />
 * </MdkProvider>
 * ```
 */
export const MdkProvider: FC<MdkProviderProps> = ({
  apiBaseUrl,
  auth,
  fetcher,
  onSessionExpired,
  queryClient,
  children,
}) => {
  const resolvedAuth = auth ?? getDefaultAuth()

  /* Choosing a provider is what settles which session the module-level
   * `mdkFetch` belongs to — and this is the only place that sees the choice
   * when the app supplies its own `queryClient`, which skips the registration
   * `createMdkQueryClient` does. During render, not in an effect: children
   * can fetch on their first render, before effects run.
   *
   * `setActiveAuthStore` ignores a repeat of the same store, so re-rendering
   * costs nothing and notifies nobody. */
  if (resolvedAuth.store) setActiveAuthStore(resolvedAuth.store)

  const client = useMemo(
    () =>
      queryClient
      ?? createMdkQueryClient({
        apiBaseUrl,
        auth: resolvedAuth,
        fetcher,
        onSessionExpired,
      }),
    // `onSessionExpired` is deliberately not a dependency: a host passing an
    // inline arrow would otherwise rebuild the QueryClient every render and drop
    // the whole cache. The client reads it through the closure it was built
    // with, so a new identity is picked up the next time the client rebuilds.
    [queryClient, apiBaseUrl, resolvedAuth, fetcher],
  )

  /* Adopt a session the environment is offering — an OAuth redirect token —
   * before anything renders against it. Idempotent and a no-op when there is
   * nothing to capture, which is why it can run unconditionally here instead of
   * being hand-rolled in every host app's entry file.
   *
   * Deliberately during render, not in an effect. An effect runs *after* the
   * children's first render, so on the OAuth return a route guard would see no
   * token, render its sign-in fallback, and — because `RequireAuth` remembers
   * where it bounced you from — persist the still-token-bearing URL to
   * sessionStorage. Capturing first avoids both the flash and writing the token
   * somewhere it was never meant to go. */
  const bootstrapped = useRef(false)
  if (!bootstrapped.current) {
    bootstrapped.current = true
    resolvedAuth.bootstrap?.()
  }

  const value = useMemo<MdkContextValue>(
    () => ({ apiBaseUrl: apiBaseUrl ?? '', auth: resolvedAuth }),
    [apiBaseUrl, resolvedAuth],
  )

  return (
    <QueryClientProvider client={client}>
      <MdkContext.Provider value={value}>{children}</MdkContext.Provider>
    </QueryClientProvider>
  )
}

/**
 * Read the `MdkContext` value. Throws when used outside an `MdkProvider`.
 * @category utility
 */
export const useMdkContext = (): MdkContextValue => {
  const ctx = useContext(MdkContext)
  if (!ctx) {
    throw new Error(
      'useMdkContext must be used inside <MdkProvider>. Wrap your app root with MdkProvider.',
    )
  }
  return ctx
}

/**
 * The active `AuthProvider`.
 *
 * Unlike `useMdkContext` this does not throw outside an `MdkProvider` — it
 * falls back to `bearerTokenAuth()` on the `authStore` singleton, so auth-aware
 * hooks keep working in isolation (and in existing specs).
 *
 * @category auth
 */
export const useMdkAuth = (): AuthProvider => useContext(MdkContext)?.auth ?? getDefaultAuth()
