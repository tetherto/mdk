# `MinersActivityChart`

Row of per-status miner counts from a single snapshot object, rendered as coloured indicator dots or tinted tiles. It isn't a chart and
takes no time series: each item reads one number from `data` by status key and shows `0` when the key is absent.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Optional | `MinersActivityData` | `{}` | One count per status key (`offline`, `error`, `sleep`, `low`, `normal`, `high`, `disconnected`); a single snapshot, not a time series |
| `error` | Optional | `MinerActivityChartErrorProp \| null` | `null` | Error details to display |
| `isDemoMode` | Optional | `boolean` | `false` | When `isError` is also set, render zero counts instead of the error alert |
| `isError` | Optional | `boolean` | `false` | Show error state |
| `isLoading` | Optional | `boolean` | `false` | Show loading state |
| `large` | Optional | `boolean` | `false` | Use tall variant |
| `showLabel` | Optional | `boolean` | `true` | Show the status label above each count |
| `variant` | Optional | `"indicators" \| "tiles"` | `"indicators"` | `indicators` (default) renders coloured dots; `tiles` renders tinted status tiles |

### `MinersActivityData`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `total` | Optional | `number` | - | Total miner count; not rendered, since each tile reads its own status key (`offline`, `error`, `sleep`, `low`, `normal`, `high`, `disconnected`) and shows 0 when absent |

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
| `sleep`        | `sleep`        | No dot colour in the `indicators` variant                                 |
| `low`          | `low`          | Power mode                                                                |
| `normal`       | `normal`       | Power mode                                                                |
| `high`         | `high`         | Power mode                                                                |
| `disconnected` | `empty`        | Empty socket (no miner connected); no dot colour in the `indicators` variant |
