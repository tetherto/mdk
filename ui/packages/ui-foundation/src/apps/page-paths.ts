/*
 * Where a shell *routes* an installed app's pages, as opposed to `ui-paths.ts`,
 * which is where it *serves* that app's files. Kept free of imports for the
 * same reason as its neighbour: a build config running in plain Node reads
 * these without loading the rest of the package.
 */

/**
 * Where a shell mounts installed apps' pages: `/app/<name>/…`.
 *
 * Three prefixes are easy to confuse. `MDK_APP_UI_BASE` (`/app-ui/<name>/`) is
 * where the dashboard serves an app's built files. `/apps/<name>/…` is the
 * Gateway's, which forwards it to the app's own routes — a shell served by the
 * Gateway must not route its own pages onto those, or a reload lands on JSON.
 * This one is the shell's own.
 *
 * @category apps
 */
export const APP_PAGES_BASE = '/app'

/**
 * Router pattern every installed app's pages render under.
 *
 * @category apps
 */
export const APP_PAGES_ROUTE = 'app/:appName/*'

/**
 * Whether an app route is its index — the page at the app's own path. Written
 * both ways by convention (`''` and `'/'`), so asking is safer than comparing.
 *
 * @category apps
 */
export const isAppIndexPath = (path: string): boolean => path === '' || path === '/'

/**
 * The shell path of one app page:
 * `buildAppPagePath('sentinel', 'drift')` → `/app/sentinel/drift`.
 *
 * @category apps
 */
export const buildAppPagePath = (name: string, path = ''): string =>
  isAppIndexPath(path)
    ? `${APP_PAGES_BASE}/${name}`
    : `${APP_PAGES_BASE}/${name}/${path.replace(/^\//, '')}`

/**
 * The app name in a shell path, the inverse of {@link buildAppPagePath}:
 * `appNameAt('/app/sentinel/drift')` → `'sentinel'`. `''` for a bare `/app/`;
 * `undefined` for a path outside the app pages — one of the shell's own.
 *
 * @category apps
 */
export const appNameAt = (pathname: string): string | undefined => {
  const prefix = `${APP_PAGES_BASE}/`
  if (!pathname.startsWith(prefix)) return undefined
  return pathname.slice(prefix.length).split('/')[0] ?? ''
}

/**
 * An app route as react-router takes it, relative to the app's mount. Returned
 * as the prop object rather than a string because an index route carries no
 * path at all.
 *
 * @category apps
 */
export const toRouterPath = (path: string): { index: true } | { path: string } =>
  isAppIndexPath(path) ? { index: true } : { path: path.replace(/^\//, '') }
