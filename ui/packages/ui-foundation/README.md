# @tetherto/mdk-ui-foundation

Framework-agnostic headless foundation for the MDK toolkit. Pure TypeScript — no React imports.
Consumed by framework adapters (`@tetherto/mdk-react-adapter`, future `@tetherto/mdk-vue-adapter`,
etc.) which bind these primitives to the host framework.

## Install

```bash
npm install @tetherto/mdk-ui-foundation
```

## Surface

### State

- **Zustand vanilla stores**: `authStore`, `devicesStore`, `notificationStore`, `timezoneStore` —
  each exported as a singleton and as a `create*Store` factory for test isolation

### Sessions

- **`AuthProvider`**: the seam that says how a session works (token source, sign-in, refresh, sign-out). `bearerTokenAuth()`,
  `noAuth()` and `gatewayRedirectAuth()` all ship here
- **`passwordAuth({ baseUrl })`**: user name and password against an MDK stack's Gateway, through the Kernel's token issuer.
  `signInWithPassword({ username, password })` calls `POST /auth/login`; the refresh token stays in the Gateway's `httpOnly`
  cookie, out of reach of page scripts, and the access token stays in memory — with no `store` option the provider uses a
  `createAuthStore()` of its own and writes no token to `localStorage`. Pass `store: authStore` to persist it instead, knowing
  that leaves a readable token on disk. The provider renews the access token on a timer and when a request comes back 401 (pass
  its `fetcher` to `createMdkQueryClient`, or as `MdkProvider`'s `fetcher`), shares one renewal between concurrent 401s, and
  `restore()` brings a session back after a reload by presenting the cookie, every time it is called. It keeps no local
  record of whether a session exists: the cookie is httpOnly and a session can begin where the page cannot see it — the
  OAuth callback sets it at the Gateway — so anything remembered here goes stale and buries the sign-in. A first visit
  therefore costs one refresh call, answered 401.
  `whoami()` reads `GET /auth/me`

```ts
const auth = passwordAuth({ baseUrl: '' })            // '' = relative URLs through the dev proxy
await auth.restore()                                  // before the first render
await auth.signInWithPassword({ username, password }) // on the sign-in page
```

### Data fetching

- **`createMdkQueryClient({ apiBaseUrl, auth })`**: the `@tanstack/query-core` `QueryClient` an app
  talks to its Gateway with — environment-aware base URL resolution (`VITE_MDK_API_URL`), an
  auth-aware fetcher, and a session that ends on a `401`
- **`resolveApiBaseUrl(override?)`**: the base URL `createMdkQueryClient` uses: the override, else
  the first of `VITE_MDK_API_URL`, `MDK_API_URL`, `VITE_API_BASE_URL`, `API_BASE_URL` (the last two
  deprecated, warning once), else `http://localhost:3000`. An empty-string override means relative URLs
- **`getFetcher(client)` / `getApiBaseUrl(client)`**: read the client's authenticated fetcher and
  base URL, to call your Gateway routes with the session's token
- **`describeRequestError(error, url, { unreachableHint })`**: one operator-facing line for a failed
  request. The app's own `ERR_` message wins; otherwise it says nothing serves the route (404), the
  Gateway refused it (401/403) or nothing answered (5xx, followed by `unreachableHint`). A body that
  doesn't match the contract (`MdkParseError`) says so
- **`mdkFetchParsed(url, parse, init?, fetcher?)`**: `mdkFetch` with the body passed through `parse` (a schema's
  `parse`), so a body that drifts from the contract fails at the boundary with `MdkParseError`. Pass `getFetcher(client)`
  as `fetcher` to read through the client's authenticated transport.

### Auth

- **Providers**: `passwordAuth({ baseUrl })` for every dashboard on an MDK stack;
  `gatewayRedirectAuth({ oauthBaseUrl })` for the Gateway's OAuth-redirect sign-in plus
  `POST /auth/token` refresh (`authTokenMutation`) on a 250 s cadence; `bearerTokenAuth()` for a
  Gateway-issued token you already hold; `noAuth()` for fixture-backed demos, since every app route
  on a real stack answers `401`

### Device types and tags

[`utils/device-tags.ts`](./src/utils/device-tags.ts): `isMiner`, `isContainer`, `isAntminer`,
`isAvalon`, `isWhatsminer` (type-prefix predicates), and `appendIdToTag(s)`, `appendContainerToTag`,
`removeContainerPrefix` (the `id-` / `container-` search tags)

### Reporting periods

[`utils/period-utils.ts`](./src/utils/period-utils.ts): a period is a rolling preset (`PERIOD_PRESETS`, last
24 hours to year to date) or custom days, plus a `Granularity` (`hour`, `day`, `week`, `month`).
`periodRange(period, timezone)` gives its `[start, end)` in ms, with custom days as whole days in the site's
timezone; `allowedGranularities(ms)` the buckets that fit a range, from the limits in `GRANULARITY_LIMITS`, and
`granularityDisabledReason(granularity, ms)` why one doesn't (e.g. "Hourly buckets need a period of 31 days or less");
`zonedDayStart` / `zonedDayOf` convert
between instants and `YYYY-MM-DD` days in a timezone, and `periodSearchParams(query)` writes a `PeriodQuery` as
the `?start=&end=&granularity=` a report route reads. `usePeriod` in `@tetherto/mdk-react-adapter` keeps
a period in the URL

### Downloads

[`utils/download-utils.ts`](./src/utils/download-utils.ts): `toCsv(rows, columns?)` writes rows of objects as
CSV (quoting cells per RFC 4180), and `downloadCsv`, `downloadJson` and `downloadText` save a file through the
browser. They back the devkit's `ExportButton`. `toCsvColumns(columns, rows)` writes CSV through a typed column spec
(`CsvColumn`: a `header` and a `value` per row), and `csvNumber` rounds a numeric field. Both CSV writers prefix text that
starts with `=`, `+`, `-`, `@`, a tab, or a carriage return with `'`, so a spreadsheet shows a device-reported value as
text rather than running it as a formula.

### API types

[`types/api-mining.types.ts`](./src/types/api-mining.types.ts) carries the shared data contracts:

- Telemetry rows: `TailLogEntry`, `PowerModeTimelineEntry`, `AlertSeverity`
- Layouts: `Rack`
- Auth: `AuthTokenRequest`, `AuthTokenResponse`
- Error class: `MdkFetchError`

Additional type modules: [`types/settings.types.ts`](./src/types/settings.types.ts), [`types/chart.types.ts`](./src/types/chart.types.ts).

## Subpath exports

| Subpath              | Purpose                                                                                |
| -------------------- | --------------------------------------------------------------------------------------- |
| `.`                  | Top-level barrel                                                                       |
| `./store`            | Zustand vanilla stores                                                                 |
| `./query`            | `createMdkQueryClient` and the client's base URL / fetcher readers                    |
| `./types`            | Shared type contracts                                                                  |
| `./app-shared-modules` | The modules a shell hands installed app UIs through its import map                   |
| `./app-ui-paths`     | The manifest and mount paths a shell reads installed app UIs from                      |
| `./app-page-paths`   | The `/app/<name>/…` routes a shell mounts installed apps' pages at, and the router paths built from them |
| `./stores.json`      | Machine-readable store + query-helper manifest (generated at build time)              |

This table says what each subpath is for. The package reference lists [every subpath this package exports](../../../docs/reference/setup/packages.md#export-subpaths),
generated from the `exports` map in [`package.json`](./package.json).

## Build strategy

Fully pre-built: TypeScript → ESM JS + `.d.ts` declarations under `dist/`. Consuming framework
adapters import the compiled output.

Every relative import in the published source names its `.js` file, with no `@/` alias, and the package compiles with
`"moduleResolution": "NodeNext"` and no `paths`, so `tsc` rejects either. `npm run build` ends with `check:node-esm`, which
imports every `exports` entry in plain `node`. So `dist/` loads without a bundler, and its declarations typecheck under
both `"moduleResolution": "nodenext"` and `"bundler"`.
