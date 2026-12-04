import {
  type AuthStore,
  devicesStore,
  type DevicesStore,
  notificationStore,
  type NotificationStore,
  timezoneStore,
  type TimezoneStore,
} from '@tetherto/mdk-ui-foundation'
import { useStore } from 'zustand'

import { useAuthStoreValue } from './use-auth-store'

const selectAuthState = (state: AuthStore): AuthStore => state

/**
 * React-bound view of the session store — token, permissions and their actions.
 *
 * Reads the store the active `AuthProvider` publishes, so
 * `auth={bearerTokenAuth({ store: createAuthStore() })}` is honoured here and
 * in everything built on this hook (`useCheckPerm`, `useHasPerms`,
 * `RequireAuth`). Outside an `MdkProvider`, or under a provider that holds no
 * store, it reads the `authStore` singleton as before.
 *
 * @category store
 */
export const useAuth = (): AuthStore => useAuthStoreValue(selectAuthState)

/**
 * React-bound view of the headless `devicesStore` (miners, containers, PDUs).
 * @category store
 */
export const useDevices = (): DevicesStore => useStore(devicesStore)

/**
 * React-bound view of the headless `notificationStore` (toast queue + history).
 * @category store
 */
export const useNotifications = (): NotificationStore => useStore(notificationStore)

/**
 * React-bound view of the headless `timezoneStore` (selected IANA zone).
 * @category store
 */
export const useTimezone = (): TimezoneStore => useStore(timezoneStore)
