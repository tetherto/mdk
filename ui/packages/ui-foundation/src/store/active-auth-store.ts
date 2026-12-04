/**
 * Which store the module-level `mdkFetch` reads.
 *
 * Three of these are public, and that is a deliberate contract rather than an
 * accident: `ui-agent` has to read and follow the same session to know when
 * the operator changed, and `<MdkProvider>` — a different package — has to be
 * able to say which provider the app selected, since it is the only place that
 * sees the choice when the app supplies its own `queryClient`.
 *
 * The cost is that anything can redirect which token `mdkFetch` sends. That is
 * the same reach `authStore` already offered, and an app wanting isolation
 * per client should use `createMdkQueryClient({ auth })`, which never consults
 * this. `claimActiveAuthStore` stays internal: its "unless it is the default"
 * rule is about provider construction, and is not a decision a consumer makes.
 */

import { authStore } from './auth-store.js'

/** The least a store has to offer for `mdkFetch` to read a token out of it. */
type TokenReadable = {
  getState: () => { token: string | null }
  subscribe: (listener: () => void) => () => void
}

/*
 * `mdkFetch` is a singleton, built once at import, so it cannot be handed a
 * provider the way `createMdkQueryClient` is — it has always read `authStore`
 * directly. Once a provider could keep its session somewhere else, that became
 * a split brain: the hooks followed `AuthProvider.store` while `mdkFetch` went
 * on reading the singleton, so an app whose bundles import `mdkFetch` had to
 * pin its session to `authStore` or send unauthenticated requests.
 *
 * Each bundled provider registers the store it resolved, so `mdkFetch` follows
 * the app's actual session with nothing for the app to wire up.
 *
 * Last provider constructed wins — the same one-session-per-page assumption
 * the `authStore` singleton already encodes. An app needing two concurrent
 * sessions wants `createMdkQueryClient({ auth })`, which never consults this.
 */
let activeAuthStore: TokenReadable = authStore

const listeners = new Set<() => void>()

export const setActiveAuthStore = (store: TokenReadable): void => {
  if (store === activeAuthStore) return
  activeAuthStore = store
  for (const listener of [...listeners]) listener()
}

/**
 * Called when the active store is swapped for another.
 *
 * Anything that binds to the session at module scope needs this. A singleton
 * built at import — `mdkFetch`, `ui-agent`'s `conversationStore` — is created
 * before the app constructs its provider, so a binding made once is a binding
 * to whatever happened to be active first. `mdkFetch` sidesteps it by
 * resolving the store per request; a subscriber cannot, and has to re-attach.
 */
export const subscribeToActiveAuthStore = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Register a store a provider resolved at construction — unless that store is
 * the singleton, which is what "no opinion" looks like.
 *
 * Constructing a provider is not the same as choosing one. A fallback built
 * and never used, like the one `<MdkProvider>` keeps for an app that passes no
 * `auth`, resolves to the singleton; letting it register would mean that
 * merely importing the module holding it took the session away from whatever
 * the app actually signed in with. The hooks would still show a signed-in
 * user while every `mdkFetch` request went out unauthenticated, and which way
 * it fell would come down to import order.
 *
 * So construction claims only a store that is *not* the default, which is the
 * case where the provider is keeping a session somewhere `mdkFetch` could not
 * otherwise find. Choosing a provider — handing it to `createMdkQueryClient`
 * or `<MdkProvider>` — claims unconditionally, because that is an app stating
 * which session it means.
 */
export const claimActiveAuthStore = (store: TokenReadable): void => {
  /* Through `setActiveAuthStore`, not by assigning: a silent swap leaves every
   * subscriber attached to the store it bound to first. `conversationStore` is
   * built when `ui-agent` is imported, so if that happens before the app calls
   * `passwordAuth()` it is watching the singleton — and a quiet claim here,
   * followed by `<MdkProvider>` setting the store that is already active and
   * returning early, meant it never re-attached and never saw a sign-out. */
  if (store !== authStore) setActiveAuthStore(store)
}

export const getActiveAuthStore = (): TokenReadable => activeAuthStore
