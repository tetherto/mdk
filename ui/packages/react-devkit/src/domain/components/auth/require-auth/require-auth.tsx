import { useAuth } from '@tetherto/mdk-react-adapter'
import { type JSX, type ReactNode, useEffect } from 'react'

const LAST_PATH_STORAGE_KEY = 'mdk:last-visited-path'

const browserPath = (): string =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`

/**
 * Does this value name somewhere on this origin?
 *
 * What is stored here is handed to a router after sign-in, and the value is
 * attacker-reachable without any help from the app: a browser normalizes
 * `https://your-app//evil.com/x` to a `pathname` of `//evil.com/x`, and a
 * shell that mounts this guard under `/` stores exactly that on its way to the
 * sign-in page.
 *
 * What an unchecked value costs depends on the consumer's router, which is
 * exactly why this component — router-agnostic by design, it reads no router —
 * must not leave the question to it. React Router v8 rejects an external
 * target in `useNavigate` (`validateNavigationTarget`, policy `reject`) and
 * throws `External navigation is not allowed` before `history.push` can reach
 * its `window.location.assign` fallback: the visitor signs in successfully and
 * is then stranded on a sign-in page that threw. A consumer that assigns
 * `window.location.href` itself, or one on a router without that check, is
 * carried off-site instead.
 *
 * One leading slash and no more. `//evil.com` and `/\evil.com` are both
 * protocol-relative and leave the origin; `https://evil.com` and
 * `javascript:...` do not start with one at all; and a bare `evil.com` resolves
 * against the current directory, which is not where the visitor was.
 *
 * Control characters are refused rather than stripped. Browsers drop tab,
 * newline and carriage return before resolving a URL, so `/<tab>/evil.com`
 * would become protocol-relative *after* this had approved it — and nothing
 * legitimate carries them.
 */
const isSameOriginPath = (value: string): boolean => {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return false
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code < 0x20 || code === 0x7F) return false
  }
  return true
}

const saveLastVisitedPath = (currentPath?: string): void => {
  if (typeof window === 'undefined') return
  try {
    const next = currentPath ?? browserPath()
    if (next && next !== '/signin' && isSameOriginPath(next)) {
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
 * Only ever returns a path on this origin — see {@link isSameOriginPath} for
 * what that excludes and why. Checked again on the way out, not only on the
 * way in: the entry outlives a release, so it can have been written by a
 * version of this package that did not check, and nothing stops other code on
 * the origin from writing the key itself. A refused entry is still removed,
 * because leaving it would hand it to the next attempt.
 *
 * @category auth
 */
export const consumeLastVisitedPath = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    const value = window.sessionStorage.getItem(LAST_PATH_STORAGE_KEY)
    if (value) window.sessionStorage.removeItem(LAST_PATH_STORAGE_KEY)
    if (value === null || !isSameOriginPath(value)) return null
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
