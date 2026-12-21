# `HeaderStats`

Dashboard header stat boxes: `HeaderStatsBar` (container) plus four
slot-fillers — `HeaderMinersBox`, `HeaderHashrateBox`,
`HeaderConsumptionBox`, `HeaderEfficiencyBox`. Each box is a pure
presentational component: pass numeric props, get the formatted display.
No internal data fetching — the page reads its site summary route and
passes the numbers in.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

### `HeaderConsumptionBox` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `alert` | Optional | `React.ReactNode` | - | A consumption alert. When set, a flashing red warning icon replaces the stat icon and shows this text on hover or keyboard focus |
| `className` | Optional | `string` | - | Additional class names |
| `icon` | Optional | `React.ReactNode` | - | Icon shown next to the stat |
| `level` | Optional | `"high" \| "low" \| "medium" \| "normal" \| "critical"` | `normal` | The band the reading falls in. The title and value take the band's color and flash in `critical`. Use `consumptionLevelOf` to work it out from the site's power bands |
| `unit` | Optional | `string` | `MW` | Unit label — defaults to `MW` |
| `valueMw` | Optional | `number` | - | Current site-level power consumption, in megawatts |

### `HeaderEfficiencyBox` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `className` | Optional | `string` | - | Additional class names |
| `icon` | Optional | `React.ReactNode` | - | Icon shown next to the stat |
| `unit` | Optional | `string` | `W/TH/s` | Unit label — defaults to `W/TH/s` |
| `valueWthS` | Optional | `number` | - | Efficiency in watts per TH/s. Leave it unset when there is no hashrate to divide by |

### `HeaderHashrateBox` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `appLabel` | Optional | `string` | `WEBAPP_SHORT_NAME ("APP")` | Label for the app-side row |
| `appPhs` | Optional | `number` | - | App-side aggregate hashrate, in `unit` (PH/s unless set) |
| `className` | Optional | `string` | - | Additional class names |
| `fractionDigits` | Optional | `number` | `3` | Decimal places shown for both values — defaults to `3` |
| `icon` | Optional | `React.ReactNode` | - | Icon shown next to the stat |
| `poolPhs` | Optional | `number` | - | Pool-side aggregate hashrate, in `poolUnit` (`unit` unless set) |
| `poolUnit` | Optional | `string` | `unit` | Unit of the pool-side value, when it reads best in a different unit from the app-side one (e.g. `103.000 TH/s` beside `354.106 PH/s`) |
| `showPool` | Optional | `boolean` | - | Whether to render the pool row. Defaults to `true` only when `poolPhs` is passed, so a site with no upstream pool shows no empty `Pool —` row. Pass it explicitly to hold the row's space while the pool number loads, or to drop the row despite having one |
| `unit` | Optional | `string` | `PH/s` | Unit of the app-side value. Use `scaleHashrate` to pick the unit that reads best for a PH/s figure |

### `HeaderMinersBox` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `appLabel` | Optional | `string` | `WEBAPP_SHORT_NAME ("APP")` | Label for the app-side row |
| `appTotal` | Optional | `number` | - | Optional app-side meta line — total miners reporting to the app |
| `className` | Optional | `string` | - | Additional class names |
| `error` | Optional | `number` | - | Miners with major errors (orange) |
| `icon` | Optional | `React.ReactNode` | - | Icon shown next to the "Miners" label. Caller-provided so the package stays icon-agnostic |
| `offline` | Optional | `number` | - | Miners offline or asleep (red) |
| `online` | Optional | `number` | - | Miners online, including those with only minor errors (green, and the ratio's numerator) |
| `poolMismatch` | Optional | `number` | - | Optional pool-side count of workers the pool sees as inactive (red). When the pool reports only its total and active counts, work it out with `poolInactiveOf` |
| `poolOnline` | Optional | `number` | - | Optional pool-side count of workers the pool sees as active (green) |
| `poolTotal` | Optional | `number` | - | Optional pool-side meta — total workers as reported by upstream pools |
| `showPool` | Optional | `boolean` | - | Whether to render the pool counts on the second row. Defaults to `true` only when one of `poolTotal` / `poolOnline` / `poolMismatch` is passed, so a site with no upstream pool shows no empty `Pool (—) — —`. Pass it explicitly to hold the counts' space while they load, or to drop them despite having a pool. The row's `online / total` ratio is app-side and always rendered |
| `total` | Optional | `number` | - | Miners the site can hold (denominator of the `1,241 / 1,280` ratio), e.g. container capacity |

### `HeaderStatsBar` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Required | `React.ReactNode` | - | Stat boxes to render in order, left-to-right |
| `className` | Optional | `string` | - | Optional class hook |
| `label` | Optional | `string` | `"Site statistics"` | The strip's name for assistive tech, and the label of the tab stop it takes while it scrolls |
<!-- END GENERATED: props -->

## Composition

```tsx
import {
  AppHeader,
  HeaderStatsBar,
  HeaderMinersBox,
  HeaderHashrateBox,
  HeaderConsumptionBox,
  HeaderEfficiencyBox,
} from '@tetherto/mdk-react-devkit'

// `summary` comes from your own site summary route (e.g. read with `useQuery`).
const Header = ({ summary }: { summary?: SiteSummary }) => (
  <AppHeader>
    <HeaderStatsBar>
      <HeaderMinersBox
        total={summary?.miners.total}
        online={summary?.miners.online}
        error={summary?.miners.error}
        offline={summary?.miners.offline}
      />
      <HeaderHashrateBox appPhs={summary?.hashratePhs} />
      <HeaderConsumptionBox valueMw={summary?.powerMw} />
      <HeaderEfficiencyBox valueWthS={summary?.efficiencyWthS} />
    </HeaderStatsBar>
  </AppHeader>
)
```

## Notes

- Undefined numbers render as `—`. Loading state is the empty state
- The pool row on `HeaderMinersBox` / `HeaderHashrateBox` only renders when a
  pool prop is passed, so a site with no upstream pool shows no `Pool —`.
  `showPool` overrides that in both directions — pass it to hold the row's
  space while the pool numbers load, or `showPool={false}` to drop the row
  even though the values are there. The miners box's `online / total` ratio is
  app-side and always rendered
- The boxes show the figures they are given. Shape raw site data where you read
  it, with the helpers exported beside them:
  - `scaleHashrate(phs)` picks the unit a PH/s figure reads best in (TH/s under
    1 PH/s, EH/s from 1,000 PH/s); pass its `value` and `unit` as `appPhs` /
    `unit`, or `poolPhs` / `poolUnit`
  - `poolInactiveOf(poolTotal, poolOnline)` works out the pool's inactive
    count (never below 0) for `poolMismatch`, when the pool reports only its
    total and active counts. It returns `undefined` when either count is missing
  - `consumptionLevelOf(valueMw, levels)`, where `levels` is `{ low, medium, high, critical }`, each the lower bound of
    its band in the reading's unit, gives the band for
    `HeaderConsumptionBox`'s `level`: the title and value turn orange, yellow,
    green, then red (flashing) from `critical` up, and stay plain at `normal`
- `HeaderConsumptionBox`'s `alert` swaps the icon for a warning icon that
  shows the alert on hover or keyboard focus
- In `HeaderMinersBox` the online, error and offline counts, the `online / total` ratio, and the pool's counts explain
  themselves on hover or keyboard focus, and `HeaderHashrateBox`'s `Pool` label explains the pool's scope. The
  `APP (n)` total, `HeaderHashrateBox`'s hashrate value, and the consumption and efficiency values have no tooltip.
- On phones and tablets (up to 1024px) `AppHeader` moves the stats strip to its own row
  under the logo and actions, and the boxes become sideways-scrolling cards
- The icon slot on each box is optional — pass a 16/20px SVG
- Styles use cascade layer `mdk`; consumer styles in `app` win without
  specificity tricks
