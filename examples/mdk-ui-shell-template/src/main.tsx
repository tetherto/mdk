// First: fixes the cascade layer order before any stylesheet mentions a layer.
import './layers.css'
import { MdkProvider } from '@tetherto/mdk-react-adapter'
import { authStore } from '@tetherto/mdk-ui-foundation'
import React from 'react'

import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { auth, passwordSession } from './auth'
import { API_BASE_URL, APP_NAME, AUTH_BYPASS } from './constants/env'
import { router } from './router'
import './fonts.css'

import '@tetherto/mdk-react-devkit/styles.css'
import '@tetherto/mdk-react-devkit/styles-domain.css'
import '@tetherto/mdk-ui-agent/styles.css'
import './index.scss'

document.title = APP_NAME

// --- Session: see ./auth.ts ------------------------------------------

// Dev-only auth bypass: seed a stub token so token-reading components render
// and the router's guard (see ./router.tsx) passes without a Gateway to sign in
// against. It also skips the `restore()` below, so no request is made at all.
// Token-refresh polling for this stub session is separately disabled in
// `App.tsx`. Never enabled in production.
// `auth.store`, not the `authStore` singleton: the session keeps its token in a
// store of its own — in memory, never on disk — and that is the one the hooks
// read.
const sessionStore = auth.store ?? authStore
if (AUTH_BYPASS && sessionStore.getState().token == null) {
  sessionStore.getState().setToken('dev-auth-bypass')
}

const render = () =>
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <MdkProvider apiBaseUrl={API_BASE_URL} auth={auth} fetcher={passwordSession.fetcher}>
        <RouterProvider router={router} />
      </MdkProvider>
    </React.StrictMode>,
  )

// The session survives a reload through its refresh cookie, and through
// nothing else: the access token is held in memory and is gone by the time this
// runs. Restore it before the router's guard looks for a token, or every reload
// lands on /signin.
//
// This is also what lands an OAuth sign-in. The identity app signs the user in
// to the Gateway and the cookie comes back with the redirect, so there is
// nothing on the address bar to capture: `restore()` recovers a session this
// page never signed in for, which is the whole reason the oauth mode needs no
// provider of its own.
//
// Called unconditionally, which is also the only correct way: `restore()`
// presents the refresh cookie and the Gateway answers. On a first visit that
// is one request, answered 401.
if (!AUTH_BYPASS) void passwordSession.restore().finally(render)
else render()
