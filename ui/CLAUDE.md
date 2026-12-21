# CLAUDE.md

Guidance for Claude Code working in this repository. Detailed references
live under `docs/` — link inline where relevant.

## Commands

```bash
corepack enable && npm install
npm run build          # build all packages (required before first dev)
npm run dev            # watch all packages + catalog app
npm run test           # vitest, all packages
npm run lint           # oxlint, all packages
npm run typecheck      # tsc --noEmit, all packages
npm run fullcheck      # build + lint + typecheck + format + check:packaging + check:html-sinks + check:object-lookups + check:agent-ready + check:api-surface + test:coverage
npm run check:agent-ready --workspace @tetherto/mdk-react-devkit  # after devkit export changes
```

Repo-level agent surfaces (registry, manifests): read
[`AGENTS.md`](AGENTS.md) first. Human contributor workflow:
[`CONTRIBUTING.md`](../CONTRIBUTING.md). Strict export contract:
[`packages/react-devkit/AGENT_READY.md`](packages/react-devkit/AGENT_READY.md).

Granular per-package and per-area scripts (`build:ts`, `watch:scss`,
single-file test invocations, etc.) are listed in
[`docs/BUILD.md`](docs/BUILD.md).

## Architecture

npm workspaces monorepo on Turborepo, split so non-React adapters can be
added later without touching the core. Dependency flow:
`catalog → react-devkit → react-adapter → ui-foundation`. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full picture.

- **[`packages/ui-foundation`](./packages/ui-foundation/README.md)** (`@tetherto/mdk-ui-foundation`) — framework-agnostic
  headless layer: Zustand vanilla stores (`authStore`, `devicesStore`,
  `notificationStore`, `timezoneStore`), the TanStack `QueryClient`
  factory, auth providers, shared types. Pure TS, no React.
- **[`packages/react-adapter`](./packages/react-adapter/README.md)** (`@tetherto/mdk-react-adapter`) — React
  bindings: `<MdkProvider>`, store hooks (`useAuth`, `useDevices`,
  `useNotifications`, `useTimezone`), pass-through
  re-exports of `useQuery` / `useMutation`.
- **[`packages/react-devkit`](./packages/react-devkit/README.md)** (`@tetherto/mdk-react-devkit`) — React UI
  library. [`src/primitives/`](./packages/react-devkit/src/primitives/) exports generic primitives on Radix UI with BEM
  + SCSS tokens; [`src/domain/`](./packages/react-devkit/src/domain/) exports mining-domain components and
  hooks.
- **[`packages/ui-agent`](./packages/ui-agent/README.md)** (`@tetherto/mdk-ui-agent`) — the operator agent
  chat, as one drop-in (`<CoPilot />`). Talks to the agent app through the
  Gateway over SSE. Keeps its own layering inside the package — headless `core/`,
  `hooks/`, presentational `components/` — because the deliverable is a
  single injectable unit; it borrows `Button`, `Loader` and `createIcon`
  from the devkit and themes off `--mdk-color-*` tokens. Published to npm
  like the other three packages. `core/` is importable on its own (`./core`
  subpath, also re-exported from the package root) — reach for it instead
  of reimplementing SSE/transport/conversation-store logic elsewhere in
  the workspace.
- **[`apps/catalog`](./apps/catalog/README.md)** — Vite/React showcase wrapped in `<MdkProvider>`.

The TS packages ship pre-built `dist/` so consumers don't compile our
source. Run `npm run build` once on a fresh checkout. Build details in
[`docs/BUILD.md`](docs/BUILD.md).

### State management

State lives in `@tetherto/mdk-ui-foundation` as Zustand vanilla stores, consumed
from React via `@tetherto/mdk-react-adapter` hooks. Outside React, read
or write the stores directly via `store.getState()` / `store.setState()`.
**Do not add Redux, react-redux, or any alternative state library.**

### Data fetching

MDK ships no data hooks for specific endpoints. A UI reads the routes
an app serves with `useQuery` (re-exported by
`@tetherto/mdk-react-adapter`, on the client `<MdkProvider>` builds via
`createMdkQueryClient`), in small hooks of its own, and passes the result
to devkit components as props.

### Styling

- SCSS with design tokens; import shared mixins via
  `@use "@tetherto/mdk-react-devkit/styles" as *;`.
- Theme via CSS variables; no inline styles on components.
- BEM: block `mdk-<component>`, modifier `--<variant>-<value>`.
- CVA (`class-variance-authority`) for type-safe variant props.
- Cascade layers: stylesheet declares `@layer base, mdk, app;`. Tokens
  in `base`, component rules in `mdk`, consumer styles win without
  specificity hacks. See [`docs/STYLING.md`](docs/STYLING.md).
- **Register every new component `.scss` in a bundled entry index.** A
  component imports its own stylesheet from its `.tsx`
  (`import "./foo.scss"`), but the published package strips those imports
  from `dist/*.js` — so a stylesheet only ships if it is also
  `@forward`/`@use`-d from [`src/styles-domain.scss`](./packages/react-devkit/src/styles-domain.scss) (domain, via
  [`src/domain/styles/index.scss`](./packages/react-devkit/src/domain/styles/index.scss)) or [`src/styles.scss`](./packages/react-devkit/src/styles.scss) (primitives, via
  [`src/primitives/styles/index.scss`](./packages/react-devkit/src/primitives/styles/index.scss)). Miss it and the component compiles,
  passes tests, and renders **completely unstyled** in built consumers
  (the operator shell, not the catalog). `npm run build` runs
  `check:styles` ([`scripts/check-style-forwards.mjs`](./packages/react-devkit/scripts/check-style-forwards.mjs)) to fail fast on any
  unregistered stylesheet — do not bypass it; add the `@forward` line.

### Separation of concerns (load-bearing rule)

This is the rule that organizes everything else — break it and the layers collapse.

- **Components render data; nothing else.** No data fetching, no
  business rules, no unit conversion, no telemetry shaping inside JSX or
  component files. Accept already-shaped props, return markup.
- **Hooks connect data to components.** The app's own hooks wrap its
  Gateway routes with `useQuery` and own the unit conversion,
  formatting, and "latest sample" derivation in `select` — they return
  chart-ready / table-ready / card-ready payloads.
- **Pages are thin glue.** A dashboard page reads hooks and passes their
  output straight to components. If you see a `useMemo` in a page that
  divides by 1e6 or builds a `datasets` array, that logic belongs in a
  hook.
- **Shared state lives in `@tetherto/mdk-ui-foundation`.** Zustand
  stores, auth, the query client, token utilities, type contracts. The
  adapter and devkit consume them but never reimplement them.
- **No tag / aggregate-field strings leak past the data layer.** Page
  files must never reference `t-miner`, `t-powermeter`, `power_w_sum_aggr`,
  `site_power_w`, etc. Those belong in the app's controller or the hook's
  `select`.

**Red flag — stop and refactor (or file techdebt):**

- A component that calls `useQuery` or `fetch` directly.
- A page that does unit conversions, formatter functions, or builds
  `LineChartCardData` / table rows inline.
- A "fat" domain component that embeds telemetry shaping (the
  retired `ConsumptionLineChart` / `HashRateLineChart` are the
  canonical anti-examples — use `<LineChartCard>` fed by a hook
  instead).
- A hook that returns raw backend entries when its callers all need
  the same derived shape — push the shaping into the hook.

When you spot a fresh pattern violation you can't fix in the current
change, file a GitHub issue labeled `techdebt` (the file + why it
violates) — see [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md#tracking-tech-debt).

### Component patterns

- Radix UI primitives as unstyled base; wrap with `forwardRef`.
- Forms: React Hook Form + Zod.
- Tables: TanStack React Table.
- Charts: Chart.js / react-chartjs-2; `lightweight-charts` for financial.
- Dashboard line charts: `<LineChartCard>` from
  `@tetherto/mdk-react-devkit` is the canonical primitive — pure
  presentation. The app's hook builds the `ChartCardData` payload.

### Testing

- Vitest + `@testing-library/react` + `happy-dom` / `jsdom`.
- `@tetherto/mdk-react-devkit` runs three Vitest projects: `node`
  (pure logic), `primitives-dom` (primitives components), `domain-dom`
  (heavier React/DOM mocks).
- Tests interact with the **real** Zustand singletons from
  `@tetherto/mdk-ui-foundation` — use `vi.spyOn` on store actions and
  `getState().reset()` in `beforeEach`. Do **not** mock `react-redux`
  or reintroduce a Provider.
- Test utilities are exported from each package's `src/test-utils/` (e.g. [`packages/react-devkit/src/test-utils/`](packages/react-devkit/src/test-utils/index.ts)).
- Coverage thresholds and exclusions: [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md#coverage).

### TypeScript

Strict mode (`strict`, `noUncheckedIndexedAccess`, `noImplicitAny`),
target ES2022, ESM-only. All packages extend [`tsconfig.base.json`](./tsconfig.base.json).

### Code style

Formatting is owned by Prettier (`.prettierrc`); oxlint
([`.oxlintrc.json`](./.oxlintrc.json)) runs lint rules only, so the two never
fight. Prettier enforces: **single quotes** (double in JSX), **no semicolons**,
2-space indent, 100-char width, trailing commas. Husky + lint-staged run
`oxlint --fix` then `prettier --write` on staged files. Suppress a rule inline
with `// oxlint-disable-next-line <rule> -- <reason>`.

### Never index a plain object with a key you did not choose

A tool name comes from an MCP server, an argument name from the model, a
miner or tag name from the fleet. `obj[key]` on a plain object walks
`Object.prototype`, where `constructor`, `toString`, `valueOf` and
`__proto__` all resolve — truthy, so `??` and `||` never reach the
default. Guard the read with `Object.hasOwn(obj, key)`, or build the
object with `Object.create(null)`. `npm run check:object-lookups` fails
CI on a new one; the lookups that predate it are baselined in
[`scripts/object-lookup-baseline.json`](./scripts/object-lookup-baseline.json)
as debt. Tests for a fix must use the real trigger values, not a generic
unusual name. See [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md#never-index-a-plain-object-with-a-key-you-did-not-choose).

### Commits

[Conventional Commits](https://www.conventionalcommits.org/):
`<type>(<scope>): <subject>`. Types: `feat`, `fix`, `docs`, `style`,
`refactor`, `test`, `chore`. Example:
`feat(react-devkit): add MinerCard component`.

## Catalog app conventions ([`apps/catalog`](./apps/catalog/README.md))

Wrapped in `<MdkProvider>` at the root; each route maps to a page or
example.

**Navigation** — Add routes to both [`src/constants/navigation.tsx`](./apps/catalog/src/constants/navigation.tsx)
(under `Guides`, `Core`, or `Foundation`) and [`src/router.tsx`](./apps/catalog/src/router.tsx). Nav
labels must match page titles exactly.

**Page headers** — Every routed page opens with `<DemoPageHeader>`
from [`src/components/demo-page-header.tsx`](./apps/catalog/src/components/demo-page-header.tsx). Do **not** use raw `<h1>`,
`<h2>`, or `<Typography variant="heading1/2">` as the page title.

**Sub-sections** — Use `<DemoBlock>` from [`src/components/demo-block.tsx`](./apps/catalog/src/components/demo-block.tsx)
for variant demos within a page (renders `heading3` + card wrapper).

**No inline styles** — Use existing `demo-section__*` utility classes
in [`App.scss`](./apps/catalog/src/App.scss) or add new BEM modifiers there. The Theming demo is the
only exception (sets `--mdk-*` CSS variables on a preview region).

**Toasts, not alerts** — Use `useDemoToast` from
[`src/utils/use-demo-toast.tsx`](./apps/catalog/src/utils/use-demo-toast.tsx) instead of `alert()` / `window.alert()`.

**Seeding store state** — Demos that drive a component reading from a
shared Zustand store should seed the singleton from `useEffect` and
reset it on unmount. Prefer scenario selectors over side-by-side blocks
since stores are global.

## Adding dependencies

```bash
npm install <pkg> --workspace @tetherto/mdk-react-devkit    # to a package
npm install -D <pkg> --workspace @tetherto/mdk-ui-foundation      # dev dep
npm install -w <pkg>                                        # to workspace root
```

Check [`package.json`](./package.json) workspaces/overrides before adding deps — versions
are centrally managed.

**A shared library goes in `peerDependencies`, not `dependencies`.** That means
any `@tetherto/mdk-*` UI package, plus `zustand` and `@tanstack/react-query`;
only the package that owns the singleton keeps it as a plain dependency
(`zustand` and `@tanstack/query-core` in ui-foundation). Add a matching
`devDependencies` entry with the same range so the workspace still builds and
tests against it. These packages hold state at module scope — `authStore`, the
registry `mdkFetch` reads, `MdkContext`, `QueryClientProvider`'s context — and
a second copy splits it with nothing thrown, so the failure arrives as a
session that is signed in on one side and not the other. `npm run check:peers`
(part of `check:packaging`) fails the build if one reappears under
`dependencies`.
