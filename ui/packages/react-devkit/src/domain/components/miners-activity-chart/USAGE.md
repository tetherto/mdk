# `MinersActivityChart`

Row of per-status miner counts from a single snapshot object, rendered as colored indicator dots or tinted tiles. It isn't a chart and
takes no time series: each item reads one number from `data` by status key and shows `0` when the key is absent.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Optional | `MinersActivityData` | `{}` | One count per status key (`offline`, `error`, `sleep`, `low`, `normal`, `high`, then `disconnected`, or `maintenance` with `withMaintenance`); a single snapshot, not a time series |
| `error` | Optional | `MinerActivityChartErrorProp \| null` | `null` | Error details to display |
| `isDemoMode` | Optional | `boolean` | `false` | When `isError` is also set, render zero counts instead of the error alert |
| `isError` | Optional | `boolean` | `false` | Show error state |
| `isLoading` | Optional | `boolean` | `false` | Show loading state |
| `large` | Optional | `boolean` | `false` | Use tall variant |
| `showLabel` | Optional | `boolean` | `true` | Show the status label above each count |
| `variant` | Optional | `"indicators" \| "tiles"` | `"indicators"` | `indicators` (default) renders colored dots; `tiles` renders tinted status tiles |
| `withMaintenance` | Optional | `boolean` | `false` | Show miners in maintenance in place of empty sockets (`disconnected`), for a view with no socket data, such as miners grouped by mining unit |

### `MinersActivityData`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `total` | Optional | `number` | - | Total miner count; not rendered, since each tile reads its own status key (`offline`, `error`, `sleep`, `low`, `normal`, `high`, then `disconnected`, or `maintenance` with `withMaintenance`) and shows 0 when absent |

### `MinerActivityChartErrorProp`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Optional | `{ message?: string }` | - | Error payload; `message` becomes the error alert description when `isError` is set, else a generic retry hint |
<!-- END GENERATED: props -->

## Minimal example

```tsx
import { MinersActivityChart } from "@tetherto/mdk-react-devkit";

<MinersActivityChart
  data={{ offline: 4, error: 2, sleep: 1, low: 10, normal: 120, high: 8, disconnected: 3 }}
  variant="tiles"
/>
```

## Status keys

Items render in this order. Any other key in `data` is ignored.

| Key            | Label shown    | Notes                                                                     |
| -------------- | -------------- | ------------------------------------------------------------------------- |
| `offline`      | `offline`      |                                                                           |
| `error`        | `error`        | Tooltip: minor errors that don't affect hash rate aren't counted          |
| `sleep`        | `sleep`        | No dot color in the `indicators` variant                                 |
| `low`          | `low`          | Power mode                                                                |
| `normal`       | `normal`       | Power mode                                                                |
| `high`         | `high`         | Power mode                                                                |
| `disconnected` | `empty`        | Empty socket (no miner connected); no dot color in the `indicators` variant |

With `withMaintenance`, `maintenance` (amber) takes the last place instead of `disconnected`: for a view with no socket
data, such as miners grouped by mining unit, where a miner the operator has put in maintenance would otherwise read offline.

```tsx
<MinersActivityChart
  data={{ offline: 4, error: 2, sleep: 1, low: 10, normal: 120, high: 8, maintenance: 1 }}
  variant="tiles"
  withMaintenance
/>
```

## Tile colors

The `tiles` variant follows the site overview design's miner status bar: 38px tiles 4px apart, a 10px label over a
10px count, each in its status color on a tint of it (20%, or 10% for `normal` and `high`).

| Key                             | Color                                   |
| ------------------------------- | ---------------------------------------- |
| `offline`                       | gray `#6b7280`                           |
| `error`                         | red `#ef4444`                            |
| `sleep`                         | blue `#3b82f6`                           |
| `low`                           | mint `#6ee7b7`                           |
| `normal`                        | green `#72f59e`                          |
| `high`                          | cyan `#3afff2`                           |
| `disconnected`, `maintenance`   | amber `#f59e0b`                          |

Low and high here are the status bar's own pair, not the yellow and purple power-mode colors of the container pages.
Each tile carries a `mdk-miners-activity-chart__tile--<key>` modifier that sets `--mdk-miners-activity-tile-color`
(any CSS color) and `--mdk-miners-activity-tile-tint` (a percentage); set either on that modifier to restyle one
status. The `indicators` variant is unchanged.
