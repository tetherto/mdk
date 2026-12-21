import { MutationCache, QueryCache, QueryClient } from '@tanstack/query-core'

import { type AuthProvider, bearerTokenAuth, isSessionExpiredError } from '../auth/provider.js'
import { setActiveAuthStore } from '../store/active-auth-store.js'
import { createBearerFetcher } from './mdk-fetch.js'
import { DEFAULT_API_BASE_URL, type Fetcher } from './runtime.js'

const readNodeEnv = (key: string): string | undefined => {
  try {
    // Read off `globalThis` rather than the `process` global: this is browser
    // code, so it does not pull in `@types/node` just for this one lookup.
    const { process } = globalThis as { process?: { env?: Record<string, string | undefined> } }
    return process?.env?.[key]
  } catch {
    return undefined
  }
}

/**
 * The env var naming the API base URL — one name per place it can come from.
 *
 * Only `node` is read here: {@link resolveApiBaseUrl} looks it up on
 * `process.env`. `vite` is a name for **your app** to read and forward:
 *
 * ```tsx
 * <MdkProvider apiBaseUrl={import.meta.env.VITE_MDK_API_URL} />
 * ```
 *
 * Not because a bundler couldn't reach into this package — Vite does
 * substitute `import.meta.env.VITE_*` inside dependency code, in dev and in a
 * build. It's that this package ships one `dist/` for every consumer, and
 * outside a bundler `import.meta.env` is `undefined`: a bare read is a
 * `TypeError` that takes the module down with it. Plain Node is a supported
 * consumer here — `check:node-esm` loads every export that way on each build,
 * and the headless guide is built on it — and nothing says the bundler is
 * Vite. So the package reads `process.env`, which exists or doesn't without
 * throwing, and the app forwards whatever its own build gave it.
 *
 * Namespaced on purpose: a host app very often has its own `API_BASE_URL` for
 * its own backend, and MDK reading that by accident is a hard bug to see.
 *
 * @category query
 */
export const API_BASE_URL_ENV = {
  vite: 'VITE_MDK_API_URL',
  node: 'MDK_API_URL',
} as const

/**
 * The former names, accepted for one major with a warning. Same split as
 * {@link API_BASE_URL_ENV}: `node` is read here, `vite` is your app's to read.
 *
 * @deprecated MDK-DEP-0002: use {@link API_BASE_URL_ENV}. Removal: 2.0.0.
 * @category query
 */
export const DEPRECATED_API_BASE_URL_ENV = {
  vite: 'VITE_API_BASE_URL',
  node: 'API_BASE_URL',
} as const

/* Warn at most once per process, not once per client — a host building several
 * clients would otherwise repeat it on every construction. */
let deprecationWarned = false

/* Only ever called with the `process.env` name — the bundler names are read by
 * the app, not here, so there is no second case to branch on. */
const warnDeprecatedEnv = (name: string): void => {
  if (deprecationWarned) return
  deprecationWarned = true
  // oxlint-disable-next-line no-console -- deprecation notice for the host developer, once per process
  console.warn(
    `[mdk] MDK-DEP-0002: ${name} is deprecated. `
    + `Use ${API_BASE_URL_ENV.node}.`,
  )
}

/** First non-blank value among the given readers, trimmed. */
const firstConfigured = (
  candidates: Array<{ value: string | undefined, name?: string }>,
): string | undefined => {
  for (const { value, name } of candidates) {
    if (value === undefined) continue
    const trimmed = value.trim()
    if (trimmed.length === 0) continue
    if (name !== undefined) warnDeprecatedEnv(name)
    return trimmed
  }
  return undefined
}

/**
 * Resolves the API base URL:
 *
 *   1. Explicit override (caller-supplied, typically from `MdkProvider`).
 *      An explicit empty string (`''`) is honored as "use relative URLs" — the
 *      canonical signal that requests should go through a reverse proxy (the
 *      Vite dev-server proxy in development, an ingress in production).
 *   2. `MDK_API_URL` on `process.env`.
 *   3. The deprecated `API_BASE_URL`, which warns once.
 *   4. Hardcoded default (`http://localhost:3000`).
 *
 * `process.env` is the only environment consulted, which in practice means
 * steps 2 and 3 are for Node — a script, a test, an SSR render. A browser
 * bundle has no `process`, so they find nothing there and the app has to pass
 * the override; see {@link API_BASE_URL_ENV} for reading `VITE_MDK_API_URL`
 * and forwarding it.
 *
 * @category query
 */
export const resolveApiBaseUrl = (override?: string): string => {
  if (override === '') return ''
  if (override && override.trim().length > 0) return override.trim()

  return (
    firstConfigured([
      { value: readNodeEnv(API_BASE_URL_ENV.node) },
      {
        value: readNodeEnv(DEPRECATED_API_BASE_URL_ENV.node),
        name: DEPRECATED_API_BASE_URL_ENV.node,
      },
    ]) ?? DEFAULT_API_BASE_URL
  )
}

export type CreateMdkQueryClientOptions = {
  apiBaseUrl?: string
  /**
   * How the session works: token source, sign-out, and what counts as the
   * backend ending it. Defaults to `bearerTokenAuth()` — a token read from
   * `authStore`, cleared on a 401 — which is what this function did inline
   * before the seam existed.
   *
   * The provider also supplies the transport's credentials: the client's
   * fetcher sends its token as a bearer header.
   */
  auth?: AuthProvider
  /**
   * Transport override. Defaults to a bearer fetcher reading `auth.getToken`.
   * `passwordAuth()` supplies one that renews the token once on a 401.
   */
  fetcher?: Fetcher
  /**
   * Fired after the session is cleared because the backend reported it ended
   * (by default, HTTP 401 on any query or mutation; `auth.isSessionEnded`
   * decides). The host app can use this to navigate to its sign-in page.
   * Redirecting is optional — clearing the token already drops any
   * `RequireAuth`-guarded UI to its sign-in fallback.
   */
  onSessionExpired?: () => void
  /** Optional QueryClient default options pass-through. */
  defaultOptions?: ConstructorParameters<typeof QueryClient>[0] extends infer P
    ? P extends { defaultOptions?: infer D }
      ? D
      : never
    : never
}

/**
 * Build the TanStack `QueryClient` an MDK app talks to its Gateway with.
 *
 * The Gateway base URL and an auth-aware fetcher are stashed on
 * `defaultOptions.{queries,mutations}.meta`, readable via `getApiBaseUrl` /
 * `getFetcher`. A session the Gateway ends (401) is cleared on the spot.
 *
 * ```ts
 * // Resolve once and hand the result to both. Their defaults are not the
 * // same one — this function falls back to the environment and then to
 * // http://localhost:3000, the provider to '', the page's own origin — so an
 * // undefined apiBaseUrl would leave the app reading data from the Gateway
 * // and signing in against itself.
 * const baseUrl = resolveApiBaseUrl(apiBaseUrl)
 * const auth = passwordAuth({ baseUrl })
 * createMdkQueryClient({ apiBaseUrl: baseUrl, auth, fetcher: auth.fetcher })
 * ```
 *
 * @category query
 */
export const createMdkQueryClient = (options: CreateMdkQueryClientOptions = {}): QueryClient => {
  const baseUrl = resolveApiBaseUrl(options.apiBaseUrl)
  const auth = options.auth ?? bearerTokenAuth()

  /* Choosing a provider is what settles which session `mdkFetch` belongs to.
   * Construction alone cannot: a provider built and never used — this
   * function's own fallback, or a module-scope default somewhere else — would
   * otherwise be the last to register and quietly take the session from the
   * one the app is actually running on. Registering here means the app's
   * choice wins however the imports happened to order themselves. */
  if (auth.store) setActiveAuthStore(auth.store)

  /* Built per client rather than reusing the `mdkFetch` singleton, whose token
   * source is a module-level default — two clients with different providers
   * would otherwise send the same token. */
  const fetcher = options.fetcher ?? createBearerFetcher({ getToken: auth.getToken })

  const runtimeMeta = { apiBaseUrl: baseUrl, fetcher }

  const isSessionEnded = auth.isSessionEnded ?? isSessionExpiredError

  // Global session-ended guard: any query/mutation that fails the provider's
  // test means the backend has ended the session, so clear it immediately.
  // `RequireAuth` reads the token reactively, so this alone bounces the user
  // to the sign-in fallback — without waiting for the next token-refresh poll.
  // The token check keeps it idempotent when several requests fail together, so
  // `onSessionExpired` fires once rather than once per failed request.
  const handleSessionExpiry = (error: unknown): void => {
    if (!isSessionEnded(error)) return
    if (auth.getToken() === null) return
    auth.signOut()
    options.onSessionExpired?.()
  }

  return new QueryClient({
    queryCache: new QueryCache({ onError: handleSessionExpiry }),
    mutationCache: new MutationCache({ onError: handleSessionExpiry }),
    defaultOptions: {
      ...options.defaultOptions,
      queries: {
        staleTime: 30_000,
        // Don't burn a retry on an ended session — it won't recover, so surface
        // it (and trigger the guard above) on the first response.
        retry: (failureCount, error) => !isSessionEnded(error) && failureCount < 1,
        ...options.defaultOptions?.queries,
        meta: { ...runtimeMeta, ...options.defaultOptions?.queries?.meta },
      },
      mutations: {
        retry: 0,
        ...options.defaultOptions?.mutations,
        meta: { ...runtimeMeta, ...options.defaultOptions?.mutations?.meta },
      },
    },
  })
}

/**
 * Re-exported for backwards compatibility — the implementation moved to
 * `./runtime` alongside the rest of the runtime readers.
 */
export { getApiBaseUrl } from './runtime.js'
