/**
 * Typed accessors for the env vars consumed by MDK UI Shell.
 *
 * `API_BASE_URL` is allowed to be empty: that's the canonical signal that
 * API calls should use relative URLs and rely on a reverse proxy (the Vite
 * dev server in dev, your ingress in prod). `OAUTH_BASE_URL` must be
 * absolute because the sign-in flow is a full-page navigation, not an XHR.
 */

/**
 * Human-facing application name — shown in the browser tab and the Home landing
 * page. Set it to your app's name (it is the single source of truth for the
 * display name).
 */
export const APP_NAME = 'MDK UI Shell'

/**
 * Dev-only auth bypass. When `VITE_AUTH_BYPASS=true`, the app skips the `/signin`
 * gate, disables token-refresh polling, and boots with a stub token so you land
 * straight on the dashboard without an OAuth backend. Never enable in production.
 */
export const AUTH_BYPASS: boolean = import.meta.env.VITE_AUTH_BYPASS === 'true'

/**
 * Mounts the operator co-pilot even when this dashboard's app list does not
 * name the agent app: for a dashboard run with plain `npm run dev`, or built
 * with `npm run build` outside `mdk run dashboard`, against a Gateway that
 * carries it. Vite inlines it at build time. `mdk run dashboard` needs no flag;
 * it lists the stack's apps, and the co-pilot follows the agent app.
 */
export const AGENT_COPILOT: boolean = import.meta.env.VITE_AGENT_COPILOT === 'true'

/**
 * How users sign in. Both modes run the same Gateway session (see `../auth.ts`);
 * only the proof of identity differs.
 *
 * `password` posts a user name and password to the Gateway's `POST /auth/login`,
 * through the Kernel's token issuer. `oauth` (the default) redirects to your
 * identity app, which signs the user in to the Gateway on the way back and lets
 * it set the refresh cookie — there is no token on the address bar to capture.
 *
 * `mdk create dashboard` sets `password`.
 */
export const AUTH_MODE: 'password' | 'oauth' =
  import.meta.env.VITE_AUTH_MODE === 'password' ? 'password' : 'oauth'

const required = (key: string, value: string | undefined): string => {
  if (value === undefined || value.trim().length === 0) {
    console.warn(`[mdk-ui-shell] missing required env var: ${key}`)
    return ''
  }
  return value
}

/**
 * Gateway API base URL. Empty string means "use relative URLs" — the Vite dev
 * proxy (or a production reverse proxy) handles routing.
 *
 * `VITE_MDK_API_URL` is the canonical name; `VITE_API_BASE_URL` is the
 * deprecated alias, honoured here for one major so an existing `.env` keeps
 * working.
 *
 * This layer is where they are read, and the value travels onward as
 * `MdkProvider`'s `apiBaseUrl`. MDK's own env chain reads `process.env`, which
 * a browser bundle does not have, so forwarding is how a bundler variable
 * reaches it. Defaulting to `''` (proxy the requests) rather than MDK's
 * `http://localhost:3000` is this shell's own choice.
 */
export const API_BASE_URL: string
  = import.meta.env.VITE_MDK_API_URL ?? import.meta.env.VITE_API_BASE_URL ?? ''

/**
 * OAuth backend base URL. Required and must be absolute (the sign-in flow
 * is a full-page navigation, which proxies don't intercept).
 */
export const OAUTH_BASE_URL: string =
  AUTH_MODE === 'oauth'
    ? required('VITE_OAUTH_BASE_URL', import.meta.env.VITE_OAUTH_BASE_URL)
    : (import.meta.env.VITE_OAUTH_BASE_URL ?? '')
