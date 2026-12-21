# @tetherto/mdk-ui-foundation

Framework-agnostic headless foundation for the MDK App Toolkit. Pure TypeScript — no React imports.
Consumed by framework adapters (`@tetherto/mdk-react-adapter`, future `@tetherto/mdk-vue-adapter`,
etc.) which bind these primitives to the host framework.

## Install

```bash
npm install @tetherto/mdk-ui-foundation
```

This package is the root of the UI graph, and the adapter, the devkit and the co-pilot all declare it as a
`peerDependency` so that an app resolves exactly one copy of it. That matters because the stores below are module-scope
singletons: two copies means two `authStore`s, and the one an app signs into is not necessarily the one `mdkFetch`
reads. Install it directly alongside whichever MDK UI packages you use.

## Surface

### State

- **Zustand vanilla stores**: `authStore`, `devicesStore`, `notificationStore`, `timezoneStore` —
  each exported as a singleton and as a `create*Store` factory for test isolation

### Sessions

- **`AuthProvider`**: the seam that says how a session works (token source, sign-in, refresh, sign-out). `bearerTokenAuth()`,
  `noAuth()` and the deprecated `gatewayRedirectAuth()` all ship here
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
- **`subscribeToSessionEpoch(listener)`**: tells state kept per login when a login begins or ends in this tab, and returns
  an unsubscribe. The listener gets the new login's id, or `null` when it ends. A reload or a token refresh begins nothing,
  so neither is announced; with `passwordAuth`, a refresh the Gateway answers 401 ends the login. `currentSessionEpoch()` reads the id of the login
  this browser last began, or `null`. The id is not a credential; `@tetherto/mdk-ui-agent` keys its saved chats by it. A
  custom `AuthProvider` calls `beginSessionEpoch()` on sign-in and `endSessionEpoch()` on sign-out to get the same.

```ts
const auth = passwordAuth({ baseUrl: '' })            // '' = relative URLs through the dev proxy
await auth.restore()                                  // before the first render
await auth.signInWithPassword({ username, password }) // on the sign-in page
```

### Data fetching

- **`createMdkQueryClient({ apiBaseUrl, auth })`**: the `@tanstack/query-core` `QueryClient` an app
  talks to its Gateway with — base URL resolution, an auth-aware fetcher, and a session that ends
  on a `401`
- **`resolveApiBaseUrl(override?)`**: the base URL `createMdkQueryClient` uses: the override, else
  `MDK_API_URL`, else the deprecated `API_BASE_URL` (warning once), else `http://localhost:3000`.
  An empty-string override means relative URLs. Those two names are read off `process.env`, so in a
  browser bundle there is nothing to find and the override is the only way in: read
  `import.meta.env.VITE_MDK_API_URL` in your own app and pass it. The package doesn't do that lookup
  for you because it ships one `dist/` for every consumer — plain Node included, where
  `import.meta.env` is `undefined` and a bare read throws — and nothing says the bundler is Vite
- **`getFetcher(client)` / `getApiBaseUrl(client)`**: read the client's authenticated fetcher and
  base URL, to call your Gateway routes with the session's token
- **`describeRequestError(error, url, { unreachableHint })`**: one operator-facing line for a failed
  request. The app's own `ERR_` message wins; otherwise it says nothing serves the route (404), the
  Gateway refused it (401/403), the site does not offer it (501), or nothing answered (any other 5xx,
  followed by `unreachableHint`). A body that doesn't match the contract (`MdkParseError`) says so.
- **`downloadFile(url, fallbackName, options?)`**: downloads a route that answers with a file, as the signed-in
  operator, and saves it under the name its `Content-Disposition` gives, else `fallbackName`. It asks once with the
  token it holds, and any answer other than 2xx throws `MdkFetchError`. On a 401 the token is not renewed and the
  request is not retried, so the caller can renew the session and call again. `options` (`DownloadFileOptions`) takes
  `getToken` to override the token source and `fetchImpl` to override `fetch`, such as a stub in tests.
- **`mdkFetchParsed(url, parse, init?, fetcher?)`**: `mdkFetch` with the body passed through `parse` (a schema's
  `parse`), so a body that drifts from the contract fails at the boundary with `MdkParseError`. Pass `getFetcher(client)`
  as `fetcher` to read through the client's authenticated transport.

### Auth

- **Providers**: `passwordAuth({ baseUrl })` for every dashboard on an MDK stack — **including an
  OAuth one**: `restore()` presents the Gateway's refresh cookie, so it recovers a session this page
  never signed in for, which is exactly what an OAuth callback leaves behind;
  `bearerTokenAuth()` for a Gateway-issued token you already hold; `noAuth()` for fixture-backed
  demos, since every app route on a real stack answers `401`. `gatewayRedirectAuth({ oauthBaseUrl })`
  is **deprecated** (`MDK-DEP-0007`) — it targets the legacy mining Gateway, keeps the token in `localStorage`, signs
  out locally only, and its `POST /auth/token` refresh is service-account sign-in on an MDK Gateway,
  which answers `400`
- **`checkPermission(config, check)`** ([`utils/auth-utils.ts`](./src/utils/auth-utils.ts)): the
  matcher behind `useCheckPerm` / `useHasPerms`. `superAdmin`, then `write`, then `cap`, then
  `perm` — the first key present on the check decides. Levels after the `:` match one character at
  a time, so `'users:r'` is satisfied by a `users:rw` grant, and `write` tests **presence, not
  value** (`{ write: false }` is not "lacks write"). Hiding a control in the UI is not
  authorization: the config is assembled in the browser, and what a request is allowed to do is
  decided server-side by whatever the deployment configured — a Gateway with an RBAC authority
  requires a token and a `spec.rbac` rule on every app route, one without an authority checks only
  routes marked `auth: true`, and the Kernel re-checks the operator only for work an app does
  through `req.mdk`. Gate for UX; see `docs/guides/security/index.md` for what your own stack
  actually enforces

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
text rather than running it as a formula. `downloadCsvColumns(columns, rows, filename)` writes and saves a column-spec
CSV in one call, `downloadBlob(blob, filename)` saves bytes that are not text, and
`fileNameFromContentDisposition(header)` reads the file name a route gives.

### Paging and time buckets

[`utils/page-utils.ts`](./src/utils/page-utils.ts): `fetchAllPages(fetchPage, { pageSize, batchSize })`
(`FetchAllPagesOptions`) reads every page of a paged route for an export, `batchSize` pages at a time (default `4`), and
returns the rows in page order. `fetchPage(page)` takes a page number counted from 1 and returns that page as
`{ items, total }` (`PageOf`). It rejects with a `RangeError`, before asking for any page, when either size isn't a
whole number of 1 or more. It also rejects when the first page comes back with fewer rows than `pageSize` while the
total is larger: the route serves smaller pages than asked for, so counting pages by `pageSize` would leave rows out.

[`utils/time-bucket-utils.ts`](./src/utils/time-bucket-utils.ts): the epoch-aligned buckets a history window covers, so a chart
can draw the empty ones too. Times are ms since the epoch, and each list is oldest first:

- `bucketCount(bucketMs, start, end)`: how many buckets of `bucketMs` cover `start` to `end`, both ends included
- `bucketStarts(bucketMs, start, end)`: the start of each of those buckets
- `recentBucketStarts(bucketMs, count, now)`: the starts of the last `count` buckets, ending with the one that holds `now`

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

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
