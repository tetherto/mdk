# `MeterCard`

One power meter as a panel: a color key and the meter's name, the container it measures, one headline figure and
a short list of further figures.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `headline` | Required | `MeterCardHeadline` | - | The meter's main figure, shown large |
| `name` | Required | `string` | - | The meter's name |
| `caption` | Optional | `string` | - | Line under the name, e.g. the container the meter measures |
| `className` | Optional | `string` | - | Custom className for the root element |
| `color` | Optional | `string` | `the primary color` | Color of the square before the name, any CSS color. Give a meter the color of its slice in `ConsumptionBreakdown` to tie the two together |
| `metrics` | Optional | `MeterCardMetric[]` | - | Further figures, one per row under the headline |

### `MeterCardHeadline`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `label` | Required | `string` | - | What the figure is, e.g. "Efficiency" |
| `value` | Required | `string` | - | The figure, already formatted |
| `unit` | Optional | `string` | - | The unit shown small after the figure |

### `MeterCardMetric`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `label` | Required | `string` | - | What the figure is, e.g. "Power" |
| `value` | Required | `string` | - | The figure with its unit, already formatted, e.g. "812 kW" |
<!-- END GENERATED: props -->

## Minimal example

```tsx
import { MeterCard } from '@tetherto/mdk-react-devkit'

;<MeterCard
  name="PM-01"
  caption="Container 1"
  headline={{ label: 'Efficiency', value: '21.44', unit: 'W/TH/s' }}
  metrics={[
    { label: 'Power', value: '812 kW' },
    { label: 'Hash rate', value: '37.87 PH/s' },
    { label: 'Miners', value: '240' },
  ]}
/>
```

## Notes

- The card renders what it is given: format every figure in the hook that shapes the data (`formatFixed`,
  `formatPowerKw`, `formatHashratePhs`), and pass `FALLBACK` where a reading is missing.
- `color` takes any CSS color. Give a meter the same color as its slice in `ConsumptionBreakdown` so the card and the
  breakdown read as one.
- The card fills the width of its container. Lay several out in a grid of your own, for example
  `grid-template-columns: repeat(auto-fit, minmax(240px, 1fr))`.
- The card is spaced as the site efficiency design draws it: a 62px header band (name on an 18px line, caption 5px
  under it), a 74px headline band (label, then the figure on a 32px line) and 16px metric rows 6px apart, on the
  surface color (`--mdk-color-surface`). With three metrics it is 214px tall.
