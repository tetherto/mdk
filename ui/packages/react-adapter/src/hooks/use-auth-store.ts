import { authStore, type AuthStore } from '@tetherto/mdk-ui-foundation'
import { useCallback, useSyncExternalStore } from 'react'

import { useMdkAuth } from '../provider/mdk-provider'

/**
 * Subscribe to the session store the active `AuthProvider` actually writes to.
 *
 * Every auth-aware hook goes through here. The provider publishes its store as
 * `AuthProvider.store`; a provider that holds no store (`noAuth`, or a
 * hand-rolled one) falls back to the `authStore` singleton, which is what the
 * hooks read before the seam existed.
 *
 * Bound with `useSyncExternalStore` rather than zustand's `useStore` so the
 * seam stays the two methods a store genuinely needs — zustand's hook also
 * demands `getInitialState`, which would push an implementation detail into
 * `AuthTokenStore` and stop a plain object from satisfying it.
 *
 * `selector` must be defined at module scope and return a referentially stable
 * value (the state object itself, or a primitive off it) — `useSyncExternalStore`
 * re-renders in a loop on a snapshot that is a fresh object every call.
 *
 * @internal
 */
export const useAuthStoreValue = <T,>(selector: (state: AuthStore) => T): T => {
  const store = useMdkAuth().store ?? authStore

  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store])
  const snapshot = useCallback(() => selector(store.getState() as AuthStore), [store, selector])

  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
