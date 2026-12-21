# Build system, scripts, and watch mode

The MDK UI monorepo compiles TypeScript and SCSS across three packages (`mdk-ui-foundation`, `mdk-react-adapter`,
`mdk-react-devkit`) and a catalog app. Turborepo orchestrates the dependency order and caches
outputs; Vite handles SCSS compilation for the devkit.

This guide covers the full pipeline — configuration files, every script, and watch mode.

## Quickstart

```bash
corepack enable    # if not already enabled
npm install
npm run build      # required at least once on a fresh clone
npm run dev        # watch everything and start the catalog app
```

## Stack

- **Monorepo tool**: Turborepo
- **Package manager**: npm 11 workspaces [(< 12)](../../docs/reference/setup/environment.md#why-npm-stays-below-12); no pnpm, no yarn
- **Build tools**:
  - TypeScript compiler (`tsc`) for `.ts/.tsx`. All three TypeScript
    packages are **pre-built** — `tsc` emits ESM JS + `.d.ts`
    declarations under `dist/` and every `exports` map resolves there,
    so external npm consumers never compile our source
  - Vite for SCSS compilation in `@tetherto/mdk-react-devkit`
  - A small custom PostCSS plugin
    ([`packages/react-devkit/postcss-mdk-layer.mjs`](../packages/react-devkit/postcss-mdk-layer.mjs)) that wraps top-level
    rules in `@layer mdk` and prepends `@layer base, mdk, app;`
  - [`packages/react-devkit/scripts/strip-style-imports.mjs`](../packages/react-devkit/scripts/strip-style-imports.mjs) — a small
    post-`tsc` step that removes side-effect `.scss` / `.css` imports
    from the emitted JS (styles are in the Vite-built `dist/styles.css` and
    `dist/styles-domain.css`, not in the TS output)

### Why Turborepo?

- Already in use, no new tools to learn
- Intelligent caching — builds are reused across runs
- Parallel execution of independent tasks
- Automatic dependency-graph ordering
- Simple configuration in a single [`turbo.json`](../turbo.json)

## Build pipeline

```
npm run build
   │
   ▼
Turborepo
   ├── @tetherto/mdk-ui-foundation           (build:ts: tsc → dist/ ESM + d.ts)
   ├── @tetherto/mdk-react-adapter     (build:ts: tsc → dist/ ESM + d.ts)
   ├── @tetherto/mdk-react-devkit      (build:ts: tsc → dist/ ESM + d.ts, then build:scss: vite → dist/styles.css + dist/styles-domain.css)
   └── apps/catalog                    (build: vite → dist/, consumes all packages from their dist/)
```

When you run a full build, Turborepo will:

1. Build `@tetherto/mdk-ui-foundation` first (no workspace deps).
2. Build `@tetherto/mdk-react-adapter` after the core (depends on it).
3. Build `@tetherto/mdk-react-devkit` after its workspace deps complete.
4. Build [`apps/catalog`](../apps/catalog/README.md) last.

Every TypeScript package ships a pre-built `dist/`. The devkit's SCSS is compiled into two layer-wrapped stylesheets: 
`dist/styles.css` (design tokens + core primitives) and `dist/styles-domain.css` (mining-domain components). 
The SCSS source files ([`_mixins.scss`](../packages/react-devkit/src/primitives/styles/_mixins.scss), [`_colors.scss`](../packages/react-devkit/src/primitives/styles/_colors.scss)) are also exposed as subpath exports for consumers authoring their own SCSS. 

> [!TIP]
> See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the package layering and [`STYLING.md`](STYLING.md) for 
> the cascade-layer details and the two-import pattern.

## Configuration files

### Root: [`turbo.json`](../turbo.json)

Defines the task graph used by every workspace:

```json
{
  "tasks": {
    "build":                       { "dependsOn": ["^build"],      "outputs": ["dist/**", ".next/**"] },
    "build:ts":                    { "dependsOn": ["^build:ts"],   "outputs": ["dist/**"] },
    "build:scss":                  { "dependsOn": ["^build:scss"], "outputs": ["dist/**"] },
    "build:stores":                { "dependsOn": ["build:ts"],    "outputs": ["dist/stores.json"] },
    "build:hooks":                 { "dependsOn": ["build:ts"],    "outputs": ["dist/hooks.json"] },
    "build:registry":              { "dependsOn": ["build:ts", "^build:stores", "^build:hooks"],
                                     "outputs": ["dist/registry.json"] },
    "dev":                         { "cache": false, "persistent": true },
    "lint":                        { "dependsOn": ["^build"] },
    "typecheck":                   { "dependsOn": ["^build"] },
    "test":                        { "dependsOn": ["^test"] },
    "test:coverage":               { "outputs": ["coverage/**"] },
    "clean":                       { "cache": false }
  }
}
```

### Per-package: `package.json` scripts

A typical pre-built package (`mdk-ui-foundation`, `mdk-react-adapter`):

```json
{
  "scripts": {
    "build": "npm run build:ts",
    "build:ts": "tsc -p tsconfig.build.json",
    "dev:ts": "tsc --watch"
  }
}
```

The devkit (pre-built TS + Vite-built CSS):

```json
{
  "scripts": {
    "build": "rimraf dist tsconfig.tsbuildinfo tsconfig.build.tsbuildinfo && npm run build:ts && npm run build:scss",
    "build:ts": "tsc -p tsconfig.build.json && node scripts/strip-style-imports.mjs dist",
    "build:scss": "vite build",
    "dev:ts": "tsc --watch",
    "dev:scss": "vite build --watch"
  }
}
```

### Per-package: `vite.config.js`

CSS-only packages.

The devkit vite config registers `postcssMdkLayer()` so every emitted CSS
file declares `@layer base, mdk, app;` and wraps unlayered rules in
`@layer mdk`:

```js
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import mdkLayer from "./postcss-mdk-layer.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => ({
  publicDir: false,
  build: {
    lib: {
      // Two entry points produce two separate CSS outputs.
      entry: {
        styles: resolve(__dirname, "src/styles.scss"),
        "styles-domain": resolve(__dirname, "src/styles-domain.scss"),
      },
      formats: ["es"],
    },
    outDir: resolve(__dirname, "dist"),
    emptyOutDir: false,
    cssCodeSplit: true, // required to keep the two CSS outputs separate
    sourcemap: mode === "development",
    rollupOptions: {
      output: {
        assetFileNames: "[name].css", // → styles.css / styles-domain.css
      },
    },
  },
  css: {
    postcss: { plugins: [mdkLayer()] },
    preprocessorOptions: {
      scss: { api: "modern-compiler", silenceDeprecations: ["import"] },
    },
  },
}))
```

## Root scripts

All root scripts proxy to Turborepo, which fans out across workspaces.

| Script                 | What it does                                            |
| ---------------------- | ------------------------------------------------------- |
| `npm run build`        | Build every workspace (`turbo build`)                   |
| `npm run build:ts`     | TypeScript-only build (`turbo build:ts`)                |
| `npm run build:scss`   | SCSS-only build (`turbo build:scss`)                    |
| `npm run build:catalog`| Production build of [`apps/catalog`](../apps/catalog/README.md) with `/mdk` base path |
| `npm run dev`          | Watch every workspace + start the catalog app           |
| `npm run dev:catalog`  | Start [`apps/catalog`](../apps/catalog/README.md) only (HMR)                         |
| `npm run dev:packages` | Watch every workspace except the catalog app            |
| `npm run watch`        | Alias for `dev`                                         |
| `npm run watch:ts`     | Watch only TypeScript across workspaces                 |
| `npm run watch:scss`   | Watch only SCSS across workspaces                       |
| `npm run preview:catalog` | Preview the catalog app's production build           |
| `npm run lint`         | `oxlint` across workspaces                              |
| `npm run lint:fix`     | `oxlint` with `--fix`                                   |
| `npm run format`       | `oxlint --fix` (Prettier formats on commit)             |
| `npm run typecheck`    | `tsc --noEmit` across workspaces                        |
| `npm run test`         | Vitest once across workspaces                           |
| `npm run test:watch`   | Vitest in watch mode                                    |
| `npm run test:coverage`| Vitest with coverage (writes to `coverage/`)            |
| `npm run check`        | `turbo check` (lint + format + typecheck)               |
| `npm run fullcheck`    | `build` + `lint` + `typecheck` + `format` + `check:packaging` + `check:html-sinks` + `check:object-lookups` + `check:agent-ready` + `check:api-surface` + coverage (see [`AGENT_FIRST.md`](./AGENT_FIRST.md#gate-1-checkagent-ready)) |
| `npm run size`         | Bundle-size report via [`scripts/bundle-size.mjs`](../scripts/bundle-size.mjs)        |
| `npm run size:consumer`| Tree-shake check — simulates a consumer bundle to catch accidental side-effect imports ([`scripts/treeshake-check.mjs`](../scripts/treeshake-check.mjs)) |
| `npm run size:check`   | Full size audit: `build` + `size` + `size:consumer`     |
| `npm run clean`        | Remove `dist/` and `node_modules/` across workspaces    |

> **The `mdk-ui-shell` template is a runnable app.** It lives at
> [`examples/mdk-ui-shell-template/`](../../examples/mdk-ui-shell-template/README.md) and is both the CLI's scaffolding source and a real
> Vite app you can run in place — no regeneration step:
>
> ```bash
> npm run build                                    # build the MDK packages (once)
> cd examples/mdk-ui-shell-template && npm install && npm run dev
> ```
>
> [`mdk create dashboard`](../../docs/reference/command-line/cli.md#mdk-create-dashboard-name) reads that same
> directory and fills in the app-specific gaps (package name, dependency
> protocol, `.gitignore`), so editing the example is editing the template.

## Per-package scripts

Every workspace exposes the same script names where applicable, so the
Turborepo fan-out is uniform.

### `@tetherto/mdk-ui-foundation`

Framework-agnostic state + utilities. Pre-built to JS + d.ts.

```bash
npm run --workspace @tetherto/mdk-ui-foundation build      # tsc → dist/
npm run --workspace @tetherto/mdk-ui-foundation dev:ts     # tsc --watch
npm run --workspace @tetherto/mdk-ui-foundation typecheck  # tsc --noEmit
npm run --workspace @tetherto/mdk-ui-foundation test       # vitest run
```

### `@tetherto/mdk-react-adapter`

React bindings for `mdk-ui-foundation`. Pre-built to ESM JS + `.d.ts` under
`dist/`; the package `exports` map resolves there.

```bash
npm run --workspace @tetherto/mdk-react-adapter build
npm run --workspace @tetherto/mdk-react-adapter dev:ts
npm run --workspace @tetherto/mdk-react-adapter typecheck
npm run --workspace @tetherto/mdk-react-adapter test
```

### `@tetherto/mdk-react-devkit`

Generic UI primitives ([`src/primitives`](../packages/react-devkit/src/primitives/)) + mining-domain components
([`src/domain`](../packages/react-devkit/src/domain/)). Pre-built to ESM JS + `.d.ts` under `dist/` (with a
post-`tsc` step that strips side-effect SCSS imports) plus two Vite-built
stylesheets: `dist/styles.css` and `dist/styles-domain.css`.

```bash
npm run --workspace @tetherto/mdk-react-devkit build       # tsc → dist/ + strip-style-imports + vite → dist/styles.css + dist/styles-domain.css
npm run --workspace @tetherto/mdk-react-devkit build:ts    # tsc + strip-style-imports
npm run --workspace @tetherto/mdk-react-devkit build:scss  # vite build → dist/styles.css + dist/styles-domain.css
npm run --workspace @tetherto/mdk-react-devkit dev         # concurrent tsc + vite watch
npm run --workspace @tetherto/mdk-react-devkit dev:ts      # tsc --watch
npm run --workspace @tetherto/mdk-react-devkit dev:scss    # vite build --watch
npm run --workspace @tetherto/mdk-react-devkit test
```

### [`apps/catalog`](../apps/catalog/README.md) (`@tetherto/mdk-catalog-ui`)

```bash
npm run --workspace @tetherto/mdk-catalog-ui dev        # Vite dev server
npm run --workspace @tetherto/mdk-catalog-ui build      # Production build
npm run --workspace @tetherto/mdk-catalog-ui preview    # Preview built site
```

## Concurrent watch mode (devkit)

The devkit's `dev` script runs `tsc --watch` and `vite build --watch`
through `concurrently` so both layers stay live:

```jsonc
{ "dev": "concurrently -n ts,scss -c cyan,magenta \"npm run dev:ts\" \"npm run dev:scss\"" }
```

Output looks like:

```
[ts]   Found 0 errors. Watching for file changes.
[scss] ✓ built in 235ms
```

## Filtering with Turborepo directly

```bash
turbo build --filter=@tetherto/mdk-ui-foundation         # only the core
turbo build --filter=@tetherto/mdk-ui-foundation...      # core + everything that depends on it
turbo build --filter=!@tetherto/mdk-catalog-ui     # everything except the catalog app
turbo dev   --filter=@tetherto/mdk-react-devkit    # watch only the devkit
```

### Cache behavior

```bash
npm run build              # cold build
npm run build              # ~instant warm build (all cached)
npm run build -- --force   # ignore cache
npm run clean              # delete dist/ across all packages
```

## Dependency graph

```
@tetherto/mdk-ui-foundation              (built JS + d.ts)
  └── @tetherto/mdk-react-adapter  (built JS + d.ts)
        └── @tetherto/mdk-react-devkit     (built JS + d.ts + CSS)
              └── @tetherto/mdk-catalog-ui
```

Turborepo guarantees the correct order and parallelizes independent
tasks:

- `mdk-ui-foundation` builds before `mdk-react-adapter`.
- `mdk-react-adapter` builds before `mdk-react-devkit`.
- The catalog build sees up-to-date `dist/` for every workspace
  dependency.

Outputs are cached between runs.

## Performance

| Scenario                  | Approx. time | Cache   |
| ------------------------- | ------------ | ------- |
| Cold build (first time)   | ~6–8s        | no      |
| Warm build, no changes    | ~0.1s        | yes     |
| Single-file source change | ~1–2s        | partial |
| `npm run test:coverage`   | dominated by Vitest, not Turborepo | — |

## Best practices

1. **Run from the root**: `npm run dev`, `npm run build`. Turborepo
   orders and caches dependencies correctly; per-package invocations are
   only useful when isolating a failure.
2. **Trust the cache**: Turborepo's cache is keyed off inputs. Never use
   `--force` unless you suspect cache corruption — the cache is normally
   correct.
3. **Run `npm run build` before `npm run dev` on a fresh clone** — the
   pre-built packages (`mdk-ui-foundation`, `mdk-react-adapter`) need their
   `dist/` populated before the devkit consumes them.
4. **Keep [`turbo.json`](../turbo.json) simple**; per-package nuance belongs in that
   package's own `package.json` scripts.
5. **Keep script names consistent** across workspaces (`build`,
   `build:ts`, `build:scss`, `dev`, `dev:ts`, `dev:scss`, `lint`,
   `test`, `typecheck`) so the root-level `turbo <script>` invocations
   work everywhere.
6. **Use `npm run fullcheck` before pushing** when in doubt — it runs
   build, lint, typecheck, format, and coverage in one shot.

## Troubleshooting

### SCSS not regenerating

```bash
npm run --workspace @tetherto/mdk-react-devkit build:scss
```

### TypeScript errors that look stale

```bash
npm run --workspace @tetherto/mdk-ui-foundation build
npm run --workspace @tetherto/mdk-react-adapter build
npm run typecheck
```

### Watch mode behaving oddly

```bash
pkill -f "tsc --watch" 2>/dev/null
pkill -f "vite"        2>/dev/null
npm run dev
```

### Isolating a build failure

```bash
npm run build --verbose                                 # verbose output
npm run --workspace @tetherto/mdk-react-devkit build    # per-package build
```

### Cache feels wrong

```bash
turbo clean
npm run clean
rm -rf node_modules
npm install
npm run build
```
