# Changelog: mdk-0.15.0

## v0.15.0

- Splits the protocol out of the Kernel as **`@tetherto/mdk-protocol`**, so the Client and the Worker Runtime speak the
  envelope without depending on the Kernel. The Kernel's own `protocol/*` paths still resolve, now as re-exports
- Gives a device **metadata**: a Worker declares the fields its devices may carry, the Kernel keeps them by `deviceId`, and
  `queryDevices` reads them back with a mingo filter, scoped to the devices the caller may read
- Sends **one command to many devices** in a single request, each admitted and logged, then verified on its own
- Runs a stack **in the background**: `mdk run --detach` under PM2, with `mdk stop`, `mdk restart` and `mdk status --wait`
- Adds **`mdk remove app`**, the reverse of `mdk add app`, down to the policy it applied
- Makes the published UI packages installable **outside the monorepo**: `@tetherto/mdk-react-adapter` declares the
  `date-fns-tz` it imports (and no longer needs `lodash` at all), and every package's `dist/` now carries the file
  extensions native ESM requires, so it loads in plain Node, under SSR and in Jest — not only through a bundler. Two CI
  gates keep it that way: `check:deps` fails on an import no package declares, and each build imports its own `exports`
  entries in bare Node

## Breaking changes

### `MdkProvider` defaults to `bearerTokenAuth()`, not `gatewayRedirectAuth()`

A `<MdkProvider>` with no `auth` prop used to get the Gateway's OAuth-redirect provider, whose `bootstrap` adopts any
`?authToken=` on the address bar — so an app on a backend with no Gateway still signed itself in from whatever link it was
opened with, and persisted that token to `localStorage`. The default is now a plain bearer-token session: no `bootstrap`,
no `signIn`, no refresh cadence, nothing read from the URL.

An app that wants the redirect flow asks for it: `auth={gatewayRedirectAuth({ oauthBaseUrl })}`. Nothing else changes.

### `gatewayRedirectAuth` requires the OAuth `state` nonce

`signIn()` now leaves for `${oauthBaseUrl}/oauth/google?state=<nonce>` and keeps the nonce in `sessionStorage`;
`bootstrap()` adopts `?authToken=` only when the same nonce comes back beside it, spends it, and refuses anything else with
a console warning. Without the check, a link of an attacker's choosing —
`https://your-app/?authToken=<their token>` — silently puts an operator inside the attacker's session (login CSRF /
session fixation).

**Your identity app must echo `state` back unchanged.** MDK ships no OAuth implementation, so this half is yours. Until it
does, `gatewayRedirectAuth({ requireState: false })` restores the old behaviour — and the vulnerability with it.

Start the flow through `<SignInGoogleButton>` or the provider's `signIn()`. The button no longer assigns
`window.location.href` itself; a hand-rolled navigation skips the nonce and the token it returns with is rejected. Use the
exported `beginGatewayRedirect()` for a custom trigger.

### `passwordAuth()` keeps the access token in memory

`passwordAuth()` with no `store` used to default to the persisted `authStore` singleton, so the access token was written to
`localStorage['mdk:auth']` in plain text — readable by any injected script, and outliving the tab. Every description of the
provider said the opposite, including its own JSDoc and the security guide, and no test covered the default. It now defaults
to a `createAuthStore()` of its own and writes no token to storage.

Constructing it also clears an `mdk:auth` entry an earlier version left behind, so upgrading removes the token already on
disk rather than merely stopping new ones. Only when you pass no `store` — a `bearerTokenAuth` or `gatewayRedirectAuth` app
keeps its persisted session untouched. The `mdk:auth:session` flag 0.15 kept is removed from storage as well — nothing reads
it any more (see below).

**Call `restore()` before the first render.** The refresh cookie, not storage, is what carries a session across a reload;
an app that relied on the persisted token to stay signed in will otherwise land on its sign-in page. Pass `store: authStore`
to keep the old behaviour, accepting the readable token on disk.

### Same-origin Google sign-in works again

`<SignInGoogleButton oauthBaseUrl="" />` threw on click. The button now routes through
`beginGatewayRedirect` so the `state` nonce gets minted, and that helper demanded an absolute URL —
but `''` is not a missing config, it is the same-origin deployment: the Gateway behind the UI's own
host, which is what `apiBaseUrl: ''` already describes and what the `SameSite=Strict` refresh cookie
requires. The base is now resolved against the current document, so `''` navigates to
`/oauth/google` and an absolute URL still wins. `signIn()` rejects only an **omitted** `oauthBaseUrl`.

### `passwordAuth().restore()` always asks the Gateway

`restore()` used a `mdk:auth:session` flag in `localStorage` to skip a refresh call it believed would be refused, so a
first visit logged no `401`. The flag recorded what *this page* had seen — and a session can begin where the page cannot
see it: the Gateway's OAuth callback sets the refresh cookie and redirects back, so no sign-in runs and nothing is
written. Every Google sign-in was then skipped, and once a refused first load had recorded the negative, so was every
sign-in after it.

The flag is gone and `restore()` presents the cookie every time. The cookie is the source of truth and it is the
Gateway's to read; nothing cached in the page can be anything but stale. A first visit costs one refresh call, answered
`401`. `passwordAuth()` removes the old flag from storage on construction.

### `mdkFetch` follows the active provider's session

`mdkFetch` is built once at import, so unlike `createMdkQueryClient` it cannot be handed a provider — it read the
`authStore` singleton unconditionally. Once a provider could keep its session elsewhere that became a split brain: the
React hooks followed `AuthProvider.store` while `mdkFetch` went on reading the singleton, so an app whose installed
bundles import `mdkFetch` had to pin its session to `authStore` or send unauthenticated requests.

Each bundled provider now registers the store it resolved, and `mdkFetch` reads that. An app that builds no provider
gets the singleton, as before. Last provider constructed wins — the same one-session-per-page assumption the singleton
already encoded; an app needing two concurrent sessions wants `createMdkQueryClient({ auth })`, which never consults it.

### Auth hooks follow the provider's store

`useAuth()` and `useAuthToken()` — and so `useCheckPerm`, `useHasPerms`, `useIsFeatureEditingEnabled` and `RequireAuth` —
read the store the active `AuthProvider` publishes as `AuthProvider.store`, instead of always reading the `authStore`
singleton. This is what `bearerTokenAuth({ store: createAuthStore() })` and `passwordAuth({ store })` already claimed to
do: the session was written to the supplied store and read back from the singleton, so an in-memory session was invisible
to every hook.

A provider with no `store` (`noAuth()`, a hand-rolled one) still resolves to the singleton, so code that passed no `store`
is unaffected. `AuthTokenStore` now also requires `subscribe`, which both the singleton and `createAuthStore()` already
have — only a hand-written stub store needs updating.

### The Kernel's HRPC caller allowlist is `allowlist`, not `whitelist`

`createKernel({ auth: { allowlist } })`, `getKernel({ hrpc: { allowlist } })` and `hrpc.allowlist` in `kernel.json`. The value
is unchanged. The old key is refused at start with `ERR_KERNEL_WHITELIST_RENAMED` rather than ignored, because an ignored key
would leave the fail-closed allowlist empty and reject every caller.

| Was | Now |
| --- | --- |
| `auth.whitelist`, `hrpc.whitelist` | `auth.allowlist`, `hrpc.allowlist` |
| `ERR_KERNEL_WHITELIST_INVALID` | `ERR_KERNEL_ALLOWLIST_INVALID` |
| `examples/mvp-site/backend/auth-whitelist.example.js` | [`auth-allowlist.example.js`](./examples/mvp-site/backend/auth-allowlist.example.js) |

`ERR_KERNEL_WHITELIST_RENAMED` is kept deliberately, so an unmigrated deployment fails loudly instead of admitting nobody.

### `ActionsService.whitelistActions()` is `allowlistActions()`

Exported by [`@tetherto/mdk-worker/kit`](./backend/core/mdk-worker/lib/kit/index.js). The arguments and behavior are unchanged.
A host still calling `whitelistActions()` gets a `TypeError`, so rename the call before upgrading.

### The Worker kit moved from `@tetherto/mdk-core` to `@tetherto/mdk-worker/kit`

`@tetherto/mdk-core` now covers the stack's lifecycle only: it starts the Kernel, the Gateway, and the services, and runs
local discovery and the private DHT. The device layer and services it used to export moved to
[`@tetherto/mdk-worker/kit`](./backend/core/mdk-worker/lib/kit/index.js) under the same names: `LogsService`,
`LogHistoryService`, `SettingsService`, `CommentsService`, `AlertsService`, `StatsService`, `SnapsService`, `ActionsService`,
`PoolService`, `Thing`, `Miner`, `Container`, `PowerMeter`, `Sensor`, `constants`, `templates`, `libStats`, and `utils`.

| Was, in `@tetherto/mdk-core` | Now |
| --- | --- |
| `@tetherto/mdk-core/lib/services/pool-utils/time` | `poolUtils.time` on `@tetherto/mdk-worker/kit` |
| `@tetherto/mdk-core/lib/services/pool-utils/constants` | `poolUtils.constants` on `@tetherto/mdk-worker/kit` |
| `@tetherto/mdk-core/lib/worker-infra` (`createWorkerInfra`, `THING_CONF_DEFAULTS`) | `createWorkerInfra`, `THING_CONF_DEFAULTS` on `@tetherto/mdk-worker/kit` |
| `DeviceProvisioningService` | `DeviceProvisioningService` on `@tetherto/mdk-worker/kit` |

Change the imports before upgrading. A name read from `@tetherto/mdk-core` is now `undefined`, and requiring a removed
subpath throws `ERR_PACKAGE_PATH_NOT_EXPORTED`.

Note that `createWorkerInfra` calls `allowlistActions` for its `writeActions`, so a host passing that option picks up the
rename above for free.

### The in-repo container and temperature Workers load by directory

`@tetherto/mdk-worker-antspace`, `@tetherto/mdk-worker-bitdeer`, and `@tetherto/mdk-worker-seneca` are now `WorkerRuntimeV2`
packages, `mdk-contract.json` plus `src/`, and `mdk run` hosts them. Their `plugin` export and `startAntspaceWorker`,
`startBitdeerWorker`, and `startSenecaWorker` are removed, along with the `storeDir`, the store services, and the
`createWorkerInfra` setup those functions ran. With them go the `registerThing`, `updateThing`, and `forgetThings` write
actions and `seedDevices`, so these Workers no longer register devices at runtime: declare the devices in `mdk.yaml`. Load
the package directory with `WorkerRuntimeV2` instead. The device classes (`Antspace`, `AntspaceHydro`,
`AntspaceImmersion`, `Bitdeer`, and `SenecaSensor`) are still exported, for a host that drives a device without the runtime.

### The Kernel's `allowKey()` refuses roles

`kernel.allowKey(key, roles)` and the HRPC listener's `allowKey` throw `ERR_KERNEL_CALLER_ROLES_UNSUPPORTED` when passed any
second argument, an empty array or `null` included, as an `allowlist` entry with `roles` already does at start. They used to
drop the roles silently, so a call written for the pre-0.13 API looked as if it granted access it never did. Admitting a key
only lets it connect; what it may do is set by `spec.rbac`. `allowKey(key)` is unchanged.

### An unset `${NAME}` in `mdk.yaml` stops the load

`mdk.yaml` used to keep an unset `${NAME}` as its literal text, so a Gateway or app could start with `${API_TOKEN}` as its
token. Every command that loads the file now stops with a message naming the variable; `mdk status` reports it instead.
Set the variable in the environment or in the project's `.env`, or write `$${NAME}` for the literal text.

### The private DHT bootstrap defaults to UDP `31737`, not `49737`

`49737` is HyperDHT's own default, so a QVAC node started first took the port and `mdk run` failed. Move a firewall rule
or a remote bootstrap address that names `49737` to `31737`.

### `Progress` is a styled component, not the Radix namespace

`@tetherto/mdk-react-devkit` exported `Progress` as `export * as Progress` from `@radix-ui/react-progress`. It is now a
drawn bar, `<Progress value={60} />`. `Progress.Root` and `Progress.Indicator` are still the unstyled Radix parts;
`Progress.Progress`, `Progress.ProgressIndicator`, `Progress.createProgressScope` and the namespaced
`Progress.ProgressProps` type are gone, and `ProgressProps` is now the new component's props. Build a hand-laid bar from
`Progress.Root` and `Progress.Indicator`, or import the rest from `@radix-ui/react-progress`.

### `setPowerMode` checks `mode` against the contract

Avalon's contract and the `mdk create worker` template make `setPowerMode`'s `mode` required and list the names it
accepts in `enum`. The Kernel and the Worker Runtime reject a missing or unlisted mode with `ERR_PARAM_REQUIRED: mode` or
`ERR_PARAM_ENUM: mode` before the command is queued, where Avalon used to answer `ERR_INVALID_MODE` and the template's
device `ERR_BAD_POWER_MODE`. Read a device's accepted names from `mdkClient.getCapabilities(deviceId)` rather than
hardcoding them.

### `startServices` runs PM2 only

`startServices` no longer generates a Docker Compose stack. Any `runtime` other than `'pm2'` throws, and `image`, `host`,
`dht.subnet`, `dht.internal`, or a service `host` in its config stops it with `ERR_MDK_SERVICES_OPTION_UNSUPPORTED`.
Remove those options; to run services in containers, run `mdk/worker.js` under your own supervisor. A
`docker-compose.generated.yml` that MDK wrote is deleted on the next start.

### `resources: ["*"]` with Gateway verbs no longer reaches `workers`

`workers` takes `list` and `delete`, which are also Gateway verbs, so a rule written for app routes, `resources: ["*"]` with
`verbs: [get, list, create, update, delete]`, used to grant `worker.list` and `worker.terminate` too. A Gateway verb now
reaches a Kernel resource only through a rule that names that resource exactly, or grants `verbs: ["*"]`. A glob such as
`work*` no longer reaches `workers` either. No other Kernel resource is affected: the rest use `read`, `write`, `vote` and
`delegate`.

A role that relied on the wildcard gets `ERR_RBAC_NO_MATCHING_RULE`, with no hint that the rule used to match. Add a rule
naming the resource, as the `viewer` role in the [security guide](./docs/guides/security/index.md) now does:

```yaml
- resources: [workers]
  verbs: [list]        # and delete, for a role that terminates Workers
```

### A Gateway or MCP authority must be able to `delegate`

A front end now forwards a signed-in user to an app as the user's token delegated to the app's service account
(`auth.delegate`), never as the user's own token. A Gateway or MCP server given a custom `authority` object with no
`delegate(token, to)` keeps working for service accounts, but answers every signed-in user's app-route request `503`
`ERR_GATEWAY_ACTOR_UNAVAILABLE`. There is no fallback to forwarding the app alone. Add `delegate` to the authority, or use
the one [`@tetherto/mdk-app-runtime`](./backend/core/app-runtime/README.md) builds from a Kernel or a credential.

Two codes an app's HTTP client, or an agent over `/mcp`, can now see:

| Code | Status | Meaning |
| --- | --- | --- |
| `ERR_GATEWAY_ACTOR_REFUSED` | `401` | The issuer would not delegate the user's token: revoked or expired since it was verified. Sign in again |
| `ERR_GATEWAY_ACTOR_UNAVAILABLE` | `503` | The token could not be delegated: the Kernel is unreachable, or the authority has no `delegate` |

`auth.delegate` itself only delegates to an app's service account (`app:<name>`); any other name is refused with
`ERR_IDENTITY_DELEGATE_INVALID`.

### `telemetry.pull` refuses a repeated Worker in `query.workers`

A `query.workers` list with the same Worker id twice used to be answered; it is now refused with
`ERR_PAYLOAD_WORKER_ID_DUPLICATE`. De-duplicate the list before sending it.

### A new device id must be a valid RBAC name segment

`registerThing` refuses an id that is not a letter or digit followed by letters, digits, `.`, `_`, `:` and `-`, so no `/`,
`*`, whitespace or leading `-`, with `ERR_THING_ID_INVALID`. A device id is the last segment of its RBAC name, so such an id
used to register and then fail every Kernel request naming it with `ERR_RBAC_NAME_INVALID`. Devices already stored with
such an id still boot.

## Added

### `@tetherto/mdk-protocol`, the protocol without the Kernel

A new publishable package holding the message envelope, the action set, the payload and parameter validators, the command
states and the device-metadata rules. [`backend/core/protocol`](./backend/core/protocol/README.md) exports `./actions`,
`./envelope`, `./schemas`, `./params`, `./command-states`, `./device-metadata` and `./dht`.

`@tetherto/mdk-client` and `@tetherto/mdk-worker` now depend on it rather than on `@tetherto/mdk-kernel`, so neither takes a
runtime dependency on the Kernel to speak to one. Nothing moves for a consumer: `@tetherto/mdk-kernel/protocol/actions`,
`/envelope`, `/params`, and `/schemas` still resolve, and so does `@tetherto/mdk-kernel/dht`, as re-exports of the new
package.

### Device metadata, and a query over it

A Worker declares what its devices may carry with `metadataSchema` (the CLI passes the Worker's `config.metadata` from
`mdk.yaml`), and each device spec's `metadata` holds the values. The Kernel validates both at registration, keeps them by
`deviceId`, and answers the new `device.query` action over them.

```js
const { devices } = await client.queryDevices({
  query: { 'metadata.container': 'container-1' },
  fields: { 'metadata.socket': 1 }
})
```

`query` is a mingo filter and `fields` a mingo projection over `{ deviceId, workerId, metadata }`; `deviceId` is always kept.
Devices come back in `deviceId` order and only the ones the caller may `devices: read`; a caller with no `devices: read`
rule at all is refused the call. An unsafe operator or a `limit` outside 1 to 10000 is
refused with `ERR_QUERY_INVALID`, and a device whose metadata does not match its Worker's schema is named in
`ERR_DEVICE_METADATA_INVALID`. Metadata is labels only: it never reaches the plugin, and a Worker that fails to store it is
logged rather than failing the registration that carried it.

### One command to many devices

`sendCommandBatch(deviceIds, command, params?)` on [`@tetherto/mdk-client`](./backend/core/client/README.md) sends one command
to up to 1000 distinct devices in a single request, carried by the new `command.request-batch` action. The Kernel admits each
device as its own `sendCommand`: validated, written to the command log, queued and verified separately, so one device's
rejection does not stop the others. Authorization covers the whole list, so the request is refused unless the caller may write
every device named.

`getCommandStatusBatch(commandIds)` reads up to 1000 of those results in one call, over `command.status-batch`.

### Running a stack in the background

| Command | What it does |
| --- | --- |
| `mdk run --detach` | Runs the stack under PM2 as one process per project, `mdk-<stack>-<hash>`, logging to `.mdk/logs/`, and returns once the stack logs `Stack running.` It outlives the terminal |
| `mdk stop` | Removes a detached stack from PM2, or sends `SIGTERM` to a foreground one, then waits until the Gateway port is free |
| `mdk restart` | Restarts a detached stack and returns once it is running again |
| `mdk status --wait [seconds]` | Waits for the stack to come up rather than reporting what it finds at that instant |
| `mdk run --file <path>` | Runs a stack from a named file instead of `mdk.yaml` |

`mdk status` reports how the stack runs: the PM2 process name, PID, uptime and restart count, or `foreground, PID <n>`. On
Windows PM2 is stopped over IPC (`shutdown_with_message`), so a detached stack shuts down gracefully there too.

### `mdk remove app <name>`

Undoes `mdk add app`: it removes the app's `spec.apps` entry, its `app-<name>` role and binding in `spec.rbac`, its credential
and, unless another app or worker still uses it, its npm package, then applies the policy to a running Kernel. It refuses a
running app or an unknown name and changes nothing. It holds the app's run lock while it works, and can be re-run to finish an
interrupted removal.

### Container UI in the devkit

`@tetherto/mdk-react-devkit` draws a container site: `ContainerCard` and `RackTable` for the overview, `SocketGrid`,
`SocketLegend`, `SocketZoomControls`, `HeatScaleLegend`, `SidePanel`, and `Workbench` for the socket views,
`PowerCommandControls`, `ConfirmPowerDialog`, and `PowerAdjustmentPanel` for power commands, and `ContainerDetailTabs`.
The `usePowerSelection`, `usePowerAdjustment`, and `useSocketSelection` hooks hold the selection and the pending
adjustment, `useHeatmap` the heatmap's metric and a color scale recomputed from the layout on every render, and
`useActiveTabInView` scrolls the active tab of a narrow strip into view. `usePowerAdjustment` takes a `maxPct` for a site
that allows overclocking (`PCT_MAX`, 100, when omitted). `HeatmapLegend` takes a `variant`, `steps`, and a `midLabel`.
A unit with no power controls, such as a mining group, passes `controlsSupported={false}` to `PowerCommandControls` and
`controlsSupported: false` to `usePowerAdjustment`: the controls give way to a message naming the `unitNoun`, and no
command is sent. `ContainerCard` passes a `rackHeader` to its rack table. The heatmap anchors its colors on the
container's median reading.

### Smaller additions

- An app can put its own content in the middle of the dashboard header, such as a stats bar: a React component set as
  `header` on its UI module through `defineMdkApp`, not in `mdk-app.yaml`. The shell template shows it, with the app's
  `displayName` beside the MDK lockup, on that app's pages, behind an error boundary, so a header that throws while
  rendering leaves the slot empty rather than taking the header down. An `icon` on the UI module is drawn on the app's
  sidebar row, with a generic glyph when the app ships none. `mdk validate app` and the shell reject a `header` that is not
  a React component
- `ProfileMenu` takes an `identity` (`name`, `primary` such as the email, `role`, and an optional `icon`) as the menu's
  first row; a `ProfileMenuItem` takes an `overline` above its label; and `MdkWordmark` takes `variant="lockup"`
- `@tetherto/mdk-react-adapter` adds `useQueryView`, one route's parsed body as a loading, error, or ready view,
  `useMappedView`, a view's data reshaped once per response, and `useNow`, the clock rounded to a step.
  `@tetherto/mdk-ui-foundation` adds `mdkFetchParsed`, which fails with `MdkParseError` when a body drifts from the
  contract, and `periodSearchParams`
- In the devkit, `ControlGroup` labels a set of toolbar controls, `SegmentedControl` is a row of buttons for one choice
  among a few, with `BitcoinUnitToggle` its BTC / Sats preset, `EmptyState` takes an `action` and a `layout`,
  `ChartContainer` an `error` and a `highlightedValue.label`, and bar charts a `yUnitPlacement` and
  `showDataLabels="auto"`; `Button`'s `ghost` variant gets its own styles; and `ExpandIcon` and `CollapseIcon` join the
  icons. `SingleStatCard` takes `variant="flat"`, `Tag` any CSS color as its `color`, and `PeriodControl` `children` for
  the page's own controls. In `buildBarChartData`, a series takes `fill: 'solid'`, a line takes `dashed` and `spanGaps`,
  and a `null` value leaves a gap in a bar series, or in a line with `spanGaps: false`. `scaleSeriesToUnit`, `hasContent`, `BITCOIN_UNIT_LIST`, `BITCOIN_UNIT_LABELS`, and
  `isBitcoinUnit` are new, and `UNITS` gains price units such as `$/BTC`, `$/MWh`, and `sats/vB`
- The shell template shows the build version in the user menu
- A custom shell can mount installed apps the way the shell template does, without copying its code. The
  `@tetherto/mdk-ui-foundation/app-page-paths` subpath (also in the package root) exports `APP_PAGES_BASE`,
  `APP_PAGES_ROUTE`, `buildAppPagePath`, `appNameAt`, `toRouterPath`, and `isAppIndexPath` for the `/app/<name>/…` routes,
  and the devkit exports `appPageSidebarItems`, an app's pages as sidebar entries, and `sidebarActiveId`, the entry the
  current URL selects
- `mdk create dashboard` run outside an MDK checkout copies the template from `MDK_DASHBOARD_TEMPLATE_DIR` when it is set,
  for working against a local template rather than the published one; inside a checkout it uses the checkout's template
- A scaffolded app ships `test` and `lint` scripts, and takes its `mdk-app.yaml` id from `--id`, which overrides the id
  `--org` derives
- A Worker's `config` in `mdk.yaml` resolves `${NAME}`, as `spec.gateway.config` and `spec.apps[].config` already did, so
  a device password can live in the project's `.env` rather than in `mdk.yaml`
- `formatChartDate` in the devkit takes an optional last argument, `timeZone`, an IANA name such as the site's, so chart
  labels and tooltips fall on the site's day rather than the browser's. Omitted, the date is written in the runtime's own
  timezone, as before; an unknown name throws a `RangeError`
- `RequireAuth` takes a `currentPath` to remember in place of the browser's own location, for a hash-routed shell whose
  route is in the hash. `SiteStatsBar` takes a `containerLabel` and `Workbench` a `unitNoun`, for a site that does not
  call its units containers
- `@tetherto/mdk-ui-foundation` adds `toCsvColumns`, CSV through a typed column spec, with `CsvColumn` and `csvNumber`
  for rounding a numeric field

## Changed

- An app's `config` in `mdk.yaml` is **deep-merged** over the defaults in its `mdk-app.yaml` rather than replacing them.
  Nested mappings merge key by key, so a site can change one setting and keep its siblings; anything else, arrays included,
  replaces the default whole. The Kernel client and the data directory stay the runtime's own and neither layer can replace
  them
- Every third-party runtime dependency in a backend package is pinned to an exact version, and the same version everywhere it
  appears. `npm run check:deps` enforces that, along with nothing undeclared and nothing unused, so a package installed from
  npm resolves what the monorepo's hoisting used to hide
- `@tetherto/mdk-cli` declares `"npm": ">=11 <12"` in `engines`, and `mdk status` checks the npm that runs in the project
  directory against it: an npm outside the range is flagged with the install command that fixes it and exits `4`, as an old
  Node does
- `mdk run`'s refusal of a `spec.rbac` that binds nobody says what `mdk rbac init` does, rather than only that the boot was
  refused
- The agent no longer offers its own app's routes as MCP tools
- A shutdown run by `onShutdown` exits with code `1`, rather than `0`, when a cleanup throws, and prints each failure to
  stderr, as it now does for a forced exit at `forceMs`. Under `getKernel({ handleSignals: true })` that includes a
  `kernel._cleanup` step that throws or a `stop()` that rejects, such as a chained Worker's
- A second `SIGINT` or `SIGTERM` during a shutdown no longer kills the process mid-cleanup: it is reported on stderr and the
  cleanups carry on, still bounded by `forceMs`
- `DataTable` sizes a column without `size` by its content and shares out spare width; `size` pins a column, and
  `minSize` is a floor. The table's `min-width` is the sum of those, so it scrolls sideways only when it must, and its
  scrollbar shows on hover in grey. Header and body cells use smaller, lighter type, and `Pagination`'s `showTotal`
  reads "Showing 1-20 of 247"
- MDK's own Worker contracts carry `contractVersion: "1"` and the schema's unit names, so the `unit` that
  `getCapabilities` returns changes: Avalon, Antspace, Bitdeer, and Seneca temperatures read `°C` (was `C`), Avalon
  `fan_speed` `rpm` (was `RPM`) and `efficiency` `J/TH` (was `W/TH`), ABB `reactive_power` `var` (was `VAR`), SATEC and
  Schneider `power_factor` `ratio`, and F2Pool `workers_online` `count` (both were empty). A dashboard that matches on unit
  strings needs the new ones. The unit vocabulary also accepts `H/s`, `BTC`, `var`, and `ratio`. Antspace's
  `setLiquidSupplyTemperature` rejects a value outside 0 to 100 °C with `ERR_PARAM_RANGE`
- The high-power-mode purple is lighter: `COLOR.PURPLE_HIGH` is `#A78BFA` (was `#8B5CF6`) and
  `--mdk-color-purple-high` is `167, 139, 250` (was `139, 92, 246`), so a
  purple `Indicator` and other text drawn on a tint of it meet WCAG AA contrast. A chart series that only wants a purple,
  with no power-mode meaning, takes `CHART_COLORS.VIOLET` instead

## Deprecated

- A device spec's `info` block (`config.devices[].info` in `mdk.yaml`). It is unchecked, the Kernel never sees it, and only
  aggregates read it, as an untyped `info.<key>`. The runtime logs a deprecation warning when any device carries one.
  Declare the same labels as device metadata (see "Device metadata, and a query over it" under Added) and read them as
  `metadata.<field>`. It still works, and may be removed in a later release under the versioning and deprecation policy

## Removed

- The root `overrides` block no longer pins `body-parser`, `brace-expansion`, `fast-uri`, `fastify`, `@fastify/static`,
  `@fastify/oauth2`, `glob`, `hono`, `@hono/node-server`, `hyperdht`, `ip-address`, `js-yaml`, `proxy-addr`, `qs`,
  `smol-toml`, `source-map-js`, `tar`, `@tootallnate/once` or `undici`. A package that uses one of them directly now
  declares the version it needs, which `check:deps` keeps honest. `fast-uri` resolves within its dependents' own
  ranges. `js-yaml` and `smol-toml` come from `markdownlint-cli` 0.50.1. `undici` is no longer installed, because
  `mdk-agent` now uses `ai` 7.0.186 and `@ai-sdk/openai-compatible` 3.0.97. Of the overrides that remain, `crypto-js` and
  `serialport` stand in for a package, and `katex` sets the version of a transitive dependency. A new one holds
  `run-con`'s `ini` at `^6.0.0`, whose code matches 7.0.0 but whose engines accept any Node 24, so a root install on
  Node below 24.15 no longer warns. Drop it once the root `engines.node` floor reaches `>=24.15`

## Fixed

- The power chart on the MVP site's Power & Sensors page shows data again: `/site/history?metric=power` reads each
  contract meter's `active_power` from its Worker's telemetry store, per meter, so a caller allowed only some meters still
  gets theirs
- `mdk status` no longer prints a 404 into the `mdk run` terminal on every probe. `mdk run` has the Gateway write a token
  to `.mdk/gateway/status-probe.token`, and a loopback probe that carries it stays out of the request log
- The MVP site's `npm start` stops with `ERR_DHT_PORT_IN_USE`, naming the port and the fix, when another process holds the
  private DHT bootstrap port, rather than leaving `dht-bootstrap` restarting in a loop
- `LineChart` builds its tooltip out of DOM nodes instead of an HTML string, closing a stored cross-site scripting hole.
  A dataset's `label`, the chart's `unit`, a `yTicksFormatter` result, `extraTooltipData` and `borderColor` were all
  interpolated into markup that was then assigned to `innerHTML` — and in a real deployment a label is a device,
  container or pool name read back from the fleet. Renaming a miner to `<img src=x onerror=…>` therefore ran script in
  the session of every operator who hovered the chart, which is a fleet-control session. Each value is now written with
  `textContent`, and `borderColor` is set through CSSOM so a value that is not a colour is discarded rather than closing
  the `style` attribute. `extraTooltipData` is shown as text: it is typed `string` and was never documented as markup, so
  a caller passing HTML now sees it escaped. `npm run check:html-sinks` keeps the sink from coming back
- `toCsv` and `downloadCsv` in `@tetherto/mdk-ui-foundation` no longer write a cell a spreadsheet runs as a formula
  (CSV injection, present in 0.14.0). An export carries device-reported text such as a serial or a name, so a device
  reporting `=cmd|…` put an executable cell in front of whoever opened the file. A string starting with `=`, `+`, `-`,
  `@`, a tab, or a carriage return is now written with a leading `'`, which a spreadsheet shows as plain text; numbers
  are written as they are, so they still sum
- `@tetherto/mdk-ui-agent` no longer fetches an image an answer asks for. `![](https://somewhere/x)` in markdown is an
  `<img src>`, and an `<img src>` is a GET the browser issues on its own before the operator has read a word. Everything in
  the model's context is attacker-reachable — a renamed miner, a pool response, a log line — so text injected into any of
  them can end an answer with an image whose URL carries whatever the model was just looking at, out of the operator's
  authenticated session to a server of someone else's choosing. No approval, no click, nothing in the transcript to see.
  The panel renders a placeholder naming the destination host instead, so the attempt is visible and following it is a
  deliberate click in a new tab with no referrer. Raw-HTML `<img>` was already ignored; the markdown form was not, and the
  test that read as covering it only ever exercised the first
- `@tetherto/mdk-ui-agent` stops a chat transcript outliving the session that produced it. History is persisted to
  `localStorage` because the Gateway keeps none, and it holds fleet data — device and container names, pool identifiers,
  the head of every tool result — but nothing cleared it: signing out left the whole transcript for whoever used the
  browser next. It is now dropped whenever the `authStore` token appears or disappears, which covers both a sign-out and
  the sign-in of a different operator on a workstation where no one signed out; the entry is removed rather than emptied,
  and other tabs follow — including when one of them wrote the key back in between, and without the union that stops two
  tabs overwriting each other handing the history straight back. A live turn goes with it: the half-written answer is
  dropped and its stream aborted, so an approval card proposing a device reboot cannot be left on screen for whoever signs
  in next. A token merely rotating, which a silent refresh does every few minutes, is not a change of operator and keeps
  the history, as does a gateway running without auth. `createConversationStore({ session })` points it at a host's own
  session model, `createConversationStore(…).destroy()` releases a store built per page, and
  `conversationStore.getState().reset()` clears it by hand
- `passwordAuth().signInWithPassword()` and `beginGatewayRedirect()` end the current session before starting a new one,
  rather than writing the new token over the old. Reaching the sign-in route while a token is still held is ordinary — it
  is not behind the auth guard — and overwriting made one operator replacing another indistinguishable from a token
  refresh to anything watching the store. Nothing that was correct before changes: the store passes through `null` on the
  way in instead of going straight from one token to the next
- A route's `summary` is escaped and flattened in the generated HTTP reference, so one carrying a pipe or a newline cannot
  shift or split its table row. Every path parameter is emitted `required: true`, which OpenAPI requires and the route table
  does not, so a declaration that passed the route-table check can no longer generate a document validators reject
- `routeTableToOpenApi` reads a route's `http.summary`, `http.description`, `http.tags` and `http.deprecated`, which the
  route-table schema accepts and the generator ignored: a route described only under `http` was reported as a declaration gap,
  and a deprecated route was generated as current. An explicit `schema` now wins over the `http` forms, matching the loader,
  so the reference no longer describes a request the Gateway does not enforce
- The MVP site example's overview keeps the devices a partly-permitted caller may read. The Kernel authorizes a
  Worker-scoped read against every device the Worker owns, so the overview's one read per Worker was refused and the
  Worker dropped; on that refusal the overview now reads the permitted devices one by one
- `mdk create dashboard --force` from a local template (the MDK checkout's, or `MDK_DASHBOARD_TEMPLATE_DIR`) restores the
  existing dashboard when the replacement fails, and refuses a template directory that has no `package.json` or does not
  exist, rather than removing the target first. The default GitHub fetch still writes over the target in place
- `mdk add worker` seeds `config.telemetryPollIntervalMs: 60000` on the `mdk.yaml` entry it writes when the package's
  contract declares no sweep interval. Without one from either place the Worker runtime opens no telemetry store, so the
  Worker was added in a state where `snapshot` and `aggregate` reads answered `ERR_TELEMETRY_STORE_DISABLED` and
  `pullSnapshot()` / `pullAggregate()` came back empty. A contract that sets its own interval is left to govern, not
  overridden, and the command reports what it seeded
- `mdk run` and `mdk validate worker <name>` warn about a Worker that will store no telemetry, rather than leaving it to
  be discovered by a `snapshot` or `aggregate` read that answers `ERR_TELEMETRY_STORE_DISABLED`. Such a Worker registers
  and reports healthy, so nothing used to point at the missing `telemetryPollIntervalMs`; this covers the entries
  `mdk add worker`'s seed cannot reach, written by hand or carried over from an older project.
  `telemetryPollIntervalMs: null` is a deliberate choice and is not warned about
- `mdk add worker` seeds `config.devices[].opts` from the package's own `smoke.config.js` instead of writing a generic
  `host`/`port`/`serial` placeholder. A plugin that needs more than an address — the Whatsminer Worker needs a
  `password`, the Modbus power meters a `unitId` — was added in a state where it threw `ERR_DEVICE_CONFIG_INVALID` on
  every telemetry channel, on every sweep, while the Worker still reported `READY` and `HEALTHY` with its full device
  count, and nothing in `mdk.yaml` said which keys were missing. A package with a bundled mock gets the example's values
  with the project's own mock port, so the entry runs as written; one without gets the same keys with `null` values,
  since the example's point at its mock. The example owns the key set, so a package that reads `address` is not handed a
  `host`. Reading it runs that one file of the package in a separate process with a deadline — install scripts still do
  not run — and `--no-seed-opts` skips it
- `mdk add worker --path <dir>` declares a Worker package already on disk, with the same validation, seeding and
  `mdk.yaml` entry as an installed one and without involving npm. Wiring in a local checkout previously meant writing
  the `spec.workers` entry by hand, which is where the device options were most often missed
- `mdk run` warns when a Worker's declared `config.devices[].opts` is missing options its package's `smoke.config.js`
  sets, covering the entries the seed above cannot reach. `mdk validate worker` does not carry this warning on purpose:
  reading the example config runs the package's own `setup()`, and checking a package must not be a way to execute it
- `mdk stop` no longer cuts a running `mdk remove app` short
- `passwordAuth().restore()` in `@tetherto/mdk-ui-foundation` no longer asks the Gateway for a refresh when the browser
  holds no token and has no session to renew: never signed in, signed out, or last refused with a 401. A first visit makes
  no request and logs no 401. A `localStorage` flag, `mdk:auth:session`, holds no secret, only whether a session may exist;
  where site data is blocked, `restore()` asks the Gateway as it did before
- `downloadText`, and so `downloadCsv` and `downloadJson`, revokes the file's object URL after the click has been
  handled rather than in the same task, which cancelled the download in Safari
- A `Button` with a `size` keeps its label inside its height: the block padding is dropped and the label no longer wraps,
  so a long one widens the button rather than spilling over its top and bottom edges
- The MCP server reports `@tetherto/mdk-mcp`'s own version to a connecting client rather than a fixed `1.0.0`
- `mdk whoami` fails with `ERR_CLI_SESSION_EXPIRED` and exits `1` once the session's refresh token has run out, as a
  command that calls the Kernel does, rather than still naming the signed-out user. An expired access token alone is not
  an error, since the next Kernel call renews it
- `DateRangePicker` fits a phone: under 640px its months stack and its modal takes the window's width, rather than the
  second month being cut off. A `Dialog`'s height cap is measured from `100svh` rather than `100vh`, so its bottom no
  longer sits under a phone browser's bars. `CurrencyToggler` wraps options that do not fit onto more lines, rather than
  running off a narrow card, as `SegmentedControl` does; `wrap={false}` keeps one fixed-height line

> For previous releases, see the [changelog archive](./docs/reference/changelog-archive/2026-archive.md)
