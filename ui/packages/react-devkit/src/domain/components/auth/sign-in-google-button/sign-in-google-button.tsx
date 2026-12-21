import { Button, type ButtonProps } from '@primitives'
import { useMdkAuth } from '@tetherto/mdk-react-adapter'
import { beginGatewayRedirect } from '@tetherto/mdk-ui-foundation'
import { forwardRef, type JSX } from 'react'

const GoogleLogo = (): JSX.Element => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 18 18"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M17.64 9.205c0-.638-.057-1.252-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.616z"
      fill="#4285F4"
    />
    <path
      d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.258c-.806.54-1.837.86-3.048.86-2.345 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
      fill="#34A853"
    />
    <path
      d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.957H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.043l3.007-2.333z"
      fill="#FBBC05"
    />
    <path
      d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.957L3.964 7.29C4.672 5.163 6.655 3.58 9 3.58z"
      fill="#EA4335"
    />
  </svg>
)

export type SignInGoogleButtonProps = Omit<ButtonProps, 'onClick' | 'children' | 'asChild'> & {
  /**
   * Base URL of the OAuth backend (no trailing slash). Click navigates to
   * `${oauthBaseUrl}/oauth/google`.
   *
   * `''` means this origin — the same-origin deployment, where the Gateway is
   * behind the UI's own host — and navigates to `/oauth/google`.
   */
  oauthBaseUrl: string
  /**
   * Override the visible button label.
   * @default "Sign in with Google"
   */
  label?: string
  /**
   * Override the click behavior entirely. When set, `oauthBaseUrl` is ignored.
   *
   * Your handler is then responsible for starting the flow the way the
   * provider expects — call `beginGatewayRedirect` rather than assigning
   * `window.location.href`, or the `state` nonce is never minted and
   * `gatewayRedirectAuth` will refuse the token the redirect comes back with.
   *
   * @default redirect
   */
  onClick?: () => void
}

/**
 * One-click Google OAuth sign-in trigger. Starts the active `AuthProvider`'s
 * `signIn`, falling back to a full-page redirect to
 * `${oauthBaseUrl}/oauth/google` when the provider has none.
 *
 * Either route mints the one-time `state` nonce that `bootstrap` checks on the
 * way back, which is what makes the returned token trustworthy. Do not
 * hand-roll the navigation.
 *
 * @category auth
 * @kernelCapability authentication
 * @domain mining-operations
 *
 * @example
 * ```tsx
 * <SignInGoogleButton oauthBaseUrl={import.meta.env.VITE_OAUTH_BASE_URL} />
 * ```
 * @tier agent-ready
 */
const SignInGoogleButton = forwardRef<HTMLButtonElement, SignInGoogleButtonProps>(
  ({ oauthBaseUrl, label = 'Sign in with Google', onClick, ...buttonProps }, ref) => {
    const auth = useMdkAuth()

    const handleClick = (): void => {
      if (onClick) return onClick()
      if (typeof window === 'undefined') return
      /* The provider owns the flow when it has one: it knows its own
       * `oauthBaseUrl` and mints the `state` nonce its `bootstrap` will demand.
       * Reaching for `window.location` here instead — which this button used to
       * do — produced a redirect no provider was expecting. */
      if (auth.signIn) return void auth.signIn()
      beginGatewayRedirect({ oauthBaseUrl })
    }

    return (
      <Button
        ref={ref}
        type="button"
        variant="secondary"
        icon={<GoogleLogo />}
        iconPosition="left"
        onClick={handleClick}
        {...buttonProps}
      >
        {label}
      </Button>
    )
  },
)

SignInGoogleButton.displayName = 'SignInGoogleButton'

export { SignInGoogleButton }
