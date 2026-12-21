# Styling `@tetherto/mdk-react-devkit`

This guide covers both halves of the styling story:

- **Theming** — the supported ways a consuming app customizes the look and
  feel of MDK components.
- **SCSS build setup** — the internal pipeline that authors SCSS and ships two
  layer-wrapped CSS files (`styles.css` and `styles-domain.css`).

For the overarching repository conventions (BEM naming, CVA variant props,
no inline styles), see the styling section of [`CLAUDE.md`](../CLAUDE.md) at the repo root.

## Theming model

The model is intentionally narrow:

1. Override design **tokens** (CSS custom properties) — the recommended way to
   reskin the entire devkit.
2. Override individual **component classes** — escape hatch for one-off
   tweaks, made safe by the cascade layer model.
3. Pass component-specific `className` / `classNames` props — for purely local
   adjustments that should not bleed into other instances.

## Cascade layers (`@layer`)

The compiled `dist/styles.css` declares the following layer order at the top:

```css
@layer base, mdk, app;
```

| Layer  | Contents                                                                               |
| ------ | -------------------------------------------------------------------------------------- |
| `base` | Resets, design tokens (`:root { --mdk-* … }`), font-face declarations, page scrollbars |
| `mdk`  | All component rules (`.mdk-button`, `.mdk-card`, …)                                    |
| `app`  | _Yours._ Anything you write that is **not** inside an `@layer`                         |

Because of the declared order, **any** style outside the `base` / `mdk` layers
wins against MDK component styles, regardless of selector specificity. This
means you don't need to use `!important` or specificity hacks to override the
devkit; you write CSS in your own stylesheet and it takes
precedence.

```css
/* Your app stylesheet, after importing the devkit styles. */
.mdk-button--variant-primary {
  background-color: rebeccapurple; /* wins over devkit's primary color */
}
```

If you also want to opt your own component styles into the cascade ordering
(recommended for design-system authors), wrap them in `@layer app`:

```css
@layer app {
  .my-card {
    /* … */
  }
}
```

> [!IMPORTANT]
> The browser ranks layers in the order a page first mentions them. If a stylesheet with `@layer app { … }` loads
> before the devkit's CSS, as one imported by a component the router pulls in does, `app` ranks below `base` and
> `mdk` and every devkit rule beats it. Declare the order before any other CSS: a stylesheet holding only
> `@layer base, mdk, app;`, imported first in your entry file, as the shell template's
> [`src/layers.css`](../../examples/mdk-ui-shell-template/src/layers.css) is.

### Scrollbars

Importing `styles.css` styles every scrollbar on the page, not only the devkit's: a 4px bar with a
`--mdk-color-surface` track and a `--mdk-color-primary` thumb, as MiningOS draws it. It is in `base`, so a
component that draws its own (the data table, the sidebar) keeps it, and so does your app: an unlayered (or
`@layer app`) rule takes any scroller back, the `::-webkit-scrollbar` pseudo-elements in Chrome, Edge and Safari
and `scrollbar-color` / `scrollbar-width` in Firefox. Firefox reads the colour from `:root`, so an app sets its own
there. In Chrome, setting `scrollbar-color` or `scrollbar-width` on an element also turns its `::-webkit-scrollbar`
styles off.

While an `AppHeader` or `Sidebar` is mounted, a thumb shows only while its element scrolls, and for a second after,
as in MiningOS: a page at rest shows no thumb, and the bar keeps its 4px so nothing moves. The shell puts
`mdk-scrollbar-auto-hide` on `<html>` and `mdk-scrolling` on the element being scrolled. A page without the shell
keeps the thumb visible. Under the shell, Firefox gets its colours per element, so an app's own Firefox colour goes on
`.mdk-scrolling` rather than `:root`.

## Design tokens

All design tokens are declared as CSS custom properties under `:root` inside
`@layer base`. The shared color and component tokens live in
[`packages/react-devkit/src/primitives/styles/_colors.scss`](../packages/react-devkit/src/primitives/styles/_colors.scss),
which is also exposed as a subpath import:

```scss
// Build-time consumers can @use the SCSS source:
@use "@tetherto/mdk-react-devkit/tokens.scss";
```

Layout tokens, the spacing scale and the control heights, live in
[`_layout.scss`](../packages/react-devkit/src/primitives/styles/_layout.scss). They ship as CSS custom
properties in `styles.css` only; the `tokens.scss` subpath does not include them, so
`--mdk-control-height`, which it does declare, resolves only once `styles.css` is loaded.

Overriding tokens in your app:

```css
/* app.css — imported after @tetherto/mdk-react-devkit/styles.css */
:root {
  --mdk-color-primary: #5b8cff;
  --mdk-color-primary-button-hover: #7fa3ff;
  --mdk-button-primary-text: #ffffff;
  --mdk-color-surface: #16181d;
}
```

You can also scope overrides to a region:

```css
.dashboard {
  --mdk-color-primary: #0ea5e9;
}
```

The most common knobs:

| Token                            | Purpose                              |
| -------------------------------- | ------------------------------------ |
| `--mdk-color-primary`            | Brand / accent color                |
| `--mdk-color-surface`            | Default surface background           |
| `--mdk-color-text-secondary`     | Body text on dark surfaces           |
| `--mdk-font-size`                | Default control font size            |
| `--mdk-shadow-md` / `-lg`        | Elevation tokens                     |
| `--mdk-button-primary-bg`        | Primary button background            |
| `--mdk-control-height` / `-bg` / `-border` | Shared height, background and border of filter-bar controls: Select, the date range button, CurrencyToggler, secondary Button. The height is the outer box: each control is `box-sizing: border-box` |
| `--mdk-control-height-lg` / `-md` / `-sm` | Control heights, outer box: 40, 34, 26px. Match one to line a custom control up with a `Select` of that size; `--mdk-control-height` is `-lg`. `Select` compiles its heights from the same values, so overriding these tokens does not resize it |
| `--mdk-spacing-xs` … `-2xl`      | Spacing scale: 4, 8, 12, 16, 24, 32px. Use it for gaps and padding instead of a literal |
| `--mdk-table-header-bg`          | Data table header background         |

See `_colors.scss` and `_layout.scss` for the full shared set. A few components declare
their own tokens at the top of their stylesheet, such as `--mdk-dialog-max-width`.
Every variable prefixed with `--mdk-` is part of the public theming surface.

## Per-component class overrides

Every component renders a stable, BEM-style root class (`mdk-<component>`)
and uses modifier classes for variants and sizes (`mdk-button--variant-primary`,
`mdk-card--clickable`, …). These class names are part of the public API and are not
renamed without a major version bump.

```css
@layer app {
  .mdk-card {
    border-color: rgba(255, 255, 255, 0.2);
  }

  .mdk-data-table__row--selected {
    background: var(--accent-soft);
  }
}
```

## Component `className` prop

Every devkit component accepts a `className` prop on its root element. Use
this for purely local adjustments that should not leak elsewhere:

```tsx
<Button className="primary-cta">Save changes</Button>
```

```css
@layer app {
  .primary-cta {
    width: 100%;
    letter-spacing: 0.05em;
  }
}
```

For components with multiple stylable slots (data tables, dialogs, sidebars),
a `classNames` slot map is the planned next step. Until then, target slot
classes directly via the cascade-layer escape hatch above.

## Core and foundation stylesheets

The devkit ships its CSS as two files so apps pay only for what they use:

| Import | Contains | Compressed size |
| --- | --- | --- |
| `@tetherto/mdk-react-devkit/styles.css` | Design tokens + core primitives (Button, Card, Input, charts, …) | ~18 KB |
| `@tetherto/mdk-react-devkit/styles-domain.css` | Mining-domain components (dashboard, alerts, device explorer, settings, …) | ~70 KB |

Import `styles.css` **first** (it defines the tokens the foundation styles
reference). Add `styles-domain.css` only if you use foundation components —
a core-primitives-only app skips it and ships ~70 KB less CSS.

```ts
import "@tetherto/mdk-react-devkit/styles.css"
import "@tetherto/mdk-react-devkit/styles-domain.css" // only if using foundation components
```

## Quick checklist

- [ ] Import `@tetherto/mdk-react-devkit/styles.css` once at your app root (plus
      `styles-domain.css` if you use mining-domain components).
- [ ] Define your overrides in `@layer app` (or simply leave them unlayered
      — both win over `@layer mdk` thanks to the declared order).
- [ ] Prefer overriding tokens (`--mdk-*`) before reaching for class
      overrides.
- [ ] Use `className` props for one-off styling concerns rather than global
      class overrides when possible.

## SCSS build setup

This monorepo uses **SCSS** compiled by **Vite** under the **Turborepo**
task graph. No CSS-in-JS runs at runtime — every stylesheet is
authored as SCSS and shipped as two layer-wrapped CSS files.

### Tech stack

- **Build orchestrator**: Turborepo.
- **CSS bundler**: Vite (modern Sass compiler API).
- **PostCSS**: a custom `postcss-mdk-layer` plugin
  ([`packages/react-devkit/postcss-mdk-layer.mjs`](../packages/react-devkit/postcss-mdk-layer.mjs)) that wraps top-level
  rules in `@layer mdk` and prepends `@layer base, mdk, app;`.
- **Module resolution**: native npm-workspace package names —
  `@use '@tetherto/mdk-react-devkit/styles'` and friends just work because
  the consuming workspace declares the dep.

### Packages that build CSS

| Package                        | Source                                  | Output                              |
| ------------------------------ | --------------------------------------- | ----------------------------------- |
| `@tetherto/mdk-react-devkit`   | [`src/styles.scss`](../packages/react-devkit/src/styles.scss)                       | `dist/styles.css` (core)            |
| `@tetherto/mdk-react-devkit`   | [`src/styles-domain.scss`](../packages/react-devkit/src/styles-domain.scss)                | `dist/styles-domain.css`            |

The other two TypeScript packages (`mdk-ui-foundation` and
`mdk-react-adapter`) have no styles.

### Configuration: devkit [`vite.config.js`](../packages/react-devkit/vite.config.js)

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
      // Two entry points → two separate CSS outputs.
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
      output: { assetFileNames: "[name].css" }, // → styles.css / styles-domain.css
    },
  },
  css: {
    devSourcemap: true,
    postcss: { plugins: [mdkLayer()] },
    preprocessorOptions: {
      scss: { api: "modern-compiler", silenceDeprecations: ["import"] },
    },
  },
}))
```

### `postcss-mdk-layer`

Every stylesheet that flows through this PostCSS plugin gets the
following treatment:

1. `@layer base, mdk, app;` is prepended so consumers can override us
   without bumping specificity.
2. Existing `@layer base { … }` blocks are preserved as-is (used for
   `:root` design tokens that must not lose specificity).
3. Everything else at the top level is wrapped in `@layer mdk { … }`.

Tests for the plugin live at
[`packages/react-devkit/src/primitives/styles/specs/postcss-mdk-layer.test.ts`](../packages/react-devkit/src/primitives/styles/specs/postcss-mdk-layer.test.ts).

### Turborepo wiring

```json
{
  "tasks": {
    "build":      { "dependsOn": ["^build"],     "outputs": ["dist/**"] },
    "build:scss": { "dependsOn": ["^build:scss"], "outputs": ["dist/**"] }
  }
}
```

`npm run build:scss` runs Vite across every workspace that defines that
script (currently the devkit and ui-agent packages).

### Authoring SCSS

#### Import shared mixins from the devkit

The devkit exposes [`_mixins.scss`](../packages/react-devkit/src/primitives/styles/_mixins.scss) and [`_colors.scss`](../packages/react-devkit/src/primitives/styles/_colors.scss) via its public
exports:

```jsonc
// packages/react-devkit/package.json
{
  "exports": {
    "./styles":      "./src/primitives/styles/_mixins.scss",
    "./tokens.scss": "./src/primitives/styles/_colors.scss"
  }
}
```

Use them with `@use`:

```scss
@use "@tetherto/mdk-react-devkit/styles" as *;

.my-component {
  padding: spacing(2);
  color:   var(--mdk-color-text-primary);
}
```

#### Author component CSS at the top level

Top-level rules are wrapped in `@layer mdk` automatically, so the
authoring style is unchanged compared to a non-layered codebase:

```scss
.mdk-button {
  border-radius: var(--mdk-radius-md);

  &--variant-primary {
    background: var(--mdk-color-action-primary);
  }
}
```

Putting design-token declarations inside `@layer base { :root { … } }`
keeps them outside the wrap so their specificity stays normal.

### Consuming the compiled CSS

```ts
// apps/catalog/src/main.tsx
import "./fonts.css" // JetBrains Mono @font-face, files from @fontsource-variable/jetbrains-mono
import "@tetherto/mdk-react-devkit/styles.css"
```

Always import the **compiled** `.css` file — the SCSS source is not
shipped to runtime.

### Build commands

```bash
npm run build           # all packages, including SCSS
npm run build:scss      # only SCSS, across the monorepo
npm run --workspace @tetherto/mdk-react-devkit build:scss
```

Turborepo caches outputs; warm rebuilds are sub-second.

### Best practices

1. **Use CSS custom properties for theming**, not Sass `$variables`. The
   devkit exposes them under the `--mdk-*` namespace; consumers override
   them in `@layer app`.

   ```scss
   .button {
     background: var(--mdk-color-action-primary);
     color:      var(--mdk-color-text-on-action);
   }
   ```

2. **Namespace `@use` imports** (`@use '@tetherto/mdk-react-devkit/styles' as devkit`)
   to keep things self-documenting. Global imports (`as *`) are fine for
   the well-known core mixin module.

3. **Keep selectors flat**. Cascade layers already give us a deterministic
   override story; long descendant chains undermine that.

4. **Let Turborepo handle dependency order** — don't build CSS packages
   one at a time unless you're debugging.

5. **Set the font on a card's root**. Every card sets `font-family: var(--font-mono)` on its root block, so the host page's
   `body` font never reaches its text. Its inner elements inherit the font and don't declare it again. Do the same for a new card.

   ```scss
   .mdk-my-card {
     font-family: var(--font-mono);
   }
   ```

### Troubleshooting

| Symptom                                  | Fix                                                |
| ---------------------------------------- | -------------------------------------------------- |
| `Can't find stylesheet to import`        | Confirm the dep is declared in `package.json`.     |
| Devkit CSS missing the `@layer` wrap     | Confirm `postcss-mdk-layer` is registered in vite. |
| Tokens applying with too much specificity| Make sure they live inside `@layer base { :root { … } }`. |
| Stale `dist/styles.css`                  | `turbo clean && npm run build:scss`.              |
