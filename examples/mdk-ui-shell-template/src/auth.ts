import type { AuthProvider, PasswordAuthProvider } from '@tetherto/mdk-ui-foundation';
import { passwordAuth } from '@tetherto/mdk-ui-foundation'

import { API_BASE_URL } from './constants/env'
import { permissionsFromToken } from './constants/permissions'

// --- Session ------------------------------------------------------------
// One object describes the whole auth flow. Both modes the shell ships run on
// the same provider — `passwordAuth()` — because both end in a session the
// Gateway owns. Only the way the user proves who they are differs:
//
//   password  A user name and password, posted to the Gateway's /auth/login
//             and checked by the Kernel's token issuer.
//   oauth     A full-page redirect to your identity app, which signs the user
//             in to the Kernel on the way back. Google only proves identity;
//             the session is the Gateway's either way.
//
// In both cases the access token stays in memory — never in localStorage — and
// the refresh token is an httpOnly cookie the page cannot read. The session is
// renewed silently, restored after a reload by the `restore()` call in
// main.tsx, and ended at the issuer by `signOut()` (POST /auth/logout).
//
// `restore()` is what makes the oauth mode work without any token on the
// address bar: it presents the refresh cookie, so it recovers a session this
// page never signed in for — which is exactly what an OAuth callback leaves
// behind. That puts one requirement on your identity app: on the way back it
// must sign the user in to the Gateway and let it set the refresh cookie,
// rather than appending `?authToken=` to the redirect.
//
// Swap this for `noAuth()` — or your own `AuthProvider` — to point the shell at
// a backend with a different session model. `gatewayRedirectAuth()` is still
// exported by mdk-ui-foundation for the legacy mining Gateway, but it is
// deprecated (MDK-DEP-0007): it keeps the token in localStorage, its sign-out is local only,
// and its renewal route does not exist on an MDK Gateway.
//
// `getPermissions` is where your permission policy plugs in. MDK ships none, so
// without it every write affordance (vote, submit, cancel, comment) stays
// disabled. See ./constants/permissions.ts — that mapping is an example to
// replace, not a recommendation.

/** The Gateway session. Present in both auth modes; only the sign-in differs. */
export const passwordSession: PasswordAuthProvider = passwordAuth({
  baseUrl: API_BASE_URL,
  getPermissions: permissionsFromToken,
})

export const auth: AuthProvider = passwordSession
