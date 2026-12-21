# @tetherto/mdk-react-adapter

React framework adapter for [`@tetherto/mdk-ui-foundation`](../ui-foundation/README.md). Binds
the Zustand vanilla stores and the TanStack `QueryClient` from the
headless core into React-native hooks.

## Install

```bash
npm install @tetherto/mdk-react-adapter @tetherto/mdk-ui-foundation zustand @tanstack/react-query
```

> [!NOTE]
> `react` and `react-dom` 19 are peer dependencies, as are `@tetherto/mdk-ui-foundation`, `zustand` and
> `@tanstack/react-query` — install them beside the adapter rather than letting it carry them. All three keep state at
> module scope (`authStore`, the vanilla stores, `QueryClientProvider`'s context), and a second copy splits that state
> without raising anything. npm installs a missing peer for you; pnpm and Yarn PnP report it.

## Surface

- `<MdkProvider apiBaseUrl={...}>` — wraps `QueryClientProvider` from
  `@tanstack/react-query` and exposes the resolved API base URL via
  React context. Required at the app root.
- Store hooks: `useAuth`, `useDevices`, `useTimezone`,
  `useNotifications` — one per core store, implemented
  with `useStore(<vanillaStore>)` from `zustand`.
- Utility hooks: permissions (`useHasPerms`, `useCheckPerm`,
  `useIsFeatureEditingEnabled`), auth token lifecycle (`useAuthToken`,
  `useTokenPolling`), timezone formatting (`useTimezoneFormatter`), and UI
  helpers (`usePagination`, `useLocalStorage`, `useKeyDown`,
  `useWindowSize`, `useDeviceResolution`, `usePlatform`, `useBeepSound`,
  `useContextualModal`, `useSubtractedTime`, `useGetAvailableDevices`), and:
  - `useNow`: the clock rounded to a step, moving on each one
  - `useDebouncedValue`: a value once it has stopped changing
  - `usePageFor`: a page that starts over when its filter changes
  - `useSearchParamOption`: one choice out of a fixed set (the open tab, say) kept in the URL

  See [Search, paging, and tabs](#search-paging-and-tabs).
- Report state: `usePeriod`, a reporting period kept in the URL,
  `toQueryView`, a query's state as loading, error, or ready, `useQueryView`, one route's parsed body as that view,
  `useMappedView`, a view's data reshaped once per response, `useRefreshAction`, a Refresh button that puts a
  fresh body into a query and reloads the others, and `createQueryGate`, one resource loaded before a page renders.
- Installed-app hooks: `useInstalledApps`, `useInstalledAppUis`, `useInstalledAppPanels`.
- App UI modules: `defineMdkApp({ id, displayName, routes, panels, sections, icon, header })`,
  the contract a shell loads. A route names its `section` to group its sidebar
  entries; an entry in `sections` gives that section an icon, and a section works
  without one. `icon` is the app's own, which the MDK shell draws on the app's sidebar row; `header` is content for the middle of the dashboard header, such as a stats bar. Field table: [the apps guide](../../../docs/guides/gateway/apps.md#the-apps-ui-module).
- Re-exports of `useQuery`, `useMutation`, `useQueryClient` from
  `@tanstack/react-query` so consumers can stay on a single import path.

## Authentication

`<MdkProvider auth={...}>` takes an `AuthProvider` (from [`@tetherto/mdk-ui-foundation`](../ui-foundation/README.md)) —
the seam `useMdkAuth()` reads back. Four are available:

- `noAuth()` — no token, no sign-in, nothing to expire; for a fixture-backed demo
- `bearerTokenAuth()` — bearer token in the persisted `authStore`, session ends on a `401`; `createMdkQueryClient`'s own
  default when no provider is passed
- `passwordAuth({ baseUrl })`: user name and password against an MDK stack's Gateway, through the Kernel's token
  issuer; the refresh token stays in an httpOnly cookie, the access token in memory only, and tabs take turns refreshing
  it. Call `restore()` before the first render — nothing is persisted to carry a reload. The provider for an MDK
  stack, see [sessions](../ui-foundation/README.md#sessions)
- `gatewayRedirectAuth({ oauthBaseUrl })` — OAuth-redirect token capture, refresh polling,
  and role parsing against the Gateway; `MdkProvider`'s own default, minus `oauthBaseUrl`, so
  `signIn()` throws until one is supplied

> [!IMPORTANT]
> `gatewayRedirectAuth()` expects an OAuth flow MDK does not serve: its `refresh()` posts to `/auth/token`, which on an MDK
> Gateway is service-account sign-in (a signed assertion), and `/auth/userinfo` does not exist. Against an MDK stack use
> `passwordAuth()`. Keep `gatewayRedirectAuth()` for a backend of your own that serves those routes.

Hiding a write control in the UI is not authorization. What a request is allowed to do is decided server-side, and by
what the deployment configured rather than by the UI: a Gateway with an RBAC authority requires a bearer token and a
`spec.rbac` rule on every app route, while a Gateway without one runs the operator's `authVerifier` only on routes
marked `auth: true` and leaves the rest open, and the Kernel re-checks the operator only for work an app does through
`req.mdk`. Gate controls for UX; read `docs/guides/security/index.md` for what your own stack enforces.

## Reading your own data

The adapter ships no data hooks for specific endpoints. A page reads the routes
your [app](../../../docs/guides/gateway/apps.md) serves with
`useQuery`, shapes the response in `select`, and passes the result to a devkit
component as props:

```tsx
import { useMdkContext, useQuery } from '@tetherto/mdk-react-adapter'
import { LineChartCard } from '@tetherto/mdk-react-devkit'

const HashrateCard = () => {
  const { apiBaseUrl } = useMdkContext()
  const { data, isLoading } = useQuery({
    queryKey: ['site', 'history', 'hashrate'],
    queryFn: () => fetch(`${apiBaseUrl}/site/history?metric=hashrate`).then((r) => r.json()),
    select: toChartCardData, // your mapping from the route's shape to ChartCardData
  })
  return <LineChartCard title="Hashrate" data={data} isLoading={isLoading} />
}
```

The [MVP site example](../../../examples/mvp-site/README.md), MDK's example mining site, does this end to end against its `site` plugin.

### Loading, error and ready

`toQueryView(query, url, { unreachableHint, keepDataOnError })` (`ToQueryViewOptions`) turns a query into the one value
a component switches on: `{ status: 'loading' }`, `{ status: 'error', message }` or `{ status: 'ready', data }`. The
message is [`describeRequestError`](../ui-foundation/README.md#data-fetching)'s one line (nothing serves the route, the
Gateway refused it, the site does not offer it, nothing answered, or the app's own `ERR_` message). Placeholder data counts as ready, so with
`placeholderData: (previous) => previous` the last body stays on screen while the next one loads; the view carries
`stale: true` for as long as it does, so a table or chart can dim itself. With `keepDataOnError: true` a failed read of
a key that already has a body stays ready with that body, marked `stale` until a read succeeds again, and the error
shows only when there is nothing to show.

```ts
const useStatus = (): QueryView<Status> => {
  const { apiUrl } = useMdkApp()
  const url = apiUrl('/status')
  const query = useQuery({ queryKey: ['status', url], queryFn: () => fetchStatus(url) })
  return toQueryView(query, url, { unreachableHint: 'Start the stack with `mdk run`.' })
}
```

`useQueryView({ url, parse, queryKey, refetchInterval, keepPrevious, keepDataOnError, staleTime, retry, unreachableHint, enabled })`
(`UseQueryViewOptions`) does the same for one route in a single call, with the body checked by `parse` (a schema's
`parse`): a body that doesn't match the contract becomes its own error line. `queryKey` defaults to `[url]`. Give an
app's routes one shared first element so a single `invalidateQueries` refreshes them all. `parse` is not part of the
key: two hooks that read one key with different `parse` functions share a cache entry, and the second one's `parse`
never runs, so give each shape its own key. `enabled: false` holds the read until it turns true. Meanwhile the view
reads `loading`, unless the key already has cached data: then it reads `ready` with that data. `keepPrevious` keeps the
last body on screen, marked `stale`, while the next one (another period, say) loads. `keepDataOnError` keeps the last
good body, marked `stale` too, when a background refresh fails, `staleTime` says how long a body counts as fresh
(`Infinity` keeps a cached body fresh, though an interval or an explicit refresh still reads again), and `retry` takes a
count, `false`, or a predicate, for a route where a 404 is an answer and not worth retrying.

```ts
const useStatus = (): QueryView<Status> =>
  useQueryView({ url: useMdkApp().apiUrl('/status'), parse: StatusSchema.parse, refetchInterval: 60_000 })
```

`useMappedView(view, map)` reshapes a view's data for a component: `map` runs once per response, and loading, errors and
the `stale` mark pass through unchanged. The `stale` mark coming or going doesn't run `map` again. Keep `map` stable
(module level or `useCallback`), or it runs on every render.

```ts
const toRows = (status: Status): StatusRow[] => status.devices.map(toRow)

const useStatusRows = (): QueryView<StatusRow[]> => useMappedView(useStatus(), toRows)
```

### Refresh and gates

`useRefreshAction({ url, parse, queryKey, invalidate })` is a Refresh button's action. It reads `url` (a route that
takes a new sample, say), puts the parsed body into the query under `queryKey`, then reloads every other query under
the `invalidate` prefix. It returns `{ refresh, refreshing, error }`, with `error` as one operator-facing line.

```ts
const { refresh, refreshing, error } = useRefreshAction({
  url: `${apiUrl('/miners')}?refresh=true`,
  parse: MinersSnapshotSchema.parse,
  queryKey: ['reporting', apiUrl('/miners')],
  invalidate: ['reporting'],
})
```

`createQueryGate(useView, { name, loading, error })` loads one resource (the site, the app's config) before a page
renders, then hands it down through context. It returns a `Gate`, `useGated` to read the resource inside it, and
`withGate` to wrap a page. The adapter has no UI of its own, so pass the loading and error states.

```tsx
const site = createQueryGate(useSite, {
  name: 'Site',
  loading: <Loader />,
  error: (message) => <ErrorCard title="The reporting app is not reachable" error={message} />,
})

export const useSiteInfo = site.useGated
export const withSite = site.withGate
```

### A report's period

`usePeriod(useSearchParams(), timezone, { preset: '30d' })` keeps a reporting period in the URL
(`?range=&from=&to=&granularity=`), so a report can be linked to and survives a reload. It takes the
`[params, setParams]` pair react-router's `useSearchParams()` returns, so the adapter depends on no router.
Ask your route for `period.query` (`{ start, end, granularity }`) and render the devkit's `PeriodControl`
with the state. Rolling presets end now; re-render each minute to keep one rolling.

### Search, paging, and tabs

`useDebouncedValue(value, delayMs)` gives `value` once it has stopped changing for `delayMs`, so a search box asks
the backend when the operator pauses, not on every key. The first render gives it as it is.

`usePageFor(key)` returns `[page, setPage]`, a page counted from 1 that starts over at 1 whenever `key` changes. Make
the key from the filter it pages through.

`useSearchParamOption(useSearchParams(), { param, options, defaultOption })` (`UseSearchParamOptionArgs`) returns
`[option, setOption]`: one value out of `options`, kept in the URL as `?<param>=`, with `defaultOption` when the URL
names none. The setter ignores a value not in `options`, so it can go straight to a `Tabs` or `Select` `onValueChange`.
A URL value not in `options` also reads as `defaultOption`, and choosing `defaultOption` drops the parameter from the
URL. A choice replaces the history entry instead of adding one, so Back leaves the page rather than stepping through its
tabs. Declare `options` once, outside the component: an array written inline is a new one on every render, and so is the
setter.

```tsx
const TABS = ['racks', 'miners'] as const

const ContainerMiners = ({ containerId }: { containerId: string }) => {
  const [tab, setTab] = useSearchParamOption(useSearchParams(), { param: 'tab', options: TABS, defaultOption: 'racks' })
  const [search, setSearch] = useState('')
  const debounced = useDebouncedValue(search, 300)
  const [page, setPage] = usePageFor(`${debounced}|${containerId}`)
  // read the route with { search: debounced, page }: its rows and `total`
  return (
    <>
      <Tabs value={tab} onValueChange={setTab}>...</Tabs>
      <Input value={search} onChange={(e) => setSearch(e.target.value)} />
      <Pagination current={page} total={total} onChange={setPage} showSizeChanger={false} />
    </>
  )
}
```

## Machine-readable hook manifest

Every hook is listed in [`dist/hooks.json`](./dist/hooks.json) (regenerated at build time). Agents
and tooling load it via the subpath export:

```js
import { hooks } from '@tetherto/mdk-react-adapter/hooks.json' with { type: 'json' }

hooks.map((h) => h.name)
hooks.filter((h) => h.category === 'permission')
```

## Subpath exports

The package reference lists [every subpath this package exports](../../../docs/reference/setup/packages.md#export-subpaths),
generated from the `exports` map in [`package.json`](./package.json).

## Build strategy

`tsc -p tsconfig.build.json` emits ESM JS + `.d.ts` declarations into
`dist/`, and the package `exports` map resolves there. External npm
consumers get pre-built declarations and runtime JS; the emitted relative
imports carry no file extension, so a bundler resolves them and TypeScript
typechecks them under `"moduleResolution": "bundler"`.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
