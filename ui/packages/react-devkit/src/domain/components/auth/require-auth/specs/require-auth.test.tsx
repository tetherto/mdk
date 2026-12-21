import { authStore } from '@tetherto/mdk-ui-foundation'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { consumeLastVisitedPath, RequireAuth } from '../require-auth'

const STORAGE_KEY = 'mdk:last-visited-path'

const setLocation = (pathname: string, search = '', hash = ''): void => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, pathname, search, hash },
  })
}

describe('RequireAuth', () => {
  beforeEach(() => {
    authStore.getState().reset()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    authStore.getState().reset()
    window.sessionStorage.clear()
  })

  describe('rendering', () => {
    it('renders children when a token is present', () => {
      authStore.getState().setToken('tok-abc')

      render(
        <RequireAuth fallback={<span data-testid="fallback">go away</span>}>
          <span data-testid="content">welcome</span>
        </RequireAuth>,
      )

      expect(screen.getByTestId('content')).toBeInTheDocument()
      expect(screen.queryByTestId('fallback')).not.toBeInTheDocument()
    })

    it('renders fallback when no token is present', () => {
      render(
        <RequireAuth fallback={<span data-testid="fallback">go away</span>}>
          <span data-testid="content">welcome</span>
        </RequireAuth>,
      )

      expect(screen.getByTestId('fallback')).toBeInTheDocument()
      expect(screen.queryByTestId('content')).not.toBeInTheDocument()
    })
  })

  describe('rememberPath effect', () => {
    it('persists the current path when no token and rememberPath defaults true', () => {
      setLocation('/dashboard', '?tab=overview', '#frag')

      render(
        <RequireAuth fallback={<span>fb</span>}>
          <span>c</span>
        </RequireAuth>,
      )

      expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe('/dashboard?tab=overview#frag')
    })

    it('does not persist the path when rememberPath=false', () => {
      setLocation('/dashboard')

      render(
        <RequireAuth fallback={<span>fb</span>} rememberPath={false}>
          <span>c</span>
        </RequireAuth>,
      )

      expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('does not persist the path when a token is present', () => {
      authStore.getState().setToken('tok-1')
      setLocation('/dashboard')

      render(
        <RequireAuth fallback={<span>fb</span>}>
          <span>c</span>
        </RequireAuth>,
      )

      expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it("does not persist when current path equals '/signin'", () => {
      setLocation('/signin')

      render(
        <RequireAuth fallback={<span>fb</span>}>
          <span>c</span>
        </RequireAuth>,
      )

      expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
    })
  })

  describe('a shell whose routes are not in the pathname', () => {
    it('remembers the path it is given, not the browser\u2019s', () => {
      // A hash router: the browser's pathname is always `/` and the route is
      // in the hash, so the default would store `/#/site` where the router
      // expects `/site`.
      setLocation('/', '', '#/site/miners')

      render(
        <RequireAuth fallback={<p>out</p>} currentPath="/site/miners">
          <p>in</p>
        </RequireAuth>,
      )

      expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe('/site/miners')
    })

    it('still falls back to the browser for a path router', () => {
      setLocation('/dashboard', '?tab=power')

      render(
        <RequireAuth fallback={<p>out</p>}>
          <p>in</p>
        </RequireAuth>,
      )

      expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe('/dashboard?tab=power')
    })
  })
})

describe('consumeLastVisitedPath', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
  })

  afterEach(() => {
    window.sessionStorage.clear()
  })

  it('returns the stored value and removes it', () => {
    window.sessionStorage.setItem(STORAGE_KEY, '/somewhere')

    expect(consumeLastVisitedPath()).toBe('/somewhere')
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('returns null when nothing is stored', () => {
    expect(consumeLastVisitedPath()).toBeNull()
  })

  it('keeps a legitimate path with a query and a fragment', () => {
    window.sessionStorage.setItem(STORAGE_KEY, '/site/miners?tab=1#row-3')
    expect(consumeLastVisitedPath()).toBe('/site/miners?tab=1#row-3')
  })

  // The caller feeds this straight to a router, and the value is reachable: a
  // browser normalises `https://app//evil.com/x` to a `pathname` of
  // `//evil.com/x`, which `RequireAuth` stores on its way to /signin.
  //
  // What that costs depends on the router, which is why this component — which
  // reads no router at all — checks rather than delegating. React Router v8
  // rejects an external target itself and throws `External navigation is not
  // allowed`, stranding the visitor on a sign-in page that threw after they
  // signed in successfully. A consumer assigning `window.location.href`, or on
  // a router without that check, is carried off-site instead.
  it.each([
    ['//evil.com/x', 'protocol-relative'],
    ['/\\evil.com/x', 'backslash form of the same'],
    ['https://evil.com', 'absolute'],
    ['javascript:alert(1)', 'a scheme that is not a location at all'],
    ['evil.com', 'relative to the current directory, not where the visitor was'],
    ['/\tevil.com', 'a tab the browser strips before resolving'],
    ['/\n/evil.com', 'a newline the browser strips before resolving'],
  ])('refuses %s (%s)', (stored) => {
    window.sessionStorage.setItem(STORAGE_KEY, stored)
    expect(consumeLastVisitedPath()).toBeNull()
  })

  it('still clears a refused entry, so it cannot be read on the next attempt', () => {
    window.sessionStorage.setItem(STORAGE_KEY, '//evil.com/x')

    expect(consumeLastVisitedPath()).toBeNull()
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
  })
})

describe('RequireAuth does not store an off-site path to begin with', () => {
  beforeEach(() => {
    authStore.getState().reset()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    authStore.getState().reset()
    window.sessionStorage.clear()
  })

  it('refuses a protocol-relative pathname the browser handed it', () => {
    setLocation('//evil.com/x')

    render(
      <RequireAuth fallback={<span>fb</span>}>
        <span>c</span>
      </RequireAuth>,
    )

    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('refuses an off-site currentPath from a hash-routed shell', () => {
    setLocation('/')

    render(
      <RequireAuth fallback={<span>fb</span>} currentPath="//evil.com/x">
        <span>c</span>
      </RequireAuth>,
    )

    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
  })
})
