import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMdkAuth } from '@tetherto/mdk-react-adapter'
import type { AuthProvider } from '@tetherto/mdk-ui-foundation'

import { SignInGoogleButton } from '../sign-in-google-button'

/* `createContext` is mocked for the whole `domain-dom` project (see
 * src/test-utils/mocks/react.ts), so a real `<MdkProvider>` cannot publish a
 * value here. Stubbing the hook tests the same branch without fighting that. */
vi.mock('@tetherto/mdk-react-adapter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tetherto/mdk-react-adapter')>()),
  useMdkAuth: vi.fn(() => ({ getToken: () => null, signOut: vi.fn() }) as AuthProvider),
}))

const installLocationMock = (): { getHref: () => string } => {
  let hrefValue = 'http://localhost/'
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      get href() {
        return hrefValue
      },
      set href(next: string) {
        hrefValue = next
      },
    },
  })
  return { getHref: () => hrefValue }
}

describe('SignInGoogleButton', () => {
  let originalLocation: Location

  beforeEach(() => {
    originalLocation = window.location
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    })
  })

  describe('rendering', () => {
    it('renders the default label when no override is provided', () => {
      render(<SignInGoogleButton oauthBaseUrl="http://api.test" />)

      expect(screen.getByRole('button', { name: /Sign in with Google/i })).toBeInTheDocument()
    })

    it('renders a custom label when provided', () => {
      render(<SignInGoogleButton oauthBaseUrl="http://api.test" label="Continue with Google" />)

      expect(screen.getByRole('button', { name: /Continue with Google/i })).toBeInTheDocument()
    })

    it('renders the Google logo svg', () => {
      const { container } = render(<SignInGoogleButton oauthBaseUrl="http://api.test" />)

      expect(container.querySelector('svg')).toBeInTheDocument()
    })
  })

  describe('click behaviour', () => {
    it('redirects to <oauthBaseUrl>/oauth/google carrying a state nonce', () => {
      const location = installLocationMock()
      render(<SignInGoogleButton oauthBaseUrl="http://api.test" />)

      fireEvent.click(screen.getByRole('button'))

      const url = new URL(location.getHref())
      expect(`${url.origin}${url.pathname}`).toBe('http://api.test/oauth/google')
      /* The nonce `gatewayRedirectAuth.bootstrap` demands on the way back.
       * Without it the returned token is refused, so a button that navigated
       * on its own would break sign-in rather than merely skip a check. */
      expect(url.searchParams.get('state')).toBe(
        window.sessionStorage.getItem('mdk:auth:oauth-state'),
      )
      expect(url.searchParams.get('state')).toBeTruthy()
    })

    it('trims trailing slashes from oauthBaseUrl before redirecting', () => {
      const location = installLocationMock()
      render(<SignInGoogleButton oauthBaseUrl="http://api.test///" />)

      fireEvent.click(screen.getByRole('button'))

      const url = new URL(location.getHref())
      expect(`${url.origin}${url.pathname}`).toBe('http://api.test/oauth/google')
    })

    it('starts the provider’s own signIn when there is one', () => {
      const location = installLocationMock()
      const signIn = vi.fn()
      vi.mocked(useMdkAuth).mockReturnValue({
        getToken: () => null,
        signOut: vi.fn(),
        signIn,
      } as AuthProvider)

      render(<SignInGoogleButton oauthBaseUrl="http://api.test" />)
      fireEvent.click(screen.getByRole('button'))

      expect(signIn).toHaveBeenCalledTimes(1)
      expect(location.getHref(), 'the provider owns the navigation').toBe('http://localhost/')
    })

    it('invokes onClick override instead of redirecting when provided', () => {
      const location = installLocationMock()
      const handler = vi.fn()
      render(<SignInGoogleButton oauthBaseUrl="http://api.test" onClick={handler} />)

      fireEvent.click(screen.getByRole('button'))

      expect(handler).toHaveBeenCalledTimes(1)
      expect(location.getHref()).toBe('http://localhost/')
    })
  })

  describe('ref forwarding', () => {
    it('forwards a ref to the underlying button', () => {
      const ref = { current: null as HTMLButtonElement | null }
      render(<SignInGoogleButton oauthBaseUrl="http://api.test" ref={ref} />)

      expect(ref.current).toBeInstanceOf(HTMLButtonElement)
    })
  })
})
