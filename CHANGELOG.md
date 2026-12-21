# Changelog: mdk-1.0.0

## v1.0.0

- The first stable line: the public API and its compatibility promise follow the release and deprecation policy in `docs/reference/releases.md`. The caret pins between
  MDK's own packages now read `^1.0.0`, which admits every `1.x`, where `^0.15.0` admitted only `0.15.x`.
- Gives an agent an identity of its own in the Kernel's write-command log: a service account rides beside the app's token as `account`, with the operator the agent
  reports as the approver, and the app alone is authorized
- Bounds a telemetry read: `telemetryTimeoutMs` limits one device's read and `telemetryConcurrency` lets a sweep read up to 64 devices at once, so one unreachable
  device no longer stalls a Worker's sweep or outlives the caller's deadline
- Adds **`mdk doctor`**, which checks a project's environment and the versions of its MDK dependencies, and `mdk doctor --security`, which fails on unsafe write and
  host settings
- Lets a Worker serve approval-gated writes itself: `config.writeActions` in `mdk.yaml` names the commands and the votes each needs
- Runs the agent's model itself by default: managed QVAC mode needs no separate `qvac serve`

## Breaking changes

> The [`1.0.0` migration guide](./docs/guides/upgrade/v1.md) gives the steps for the changes to code and configuration.

- The `mdk-agent` CLI starts the model itself (managed mode) unless given `--base-url` or `--mode external`, and managed mode needs `@qvac/cli` 0.20.0 installed next to
  the agent. `--mode managed` with `--base-url` exits 2, since managed mode would ignore the URL. With the QVAC provider, the default, `--mode` takes only `managed` or
  `external`; any other value exits 2, where it was accepted.
- `@tetherto/mdk-agent` no longer ships the `qvac-cache-reaper` binary, and `mdk-agent --eval` no longer takes `--reap-ttl`, `--reap-dir`, or `--no-reap`: `qvac serve`
  caps its KV cache at 4 GiB and evicts entries idle for 24 hours
- `mdk validate worker --smoke` fails with the new `ERR_SMOKE_NO_TEARDOWN` when `setup()` in the smoke config returns no `teardown()`, where it passed with a warning.
  Return `teardown` from `setup()`; a config that starts no mock passes plain device opts with `--smoke-config` and keeps the warning. The `mdk-worker` skill's
  `worker-smoke.mjs` applies the same rule.
- The `mdk-app-security` Skill's `scan-app.mjs` needs the sibling `mdk-app-rbac` Skill: without its `scripts/derive-permissions.mjs` the scan exits 2 with `ERR_ENV`,
  where it ran and noted the check it skipped. Install the whole `@tetherto/mdk-skill` suite. The scan now takes its write and admin methods from
  `derive-permissions.mjs`, so its findings can change: a call to `sendCommandBatch`, for example, now counts as a write.
- The Gateway and the MCP server forward a service account's token (an agent's) to an app only delegated to it (`auth.delegate`, new `accountToken()` in
  `@tetherto/mdk-app-runtime`), as they already did an operator's, and the Kernel accepts `envelope.account` only as a service account token delegated to the calling
  app. App code no longer holds a token it could replay at `/mcp` or the Gateway with the agent's roles. `auth.delegate` now accepts unbound service account tokens; a
  custom forwarder that sent the raw token as `account` gets `ERR_KERNEL_ACCOUNT_INVALID`. A 0.x Kernel's `auth.delegate` takes only user tokens, so in front of one a
  1.0 Gateway answers an agent's app calls with 401 `ERR_GATEWAY_ACCOUNT_REFUSED`, and a 1.0 MCP server fails the tool call with it: upgrade the Kernel, Gateway, MCP
  server, and app runtimes together.
- `action.query` reads at most `opts.limit` records per query (1000 by default and at most), where it read every record; keeps only `reverse` from `opts` and integer
  `gt`/`gte`/`lt`/`lte` from `filter`; and expands at most 200 distinct batches per request with `groupBatch` (`ERR_QUERY_GROUP_BATCH_TOO_MANY`, refused before any
  batch is read). Each expansion reads its whole batch, and one request reads at most 25,000 records across its queries and expansions (`ERR_QUERY_READ_BUDGET`). A
  query without `cursor` that stops at the default 1000 logs a Kernel warning, once per `type`. A query's `query` filters only the records read, so a page can come back
  empty while later ones match: send `cursor: true` (new, optional) to get `{ actions, next }`, where `next[type]` is the id to resume from with `filter.gt` (`lt` with
  `reverse`) even when nothing matched, or `null` at the end of the range. A request that names one `type` twice is refused (`ERR_QUERIES_TYPE_DUPLICATE`), where the
  last entry's answer silently replaced the others. `groupBatch` must be a boolean or the string `'true'` or `'false'` (`ERR_PAYLOAD_GROUP_BATCH_INVALID`), where any
  truthy value, `'false'` included, grouped.
- `mdk add app` prints the Kernel permissions an app requests before granting them, and refuses `policy: write`, `identities: write`, `actions: delegate`, `actions: vote`,
  `devices: write` across brands, or `workers: delete` on a wildcard of Workers (no `resourceNames`, or a name with `*`) unless confirmed in a terminal or given
  `--accept-permissions`
- `mdk rbac init` applies the same rule to each app in `spec.apps` it writes a role for: it prints the requested rules, and grants high-risk access only with the new
  `--accept-permissions` or a yes in a terminal. Without either it names each app and its high-risk rules and writes nothing to `mdk.yaml`, where it granted whatever
  `mdk-app.yaml` asked. `mdk onboard` asks before granting a catalog app such access. If `mdk.yaml` changes under a role while the prompt is open, `mdk add app` and
  `mdk rbac init` write nothing and ask you to re-run, rather than replace the edit with the role you reviewed.
- `createMcpServer()` with no authority and no `token` refuses to start (`ERR_MCP_AUTH_REQUIRED`) when it would expose a native `mcp-plugin.json` tool, read-only ones
  included, since the tool calls the Kernel with the server's own credential, which loopback does not protect from other accounts on the host. Pass a `token` (the
  `mvp-site` example now makes one in `.site-data/mcp/token`, and `.mcp.json.example` sends it from `MDK_SITE_MCP_TOKEN`), or `allowUnauthenticated: true` for a local
  test, which now logs the tools it leaves open. `mdk run mcp` is unchanged: it always has an authority.
- The Gateway checks `startGateway({ additionalRoutes })` when it has an authority: each route needs a bearer token, and a `spec.rbac` rule for its URL and the verb its
  method maps to, as an app route does, where it was mounted with no check. `/custom/report` is resource `route:custom/report`, so a rule for the Kernel's `devices` or
  `policy` never matches a route at `/devices` or `/policy`. Set `config.rbac: { resource?, verb?, resourceName? }` to name them, or `config.public: true` for a route
  that must answer without a token. Both checks run in a `preParsing` hook after the Host check and the rate limit and before the route's own; a checked route may not
  have its own `onRequest` hook, which would run before them. A route whose instance name comes from the body (`resourceName: { body }`) is checked at `preValidation`
  and may not have its own `preParsing` hook either. A malformed one, such a hook, or a `config.rbac.resource` that is a Kernel resource fails boot with
  `ERR_GATEWAY_ROUTE_INVALID`.
- The Gateway no longer serves an app whose route schema uses `pattern` or `patternProperties`, a `format` outside a safe list (`date-time`, `uuid`, `ipv4`, `hostname`, and other
  bounded checks; `email`, `uri`, and `regex` are out), or a `$ref` it cannot follow, since one slow vendor regular expression on the Gateway's event loop stalled every app. In a
  `response` schema, `pattern` and `format` count only inside `anyOf`, `oneOf`, or `if`/`then`/`else`; `patternProperties` counts everywhere. Only that app is left out: its
  routes answer `404`, the log names each route and place with `ERR_GATEWAY_ROUTE_SCHEMA_PATTERN`, the Gateway handle lists it in `status.refusedApps` (`{ name, error }`), and
  `mdk run` warns. The MCP server withholds its tools (`ERR_MCP_ROUTE_SCHEMA_PATTERN`), and `mdk validate app` and `mdk add app` fail it, naming each route and JSON path, all
  with the route-schema-safety helpers `@tetherto/mdk-app-runtime` now exports: `findRouteSchemaHazards()`, `findHttpSchemaHazards()`, `findUnsafeSchemaKeywords()`,
  `describeSchemaHazards()`, and `SAFE_FORMATS`. Check the format in the controller instead.
- The helpers in `@tetherto/mdk-kernel/testing` (`grantTestAdmin`, `grantTestToken`, `createTestAuth`, `mintToken`) run only under `NODE_ENV=test`, or with
  `MDK_ALLOW_TESTING=1` for a script outside a test runner, and throw `ERR_KERNEL_TESTING_DISABLED` otherwise, where they refused only `NODE_ENV=production` (still
  refused, opt-in or not, with `ERR_KERNEL_TESTING_IN_PRODUCTION`)
- The UI packages declare the libraries they share as `peerDependencies`, where they were `dependencies`: react-adapter, react-devkit, and ui-agent take the MDK UI packages below
  them as peers, react-adapter and ui-agent take `zustand`, and react-adapter takes `@tanstack/react-query`. **Install every MDK UI package your app imports, and `zustand` and
  `@tanstack/react-query` alongside them**: `npm install @tetherto/mdk-ui-foundation @tetherto/mdk-react-adapter @tetherto/mdk-react-devkit zustand @tanstack/react-query`. An app
  that already lists them needs no change. The dashboard `mdk create dashboard` scaffolds and the starter UI `mdk create app` writes list all but `zustand`, and npm installs a
  missing peer by itself; pnpm and Yarn PnP report it instead. These packages hold state at module scope (`authStore`, `MdkContext`, the query client), and a second copy splits
  it with nothing raised, so requests go out unauthenticated; as peers, the package manager reports the conflict instead.
- `AlarmSeverity` adds `'warning'`, for the bell's new warning cell. An `onSeverityClick` handler with an exhaustive `switch` over it stops compiling until it handles
  `'warning'`.
- `HeaderMinersBox` reads its counts differently, so the same props show different figures: `total` is what the site can hold, such as its container capacity, where it
  was every miner on site, `online` includes miners with only minor errors, `error` counts major errors, in orange, and `offline` counts asleep miners too. Check the
  numbers you pass against the new meaning of each prop.
- A `Sidebar` given no `overlay`, on a page with an `AppHeader`, leaves the page on a screen 1024px wide or narrower and becomes the menu the header's new menu button
  opens, where it stayed in the page as a rail. Pass `overlay={false}` to keep it in the page on every screen, or pass `overlay` yourself to run your own menu.
- The f2pool Worker refuses a device that sets `port` without `apiUrl` on a host that is not loopback, with `ERR_API_URL_INSECURE` naming the host, where it built a
  plain `http://<host>:<port>` URL and sent the API secret over it. Set `apiUrl` for a mock reached by a container service name or LAN address. Projects from
  `mdk onboard` use `127.0.0.1` and are not affected.

## Added

- A release and deprecation policy, in `docs/reference/releases.md`: what a version number promises and which interfaces are public; the release cadence and release
  candidates; which versions get fixes and for how long; the security-fix targets; and how an interface is deprecated and removed, with an `MDK-DEP-NNNN` ID on every
  marker and a deprecations register
- `npm run generate:catalog` also writes `backend/workers/docs/listed-workers.json`, the Workers the MDK site lists: only those whose contract was read, conforms to the
  schema, and passes the semantic checks of `mdk validate worker`, with absolute repository and contract links and the provider's display name. `catalog.json` and the
  Supported Workers page still list every Worker with its conformance; `catalog.json` also records each Worker's `semanticConformant` flag and a `semanticGaps` array.
- `mdk doctor` checks a project on disk without contacting the stack: the environment checks of `mdk status`, and that every `@tetherto/mdk-*` dependency is installed from the
  registry at a version in the MAJOR the CLI runs, and on `0.x` in its MINOR. It names each one that is not, exits 4 when an environment check fails and 1 when a dependency does,
  and with `--registry` also asks npm whether each installed version is published. A link into the MDK checkout the CLI runs from, into the clone under `~/.mdk/src` that
  `mdk onboard` installs catalog Workers from, or into the tree `MDK_WORKERS_SOURCE_DIR` names is a warning, and so is a link between workspaces inside one of those trees; any
  other path, link, or git source is an error. A catalog app that installs from its own repository, such as `@tetherto/mdk-app-agent`, versions independently, so its own version
  is not checked; the MDK packages it depends on still are.
- `mdk doctor --security` fails on a high command allowlisted at one vote, in an `allowlistActions` call or in a Worker's `config.writeActions` in `mdk.yaml`; an
  `ActionsService` without `validateWriteAction`; an agent tool that writes but is marked read-only; and a `host` of `0.0.0.0` or `::`. A Worker that serves writes from
  `config.writeActions` has no `validateWriteAction` to wire, so the validator check names it in a note rather than failing. `--security` runs in place of the other
  checks, needs no `mdk.yaml`, and exits 1 on a finding. A contract command with no `riskLevel` counts as high when its name contains `setupPools`, `reboot`, or
  `firmware`.
- A Worker serves approval-gated writes without a host-built `actions` service: `config.writeActions` in `mdk.yaml` `spec.workers[].config` names the commands it
  publishes that a write may stage, each with the approve votes it needs (1 to 10), such as `{ reboot: 2 }`. The runtime answers the Kernel's `write.calls.request`
  itself with the declared devices the push's query matches, by `id` or `metadata.<field>` and never by device config, and each approved call runs as an ordinary
  command; no `validateWriteAction` runs on them. A command the Worker does not publish, or votes outside that range, stops it starting with
  `ERR_WRITE_ACTIONS_INVALID`, and a host that also injects `opts.services` gets `ERR_WRITE_ACTIONS_WITH_SERVICES` and allowlists on its own `actions` service instead.
  `startServices` takes the same map as `services[].writeActions` and passes it to the process as `MDK_WORKER_WRITE_ACTIONS` (`ERR_MDK_WORKER_WRITE_ACTIONS_INVALID`
  when that is not a JSON object).
- A Worker contract command takes an optional `riskLevel`, `normal` or `high`, which `mdk doctor --security` reads
- `clientConfigFromProject(projectDir, { account })` in `@tetherto/mdk-core/lib/project-client` resolves to the `createMdkClient` config of a script that reads a stack
  started with `mdk run`: the Kernel key, the private-DHT settings under the client's names, a persistent caller key pair it publishes to the stack's trusted keys
  (resolving once the Kernel has had time to admit it), and the service account's credential. `{ stack }` reads a stack started with `mdk run --file`, and
  `dhtFromProject(projectDir, { stack })` takes the same option. A `stack` that is not a bare file name throws `ERR_MDK_STACK_NAME_INVALID`, a missing `projectDir`
  throws `ERR_MDK_PROJECT_DIR_REQUIRED`, and a caller key the Kernel ignores throws `ERR_MDK_CALLER_KEY_NOT_PUBLISHED`. The `@tetherto/mdk-core` root exports
  `clientConfigFromProject` too.
- The Kernel's write-command log names the agent behind a write and the operator who approved it. An agent's service-account token travels from `mdk run mcp` (or the
  Gateway, which forwards no approver) to the app runtime as `account`, and `req.mdk` sends it to the Kernel in the new envelope field `account`; the attempt entry then
  has the agent as `caller`, the app as `via`, and `approvedBy: { key, reportedBy }` with the approver the agent reported. On a command request the Kernel verifies the
  account (a current service account token delegated to the calling app and bound to no transport key, else `ERR_KERNEL_ACCOUNT_INVALID`) but authorizes the app alone:
  an agent needs no Kernel rule, never becomes a voter, and is never the `by` of `rbac.apply`. Entries for requests without an account are unchanged, and a component
  that predates the fields ignores them.
- `@tetherto/mdk-agent` takes `{ approved: true, by: '<operator>' }` as an approval answer and sends `by` with that one tool call as MCP request metadata,
  `_meta: { 'x-mdk-approval': { by } }`, which `mdk run mcp` forwards as `approvedBy` for a verified service account. An object answer approves only with `approved: true`. The
  agent app answers with the signed-in operator as `by` ([`approvals.js`](https://github.com/tetherto/mdk-app-agent/blob/main/lib/approvals.js)), so once it runs on
  `@tetherto/mdk-agent` 1.0.0 or later, a write approved in the agent panel names that operator. One approved with no sign-in, or at the `mdk-agent` CLI prompt, names none.
- `@tetherto/mdk-client` has `withContext({ actor } | { account, approvedBy? })`, of which `withActor(token)` is the `actor` form, and throws
  `ERR_KERNEL_ACCOUNT_INVALID` as a refusal. `withContext` throws `ERR_MDK_CLIENT_CONTEXT_INVALID` for a context that is not an object, an unknown field, `actor` with
  `account`, or `approvedBy` without `account`. A bad value throws `ERR_MDK_CLIENT_ACTOR_REQUIRED`, `ERR_MDK_CLIENT_ACCOUNT_INVALID`, or
  `ERR_MDK_CLIENT_APPROVED_BY_INVALID`. An approver is one line of at most 256 characters with no control characters (`APPROVER_MAX_LENGTH` and `isApprover` in
  `@tetherto/mdk-protocol/envelope`). `@tetherto/mdk-protocol` validates the envelope fields `account` and `approvedBy` (`ERR_ENVELOPE_ACCOUNT_INVALID`,
  `ERR_ENVELOPE_APPROVED_BY_INVALID`), and the app-runtime request takes optional `account` and `approvedBy` beside `actor`; a request with both `actor` and `account`
  answers 400.
- `telemetryTimeoutMs`, a Worker contract key that an operator overrides per instance in `mdk.yaml` `spec.workers[].config`, limits one live telemetry read of a device:
  its handlers in a `metrics` read together, or one channel. The default is 8000 ms; a collector sweep gives each device the longer of it and `telemetryPollIntervalMs`.
  A handler still pending then answers `ERR_DEVICE_TIMEOUT: <deviceId>` in each channel the read did not fill, and when no handler answered, the device's `health`
  channel reports `reachable: false`; a read where any handler answered keeps `reachable: true`. The F2Pool contract sets it to 120000, since its client spaces API
  calls 1 s apart.
- A telemetry handler is called with `{ signal }` after `params`, an `AbortSignal` that aborts when the runtime stops waiting for the call: at the time limit or on
  `stop()`. The F2Pool `transactions` channel reads it, so a sweep whose rows were dropped does not move the channel's cursor past them. On `WorkerRuntimeV2` give it a
  default, `(params, { signal } = {})`: `mdk validate worker --smoke` calls a handler with `params` alone.
- `telemetryConcurrency` is a Worker contract key that an operator overrides the same way. It lets a collector sweep and a Worker-scoped `metrics` read (no `deviceId`)
  read that many devices at once, at most 64. The default, 1, reads them one after another in the configured order. The Avalon contract sets 16, since each miner has
  its own address and connection. A Worker whose `telemetryConcurrency` or `telemetryTimeoutMs` is not an integer from 1 to 64 or from 1 to 2147483647 ms respectively
  does not start: it throws `ERR_TELEMETRY_CONCURRENCY_INVALID` or `ERR_TELEMETRY_TIMEOUT_INVALID`.
- The shell-template dashboard opens its sidebar as a menu on a phone or tablet. A menu button in the header opens it, the page behind it is `inert` while it is open,
  focus moves into the menu and returns to the button on close, and the closed menu is out of the tab order. It uses the new `AppHeader` `menu` prop.
- `@tetherto/mdk-react-adapter` adds the hooks `useDebouncedValue`, `usePageFor`, and `useSearchParamOption`
- `@tetherto/mdk-ui-foundation` adds `downloadFile`, `downloadBlob`, `downloadCsvColumns`, `fileNameFromContentDisposition`, `fetchAllPages`, and the time-bucket
  helpers `bucketCount`, `bucketStarts`, and `recentBucketStarts`
- `useQueryView` takes `keepDataOnError`, which keeps the last good body ready when a later read fails, and `staleTime`, `retry`, and `refetchInterval: false`.
  `toQueryView` takes the same `keepDataOnError` through the exported `ToQueryViewOptions`. A ready `QueryView` has a new `stale` field, `true` when its data is
  placeholder data or kept through a failed read.
- `HeaderStatsBar` takes a `label` prop, `"Site statistics"` by default, and renders as a `role="group"` with that label. When its stats overflow, it fades the clipped
  edge and becomes a tab stop, so a keyboard user can scroll it.
- `Button` takes `asChild`, which renders its one child element, a router `Link` or an `<a>`, as the button. Disabled or loading, the link gets `aria-disabled` and
  `tabindex="-1"` and its clicks are blocked; `ref` and handlers are typed for `HTMLAnchorElement`. `SignInGoogleButtonProps` leaves `asChild` out.
- `ChartContainer` takes `titleSize` (`sm` by default, `md`, or `lg`), typed `ChartContainerTitleSize`. `BarChart` and `DoughnutChart` take `ariaLabel`, which gives the
  canvas `role="img"` and the label as its `aria-label`.
- `buildBarChartOptions` takes `yTicksPrecision`, the most decimals a value-axis tick may have; `0` keeps a count on whole numbers
- `@tetherto/mdk-react-devkit` adds `SuccessCircleIcon` and `UNITS.USD_K_PER_BTC` (`$k/BTC`)
- `AlarmsBellButton` takes a `warning` count and a `loading` flag. Each cell shows its severity and count on hover, and the critical count blinks while it is above 0,
  except under `prefers-reduced-motion`.
- `HeaderConsumptionBox` takes `level`, which colors the reading by its power band and flashes it in `critical`, and `alert`, which swaps in a flashing warning icon
  that shows the alert on hover or keyboard focus. `HeaderHashrateBox` takes `poolUnit`. The helpers `scaleHashrate`, `consumptionLevelOf`, and `poolInactiveOf` shape
  raw site figures for the header boxes.
- `HeaderMinersBox` and `HeaderHashrateBox` explain their counts and the pool's scope in tooltips that open on hover or keyboard focus
- `AppHeader` takes `menu` (`AppHeaderMenu`, `{ open, onToggle }`): on a screen 1024px wide or narrower the header leads with a menu button, a cross while the menu is
  open. With a `Sidebar` on the page it shows the button by itself and opens the sidebar as a full-width menu under the header, which a pick, Escape, or the cross
  closes. `usePhoneMenu()` (`PhoneMenu`) returns that menu's state, for an app that drives it itself.
- `LineChartCard` takes `fill` on a dataset, which draws it as a filled area, `isStale`, which keeps the last chart mounted and dims it under a loader, and `error`,
  which replaces the chart: a string shows as an `ErrorCard` titled "Could not load". `isLoading` wins over `error`, and both win over `isStale`.
- `DataTable` takes `manualSorting`, which keeps the rows in the order of `data` for a caller that sorts, such as a server-sorted page, `showRowChevron`, which ends
  each row with a chevron when `onRowClick` is set, and `autoResetPageIndex`, which set to `false` keeps the reader on their page when `data` is replaced on a timer.
  `manualSorting` and `showRowChevron` are off by default, and `autoResetPageIndex` is `true`.
- `LineChart` takes `chartStyle` (`LineChartStyle`), which sets the axis label font and color, the gridline and axis line colors, the scale margins, and an edge-to-edge
  plot, and `skipFinerTimeLabels`, which leaves the marks inside a day blank when `customDateFormat` has no time of day, so a range formatted by day no longer prints a
  date twice. `LineChartCard` passes both through `chartProps`, and its datasets take `borderWidth` and `fillOpacity`. Unset, every option keeps its default.
- `DataTable` takes `rowChevronColumnWidth` (50 by default), and its stylesheet reads `--mdk-table-*` custom properties for its margin and row chevron and for the
  padding and type of its header and cells. `Pagination` reads `--mdk-pagination-item-width` and `--mdk-pagination-item-height`, and `Tabs` reads
  `--mdk-tabs-content-margin-top`. Each falls back to its old value.
- `SelectClearItem` is a `Select` option that clears the selection, for an "All" entry: it takes no `value`, and picking it reports `''` through `onValueChange`
- `highlightedValue` on `ChartContainer` takes `align: 'start' | 'end'`, `'start'` by default. `DoughnutChart` takes `resetKey`, which shows every slice again when it
  changes. `MinersActivityChart` takes `withMaintenance`, which shows miners in maintenance in place of empty sockets.
- `MeterCard` shows one power meter as a panel, and `ConsumptionBreakdown` shows how a site's consumption splits between its meters, as a bar of shares over a table of
  each source's kW and share. `MeterCard` takes formatted values and `ConsumptionBreakdown` takes numbers, `powerKw` and `sharePct`, which it rounds to two decimals;
  neither does other arithmetic. Their parts are exported too: `ShareBar`, the bar on its own, and `ValueWithUnit`, a figure with its unit small beside it.
- `SocketGrid` and `Workbench` take `onSelectEmpty` and `isEmptySelected`: given `onSelectEmpty`, an empty socket is a button like a filled one, in the tab order and
  marked `aria-pressed`; without it, it stays a non-interactive tile. `SocketLegend` takes `stateLabels` to reword some or all of its states. `RackTable` reads
  `--mdk-rack-table-name-width` and `--mdk-rack-table-metric-width`, `Workbench` reads `--mdk-workbench-grid-height`, and `PowerAdjustmentPanel` reads
  `--mdk-power-panel-thumb-bg`, which `transparent` turns into a slider with no drawn handle. Each `MinersActivityChart` tile carries a
  `mdk-miners-activity-chart__tile--<status>` modifier that sets its color and tint.
- `@tetherto/mdk-core/lib/dht-bootstrap` exports `projectStateDir`, and `@tetherto/mdk-core/lib/local-discovery` exports `trustedKeyFileProblem` and
  `TRUSTED_KEYS_RESCAN_MS`
- `mdk add app` and `mdk onboard` say what a catalog app still needs that installing it cannot write, such as the reporting tool's `config/site.json` and
  `config/hardware-catalogue.json`. The note is keyed to the source the operator gave, never to the name the installed package claims, so a look-alike repository gets
  none.
- `npm run check:object-lookups`, run in `ui/`, fails CI's `lint-ui` job on a new `obj[key]` in UI package source whose key type is a bare `string` or `any`, since a
  key such as `constructor` or `__proto__` resolves on a plain object and `??` never reaches the default. Guard the read with `Object.hasOwn`, build the object with
  `Object.create(null)`, or type the key as a union of string literals. The lookups that predate the check are listed in `ui/scripts/object-lookup-baseline.json`, which
  only shrinks.
- `mdk onboard` offers the vendor-built Workers for Whatsminer, Antminer, SealMiner, and Ocean, and installs each from GitHub at the commit MDK tests against, as
  `mdk add worker github:<owner>/<repo>#<sha>` does. The ones that ship a mock get it switched on; Ocean has none, and onboard says to set its payout `accounts`
  ([`catalog.ts`](packages/cli/src/lib/catalog.ts)).
- `createMcpServer()` takes `logger` (`{ warn, error }`, by default `console.warn` and `console.error`) for its startup warnings and errors: withheld tools and apps,
  `allowUnauthenticated`, a missing `keyFile`. Any other value throws `ERR_MCP_LOGGER_INVALID`.
- Gives every scroller the MiningOS scrollbar, in the base layer under the components' own: 4px, a surface track and a
  primary orange thumb that only changes colour on hover, where it fell back to the browser's default bar
- `CoPilot`, `ChatUIEntry` and `CoPilotPanel` in `@tetherto/mdk-ui-agent` take an optional `suggestions` list: questions shown as buttons under the
  note in an empty transcript, each sent as the operator's own message when picked. They go once the transcript has a message, are disabled while
  the composer cannot send, and nothing renders for an empty list. The note is now centred by a new `.mdk-agent-messages__empty-state` wrapper;
  `.mdk-agent-messages__empty` keeps its colour and alignment ([`suggestions.tsx`](ui/packages/ui-agent/src/components/suggestions.tsx))

## Changed

- The `mvp-site` example's Gateway binds `127.0.0.1` instead of `0.0.0.0`. To reach it from another machine, set `gateway.host` in `config/site.deploy.json` to the
  host's address. An existing `config/site.deploy.json` is not changed.
- `@tetherto/mdk-agent` runs on `@qvac/ai-sdk-provider` 0.12.1 and, for managed mode, the `@qvac/cli` 0.20.0 its `peerDependencies` name. The optional peer is pinned to
  exactly `0.20.0`, where it was `^0.12.0`, so any other `@qvac/cli` version is a peer conflict. Managed mode serves `qwen3-4b` as QVAC's `QWEN3_4B_INST_Q4_K_M`, sets
  `tools: true`, and sets `threads` to the logical processors the process may use when that is fewer than the machine has. Each session sends its id as the
  `x-qvac-kv-cache-key` header, so `qvac serve` keeps one KV cache per conversation.
- `agent.waitReady({ onWarning })` reports what makes a QVAC model slow. In managed mode it warns when no GPU is visible to Vulkan or the Vulkan is older than 1.4 (read
  from `vulkaninfo --summary`). In either QVAC mode it warns when a generation is slower than `provider.minTokensPerSecond` (default `10`). The `mdk-agent` CLI prints
  them. Without a listener neither check runs.
- The `mdk-agent` CLI sends a QVAC server the key from `MDK_AGENT_API_KEY` or `--api-key`, which a shared inference machine requires
- `@tetherto/mdk-client` names the possible causes of a `CHANNEL_CLOSED`:
  `CHANNEL_CLOSED: channel closed: the Kernel is not running, is on another DHT, or does not admit the caller's key`
- A request that times out after an earlier request or sign-in of the same client failed reports that failure:
  `ERR_MDK_REQUEST_TIMEOUT: the last failed attempt ended with CHANNEL_CLOSED: ...`, with it as `cause`. `getStatus()` against a Kernel that refuses the caller's key now ends
  that way instead of with a bare `ERR_MDK_REQUEST_TIMEOUT`, and every `ERR_MDK_REQUEST_TIMEOUT` and `ERR_MDK_STATUS_TIMEOUT` carries its code as `err.code`.
- The Avalon Worker no longer depends on `@tetherto/svc-facs-tcp`; its CGMiner client is `lib/cgminer-rpc.js`
- The Supported Workers page names each provider the way the provider writes its name
- The `mdk-deployment` Skill is rewritten for the CLI lifecycle this line ships, and is vendor-neutral. Its new `scripts/preflight.mjs` checks a machine before the CLI
  is installed, read-only: it takes `--dir` and `--offline`, prints JSON, and exits 1 when a required check fails.
- `mdk add app @tetherto/mdk-app-agent` downloads the managed QVAC model (~2.5 GB) after installing the app, from the npm registry or `tetherto/mdk-app-agent` on
  GitHub, when the app's default provider is managed QVAC. `--no-model` skips it, and `mdk run` then fetches the model on start.
- `mdk validate worker --smoke` fails with `ERR_SMOKE_CONFIG_INVALID` when `setup()` in the smoke config returns no object, where it failed with a bare `TypeError`
- `mdk validate worker` enforces a contract schema's `maximum` and reports a value above it as `ERR_CONTRACT_MAXIMUM`
- Efficiency reads `W/TH/s`, not `W/TH`: `formatEfficiency` defaults to it, so `ContainerCard` and `RackTable` show it, and so does the `mvp-site` example's Miners
  column
- The Op Center components draw the Ops Center Lite design themselves, so an app no longer restyles them: `ContainerCard`, `RackTable`, the `tiles` variant of
  `MinersActivityChart`, `SocketGrid`, `Workbench`, `SocketLegend`, `PowerAdjustmentPanel`, `SidePanel`, and `ContainerDetailTabs` change their spacing, type, and
  rules. `RackTable` has fixed columns of 120px, 140px, 140px, and the rest, with 32px rows; `MinersActivityChart` tiles are 38px; the `high` and `mining-error` socket
  colors are the design's purple and orange. Shared primitives keep their look.
- `Sidebar` starts collapsed on a screen 1024px wide or narrower, whatever `defaultExpanded` says. A choice the operator saved still wins.
- `describeRequestError` answers an HTTP 501 with `This site does not offer <url> (HTTP 501).`, where it reported the route as not reachable
- `LineSeriesApi` is `ISeriesApi<'Line', Time> | ISeriesApi<'Area', Time>`, where it was the line type alone, since a dataset with `fill` is drawn as an area
- Deprecation warnings name their ID in the deprecations register: a device `info` block on a Worker prints ``[mdk] MDK-DEP-0006: the `info` block on a device of worker
  <id> is deprecated. …``, where it printed `[mdk-worker] DEPRECATED: …`, and `API_BASE_URL` prints `[mdk] MDK-DEP-0002: API_BASE_URL is deprecated. Use MDK_API_URL.`
- `Pagination` with `showTotal` groups thousands: `Showing 1,001-1,010 of 12,345`
- The documentation and shipped `.d.ts` of `checkPermission`, `useCheckPerm`, `useHasPerms`, and `useIsFeatureEditingEnabled` say they hide UI rather than authorize it:
  the `AuthConfig` they read is assembled in the browser, so anything running in the page can change the answer, and what a request may do is decided server-side.
  `PermissionCheck.write` tests **presence, not value**: `{ write: false }` answers `true` for a user who has write, and a check carrying `write` never reaches `cap` or
  `perm` ([`auth-utils.ts`](ui/packages/ui-foundation/src/utils/auth-utils.ts)).
- `ExportButton` has two full-height segments, the download icon with its label and the chevron, with 16px icons. Either opens the menu, which is as wide as the button,
  with `md` items, 6px below it.
- `Toast` draws a line icon in the variant's color, `SuccessCircleIcon`, `ErrorCircleIcon`, `WarningTriangleIcon`, or `InfoCircleIcon`, where it showed an emoji. The
  root carries `mdk_toast--<variant>`, and the close button draws `CloseIcon`.
- `Button`'s `link` and `tertiary` variants set `margin-block: auto`, so they center vertically in a flex row of taller controls
- `AlarmsBellButton` shows a 2×2 severity grid in place of the three-line badge: critical and high on top, and medium and warning below. Given any count, every cell
  shows, a missing one as `0`.
- `HeaderMinersBox` and `HeaderHashrateBox` lay their figures out in aligned grids
- On phones and tablets (1024px or less), `AppHeader` keeps its logo, leads with `start`, and moves the stats strip to a full-width row of its own, where the boxes
  scroll as cards. `ProfileMenu` opens under the trigger's row there, not under the stats.
- The next steps `mdk create` and `mdk add` print fit what is running: with a Kernel up, `mdk run worker <name>` beside it; with a Gateway up, a note that it answers
  404 for the new app until `mdk stop` and `mdk run`; and `mdk create dashboard` first only when the project has no dashboard.
- `mdk run app <name>` warns when `mdk.yaml` changed after the running Gateway started, since that Gateway answers 404 for an app it did not read at start
- `mdk run` prints `mdk user add <name> --admin` when the Kernel holds no users yet
- `mdk onboard` without a terminal, and `mdk onboard --help`, print how to set a project up with commands that take flags, for CI, a script, or a coding agent

## Security

- The agent panel's SSE reader caps an unterminated frame at `MAX_FRAME_CHARS` (1,000,000) and ends the turn with **`ERR_AGENT_STREAM_OVERFLOW`**, where a reply that
  never ended a frame grew the buffer until the tab ran out of memory. The cap counts only the unfinished tail after complete frames are drained, so a long answer never
  trips it ([`sse.ts`](ui/packages/ui-agent/src/core/sse.ts)).
- A device-addressed `forgetThings` overrides a caller-supplied `all`, which let a caller admitted for one device clear a Worker's whole persisted store
  ([`service-builtins.js`](backend/core/mdk-worker/lib/service-builtins.js))
- The agent panel stores saved chats under a key per login (`mdk-ui-agent:conversations:v1:<id>`), where one shared entry let a tab on an old session merge, overwrite,
  or blank another operator's transcripts; signing in removes every other conversations key. Chats saved before this release are dropped on the next sign-in, since
  their owner cannot be told ([`conversation-store.ts`](ui/packages/ui-agent/src/core/conversation-store.ts)).
- `@tetherto/mdk-ui-foundation` adds **`subscribeToSessionEpoch(listener)`**, which reports a login beginning or ending *in this tab* and returns an unsubscribe. Key
  per-session state on it: the login id in `localStorage` names the browser's latest login, not this tab's, and can attribute one operator's data to another
  ([`session-epoch.ts`](ui/packages/ui-foundation/src/auth/session-epoch.ts)).
- `RequireAuth` stores, and `consumeLastVisitedPath()` returns, only a same-origin path: `//host/x`, `/\host`, an absolute URL, or a path with control characters reads
  back as `null`, where any stored value went to the router, an open redirect for an app that assigns it to `location.href`
  ([`require-auth.tsx`](ui/packages/react-devkit/src/domain/components/auth/require-auth/require-auth.tsx))
- The dashboard `mdk create dashboard` scaffolds signs in with `passwordAuth()` in its `oauth` mode too, where it used `gatewayRedirectAuth()`: the access token stays
  in memory, never in `localStorage` or on the address bar, renewal uses the Gateway's refresh cookie, and sign-out posts `/auth/logout`. Your identity app must sign
  the user in to the Gateway on the way back and let it set the refresh cookie, rather than append `?authToken=` to the redirect. `gatewayRedirectAuth()` renewal logs
  once when the Gateway answers 400, naming `passwordAuth()` ([`auth.ts`](examples/mdk-ui-shell-template/src/auth.ts)).
- The MCP server refuses a native tool whose `handler` leaves its plugin dir: an absolute path, a `..` that climbs out, or a symlink to a file outside
  (`ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN`), where it loaded any file on disk the manifest named. It uses the checks app route tables get, `confinedHandlerPath()` for the
  path as written and `resolveConfinedHandler()` for where its symlinks lead, both from `@tetherto/mdk-app-runtime`.
- The app runtime (and so every app the Gateway serves) now follows symlinks before it checks a route `handler` or the app's `main`, and loads the file it checked: a
  handler that resolves outside the app package's real directory is refused with `ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN`, where only the path as written was checked. An app
  that reaches a handler through a symlink or a monorepo/workspace link pointing outside its package stops loading; move the file into the package, or link the whole
  package instead (`resolveConfinedHandler()` in `@tetherto/mdk-app-runtime`).
- `POST /auth/login` and `POST /auth/token` have their own rate limit, `authRateLimit`, in place of the Gateway's 300-a-minute `rateLimit`, which let one address try
  300 passwords a minute. It counts `max` (10 a minute by default) failed sign-ins per client address and account (the username, or the service account an assertion
  names); `maxPerAddress` (ten times `max`) requests of any outcome per address; and, on `/auth/login` only, `maxPerAccount` (five times `max`) failed sign-ins per
  username over all addresses. `/auth/token` has no account-wide count, and a successful sign-in never counts toward the per-account limits. `/auth/login` takes its
  failure slot before the issuer checks the password, so guesses sent at the same moment cannot pass the check together; `/auth/token` takes none, so agents sharing a
  service account can sign in at once. Failures from enough addresses keep a username out, except from an address that signed in with it in the last 24 hours. Those
  account-wide counts are never evicted while live; when they are full, a new username gets none until counts expire. The counts live in each Gateway process (at most
  100,000 keys; the per-client and per-address counts drop their oldest first), so several Gateways behind a load balancer multiply each per-account limit by their
  number. `authRateLimit: false` turns it off; it holds with `rateLimit: false`; a bad value fails boot with `ERR_GATEWAY_AUTH_RATE_LIMIT_INVALID`. With `trustProxy`
  off, the Gateway warns at boot that clients behind a proxy share the per-address budget.
- `mdk stop` no longer signals a process that only reuses the pid in a run lock. `mdk run` records its start time with the pid in `.mdk/run/<component>.pid`, and `mdk stop` sends
  `SIGTERM` only when the live process's start time matches; otherwise it removes and reports the stale lock, and `mdk run` takes it over. A lock an older CLI wrote holds the pid
  alone: its process is stopped only when it runs the `mdk` bin or a script inside `@tetherto/mdk-cli` and its working directory is this project (or under its `.mdk`, or its
  `--dir` or `-d` names it); otherwise it is named and left alone, exiting `1`. On Windows, where neither can be read, that is always the case: stop a running stack before
  upgrading the CLI there. The `<lock>.takeover` guard and the `mdk.yaml` edit lock are judged by start time too, so a reused pid no longer blocks `mdk run`, or `mdk remove app`
  for the 10-minute wait. All lock start times are read with one `ps` or PowerShell call per command, not one per lock, and a command waiting for the edit lock checks its holder
  again only when the lock file changes, its pid exits, or every 5 seconds, not on each 100 ms poll, so a long wait no longer launches thousands of `ps`, `lsof`, or PowerShell
  processes. `mdk add` and `mdk rbac init` now take the `mdk.yaml` edit lock as `mdk remove app` does (not while a permission prompt is open), and `mdk stop`, `mdk status`, and
  `mdk restart` no longer take its holder for a running stack.
- The Kernel's HRPC listener and the Worker runtime refuse a request over 4 MiB with `ERR_ENVELOPE_TOO_LARGE` before they parse it, where any size reached `JSON.parse`.
  The limit is `MAX_ENVELOPE_BYTES` in `@tetherto/mdk-protocol/envelope`; raise it with the Kernel's `hrpc.maxEnvelopeBytes` or the Worker's `maxEnvelopeBytes` (an
  integer from 1 KiB to 64 MiB, else `ERR_ENVELOPE_MAX_BYTES_INVALID`). The transport already caps a message at 16 MiB less one byte, so a limit above that changes
  nothing.
- Removing `rbac.password` from the `mvp-site` example's `config/site.deploy.json` gives every user still on the published `mdk-site-demo` a random password on the
  Kernel's next start, readable in `.site-data/credentials/users.json`. Only users created after the change got one, so the others kept signing in with `mdk-site-demo`
  ([`access.js`](examples/mvp-site/backend/access.js)).

## Removed

- `@tetherto/mdk-agent` no longer ships the `qvac-cache-reaper` binary, and `mdk-agent --eval` no longer takes `--reap-ttl`, `--reap-dir`, or `--no-reap` (see Breaking
  changes)

## Fixed

- A heat tile's position strip in `SocketGrid` gets its dark scrim, which never applied (`rgba()` of a hex color token), and `RackTable` drops the row hover fill it
  always meant to remove
- A running app, Gateway, or MCP server follows `mdk sa rotate`: each re-reads its credential file at every sign-in, where it read its key once at boot and failed until
  restarted. It keeps the last key, with a warning, when the file cannot be read, holds no valid key, or names another account. A `privateKey` in a Kernel client's
  `kernelCredential`, the Gateway's `gatewayCredential`, or the MCP server's `credential` may be a function returning the key.
- `getRolesFromAuthToken` reads the roles the legacy mining Gateway appends as `-roles:<role>:<role>`, where every real token parsed as no roles. As
  `gatewayRedirectAuth.refresh()` reissues the token from that list every 250 s, an operator lost every permission, and the shell template's `permissionsFromToken`
  offered nothing, four minutes after sign-in. A marker is now `roles` or `<id>-roles`; a segment that merely ends in the word (`user_roles`) still yields nothing
  ([`token-utils.ts`](ui/packages/ui-foundation/src/utils/token-utils.ts)).
- An app that cannot start no longer stops `mdk run`, where it took down the Kernel, every Worker, and every other app until `mdk remove app`. `mdk run` prints the app's error,
  boots the rest, and names it again under `Stack running.`; the Gateway answers `503` on its routes, and the supervisor retries until the app starts. `mdk run app <name>` still
  exits `1`.
- A key file left by an earlier run is removed when an app fails to start, so the Gateway answers `503` at once instead of dialing a runtime that is gone and waiting
  out `appTimeoutMs` for a `502`
- A live telemetry read of a device that does not answer (a powered-off miner, an address that drops every packet) now answers inside the caller's deadline with
  `ERR_DEVICE_TIMEOUT` or the Worker's own error in the payload, instead of failing at the client with `ERR_MDK_CLIENT_UNAVAILABLE: CHANNEL_DESTROYED: channel destroyed` after 10
  s. With `telemetryTimeoutMs` above about 9 s, the client can still give up first with `CHANNEL_DESTROYED`.
- One device that does not answer no longer stalls a Worker's telemetry sweep: the other devices' stored points stay current, and the device's own point says why it
  failed instead of `pullSnapshot` and `pullAggregate` serving its last good reading as current
- Every sweep stores a point for every configured device, `ERR_DEVICE_UNAVAILABLE` markers for one the runtime holds offline, so a store that kept a reading from an
  earlier run no longer serves it
- `WorkerRuntime.stop()` no longer waits for a device that does not answer: it abandons the telemetry calls in flight, which answer `ERR_WORKER_STOPPING`
- The Avalon Worker bounds the CGMiner TCP connect by the new device option `connectTimeout`, 2000 ms by default, and the whole request by `timeout`, where the connect
  waited for the operating system's timeout (75 s on macOS, about 2 min on Linux), and fails at once the requests queued behind one that got no connection or no answer.
  A command that waits for the miner's answer (`setLED`, `setupPools` with `pools`) to a miner that does not answer settles `FAILED` with `ERR_MINER_UNREACHABLE`
  instead of staying `EXECUTING` until the Kernel marks it `TIMEOUT`. A miner that closes the connection without a reply fails the request with `ERR_MINER_READ_FAILED`.
  `reboot` and `setPowerMode` do not wait for an answer and still settle `SUCCESS`.
- `mdk validate worker --smoke` and `mdk validate app --smoke` exit with their verdict once they have reported. A run no longer stays up when the package leaves
  something open: a mock whose `teardown()` is missing or ends in `ERR_SMOKE_TIMEOUT`, a socket, or a timer.
- Every device change runs inside the provisioning write queue, where `forgetThings` could interleave with a register and bring a device back, and two comment edits on
  one device could lose the first. `mutateThing(req, change)`, a public method of `DeviceProvisioningService` in `@tetherto/mdk-worker/kit`, keeps the read, the change,
  and the write in one turn; `CommentsService` takes it as the `mutateThing` option, and a host that builds a `CommentsService` without it keeps the race
  ([`provisioning.service.js`](backend/core/mdk-worker/lib/kit/services/provisioning.service.js)).
- A seed with no `id` is tracked by a key derived from its canonical content, so it resumes like any other, where a seed that never ran was written off with the batch
  for good; moving a property in `mdk.yaml` does not change the key. A store whose ledger recorded only that an anonymous seed ran, or a store with devices and no
  ledger, applies no seed without an `id`, since re-applying them would duplicate their devices ([`worker-infra.js`](backend/core/mdk-worker/lib/kit/worker-infra.js)).
- `resolveApiBaseUrl`, and so `MdkProvider`, reads the Gateway URL only from `MDK_API_URL` (or the deprecated `API_BASE_URL`) on `process.env`. Its `import.meta.env`
  reader, which never worked, is gone, so `VITE_MDK_API_URL` and `VITE_API_BASE_URL` are not read: a browser app passes its bundler variable as `apiBaseUrl`, as the
  shell template does ([`client.ts`](ui/packages/ui-foundation/src/query/client.ts)).
- An uncontrolled `Select` goes back to its placeholder when cleared through `allowClear`, where it showed the last value it held
- A miner or power mode, an MCP tool, or a model argument named like a built-in object key (`constructor`, `toString`) no longer crashes the power-mode timeline chart
  or the agent's approval card
- The Kernel deletes the authorization records (store `kernel-action-authz`) of a write action once it is canceled or voted down, where only an executed action's were
  deleted and the rest stayed for good. At start it deletes those of every action that has already ended, such as records a crash left.
- `callerKeyPair(dir)` gives two processes that create one caller identity at once the same key. The second process could fail with `EEXIST`, or with
  `ERR_CALLER_SEED_MALFORMED` if it read a half-written seed ([`local-discovery.js`](backend/core/mdk/lib/local-discovery.js)).
- `createAgent` closes the model process it started in managed mode when the MCP connection fails, where it left it running
  ([`agent.js`](backend/core/agent/src/agent.js))
- After an operator rejects a write, `@tetherto/mdk-agent` says it was not carried out and names the device, where it discarded that answer as naming an
  invented device and, after two more model calls, gave a vaguer one. A device ID is grounded when the operator named it or the agent sent it to a tool earlier in the
  same turn; model output and earlier turns still ground nothing ([`loop.js`](backend/core/agent/src/loop.js)).
- Re-running `mdk onboard` in a project no longer replaces its `mdk.yaml` on Enter: the overwrite prompt defaults to No. Answering Yes keeps the old file as
  `mdk.yaml.<UTC time>.bak`, so the Workers and bindings added since the first run (by `mdk create worker` or `mdk user add --admin`) can be copied back. The generated
  `.gitignore` ignores the backups ([`onboard.ts`](packages/cli/src/commands/onboard.ts), [`project.ts`](packages/cli/src/lib/project.ts)).
- `mdk onboard` installs the MDK repository's own Workers, such as Avalon, Antspace, and the power meters, from an installed CLI, where the install failed outside an
  MDK checkout. It clones the public `tetherto/mdk` at the CLI's release tag into `~/.mdk/src/mdk-v<version>`, which needs `git`, installs only the chosen Workers'
  dependencies there, and links each into the project with a relative `file:` dependency. The project `README.md` says how to restore the links if the project moves
  ([`worker-clone.ts`](packages/cli/src/lib/worker-clone.ts), [`onboard.ts`](packages/cli/src/commands/onboard.ts)).
- `mdk sa remove <agent>` prints `kernel removed` once the Kernel has deleted the account, where it printed `kernel registered`, and a note when the running Kernel had
  no such account ([`sa.ts`](packages/cli/src/commands/sa.ts), [`identity-kernel.ts`](packages/cli/src/lib/identity-kernel.ts))
- The READMEs that `@tetherto/mdk-cli`, `@tetherto/mdk-react-adapter`, `@tetherto/mdk-ui-agent`, and `@tetherto/mdk-ui-foundation` ship to npm link to the docs and
  sources at the release tag on GitHub, where their monorepo links were dead once installed, and the CLI's linked its own `./package.json` and `./README.md` where it
  meant the generated project's. Their packs now run `pack-links.mjs`, as react-devkit's does ([`package.json`](packages/cli/package.json)).
- `DropdownMenu` content and every card root set `font-family: var(--font-mono)`, so their text no longer falls back to a host's `body` font, serif included
- The `Toast` close button is announced as "Close"
- The header's stat divider and the sidebar's corner cut join as one 45° line, and the cut is drawn at the same weight as the lines it joins
- A Worker's mock (`npm run mock`) starts in a Worker installed on its own, such as one `mdk onboard` links from its clone, where it failed to load `yargs`. It reads
  its flags with `parseArgs` from `node:util` and takes `--help`.
- `mdk status`, and `-o json`, no longer count an app that never answered ready, such as one stopped by `ERR_CONFIG_MISSING`, as running: it shows `running: false`,
  and the stack's health is `degraded`.
- Resizing the window across the phone breakpoint snaps the `Sidebar` and the `AppHeader` line into the new layout,
  where the sidebar slid off screen, its width animated out to the phone menu's and the header line slid across
- The `mdk-validation-suite` Skill's dependency review accepts `OFL-1.1` on `@fontsource/*` and `@fontsource-variable/*`
  webfonts and lists them under a scoped exception, where it flagged them as outside the licence allowlist; `OFL-1.1` on
  any other package is still flagged. It also skips the empty entry npm writes for a `file:` override's link target,
  where it counted that entry as a package with an `UNKNOWN` licence
  ([`lib.mjs`](packages/mdk-skill/src/skills/mdk-validation-suite/scripts/lib.mjs))
- When a catalog Worker's `file:` link points into a clone under `~/.mdk/src` that does not exist on this machine, as on a fresh CI runner,
  `mdk doctor` says the clone is missing and gives the `git clone` and `npm install` commands that restore it, where it advised
  `npm install`, which could not help ([`doctor.ts`](packages/cli/src/lib/doctor.ts))

## Deprecated

| ID             | Interface                                                | Replacement                                                                                                       | Earliest removal |
| -------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------- |
| `MDK-DEP-0001` | Kernel store key `ork-capabilities`                      | `kernel-capabilities`, migrated automatically                                                                     | `2.0.0`          |
| `MDK-DEP-0007` | `gatewayRedirectAuth()` in `@tetherto/mdk-ui-foundation` | `passwordAuth()` with `restore()` on an MDK Gateway; none for the legacy mining Gateway, whose sign-in is retired | `2.0.0`          |

The deprecations register in `docs/reference/releases.md` tracks each one through to removal.

- This release migrates stored data, with nothing to do by hand. A Kernel that starts with `kernel-capabilities` empty copies every `ork-capabilities` entry into it and
  logs `[mdk] MDK-DEP-0001`: on the first start, and on any start that finds it empty, such as after every Worker was terminated. The copy never writes
  `ork-capabilities`, so reinstalling the previous release starts on the contracts from before the upgrade; a contract a Worker sent after the upgrade is missing until
  that Worker registers again.

> For previous releases, see the [changelog archive](./docs/reference/changelog-archive/2026-archive.md)
