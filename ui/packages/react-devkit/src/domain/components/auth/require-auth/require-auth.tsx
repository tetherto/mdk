import { useAuth } from '@tetherto/mdk-react-adapter'
import { type JSX, type ReactNode, useEffect } from 'react'

const LAST_PATH_STORAGE_KEY = 'mdk:last-visited-path'

const browserPath = (): string =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`

const saveLastVisitedPath = (currentPath?: string): void => {
  if (typeof window === 'undefined') return
  try {
    const next = currentPath ?? browserPath()
    if (next && next !== '/signin') {
      window.sessionStorage.setItem(LAST_PATH_STORAGE_KEY, next)
    }
  } catch {
    /* sessionStorage disabled — ignore */
  }
}

/**
 * Read the last-visited path stored by {@link RequireAuth}. Sign-in pages can
 * call this after a successful auth to send the user back to where they were
 * redirected from.
 *
 * @category auth
 */
export const consumeLastVisitedPath = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    const value = window.sessionStorage.getItem(LAST_PATH_STORAGE_KEY)
    if (value) window.sessionStorage.removeItem(LAST_PATH_STORAGE_KEY)
    return value
  } catch {
    return null
  }
}

export type RequireAuthProps = {
  /** Rendered when a token is present. */
  children: ReactNode
  /** Rendered when no token is present — typically `<Navigate to="/signin" />`. */
  fallback: ReactNode
  /**
   * When true (default), the current location is persisted to sessionStorage
   * before rendering the fallback so the sign-in flow can return there.
   * @default true
   */
  rememberPath?: boolean
  /**
   * What to remember as "where the visitor was".
   *
   * Defaults to the browser's own location, which is what a path router shows.
   * A hash-routed shell has to pass its router's location instead: there the
   * browser's pathname is always `/` and the route lives in the hash, so the
   * default would store `/#/site` where the router expects `/site`.
   * @default the browser's pathname + search + hash
   */
  currentPath?: string
}

/**
 * Route guard that reads the session token from the store the active
 * `AuthProvider` publishes (via `useAuth`, which falls back to the `authStore`
 * singleton) and renders the children only when a token is present. Otherwise
 * it renders `fallback` — typically `<Navigate to="/signin" replace />` from
 * `react-router`.
 *
 * Router-agnostic: it reads no router, and `currentPath` lets a shell whose
 * routes do not live in the browser's pathname — a hash router — say where the
 * visitor actually was.
 *
 * @category auth
 * @kernelCapability authentication
 * @domain mining-operations
 *
 * @example
 * ```tsx
 * <RequireAuth fallback={<Navigate to="/signin" replace />}>
 *   <Dashboard />
 * </RequireAuth>
 * ```
 * @tier agent-ready
 */
export const RequireAuth = ({
  children,
  fallback,
  rememberPath = true,
  currentPath,
}: RequireAuthProps): JSX.Element => {
  const { token } = useAuth()

  useEffect(() => {
    if (!token && rememberPath) saveLastVisitedPath(currentPath)
  }, [token, rememberPath, currentPath])

  return token ? <>{children}</> : <>{fallback}</>
}

RequireAuth.displayName = 'RequireAuth'
