# `DoughnutChart`

A Chart.js doughnut chart with a custom HTML legend, slice toggle, and percentage display.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Required | `DoughnutChartDataset[]` | - | Array of labeled slices |
| `allHiddenMessage` | Optional | `React.ReactNode` | `"All slices hidden"` | Shown in the ring when the legend has hidden every slice that has a value, so the chart does not go blank. `null` shows nothing |
| `ariaLabel` | Optional | `string` | - | What the chart shows, in words: the canvas is otherwise silent to a screen reader. Given, the canvas is `role="img"` with this as its name, e.g. "Subsidy 99.5%, Fees 0.5%" |
| `borderWidth` | Optional | `number` | `4` | Border width between segments (default: 4) |
| `className` | Optional | `string` | - | Additional class for the root element |
| `cutout` | Optional | `string` | `"75%"` | Doughnut cutout percentage (default: '75%') |
| `formatValue` | Optional | `(value: number) => string` | - | Formats slice values in the built-in legend and default tooltip (default: raw number) |
| `height` | Optional | `number` | `260` | Chart height in pixels |
| `legendPosition` | Optional | `"left" \| "right" \| "top" \| "bottom"` | `"top"` | Where to place the legend relative to the chart (default: 'top') |
| `minSliceAngle` | Optional | `number` | `0` | Smallest angle, in degrees, a visible non-zero slice is drawn with, so a tiny share (e.g. 0.5%) stays visible. Only the drawing changes: the legend and tooltip keep the true values and percentages. `0` draws every slice to scale |
| `options` | Optional | `object` | - | Chart.js options – merged with defaults |
| `resetKey` | Optional | `string \| number` | - | Shows every slice again when it changes, for one chart fed another set of slices under the same labels (one per tab, say). The legend's hidden slices otherwise carry over until the labels change, so new data can open with every slice hidden |
| `tooltip` | Optional | `ChartTooltipConfig` | - | Custom HTML tooltip configuration. When provided, replaces the default doughnut tooltip (which shows label, value with unit, and percentage). Use `valueFormatter` to replicate the percentage display if needed |
| `unit` | Optional | `string` | `""` | Unit suffix appended to values in tooltips and legends |

### `DoughnutChartDataset`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `label` | Required | `string` | - | Slice label |
| `value` | Required | `number` | - | Numeric slice value |
| `color` | Optional | `string` | - | Slice color (falls back to the built-in palette) |
<!-- END GENERATED: props -->

## Example

```tsx
import { DoughnutChart } from "@tetherto/mdk-react-devkit"

<DoughnutChart
  data={[
    { label: "Online", value: 120, color: "#34C759" },
    { label: "Offline", value: 30, color: "#FF3B30" },
    { label: "Sleeping", value: 15 },
  ]}
  unit="miners"
/>

// Legend on the right
<DoughnutChart
  data={data}
  legendPosition="right"
  cutout="60%"
/>
```

## Notes

- Clicking a legend item toggles the corresponding slice on the chart and dims the legend button
- When the `data` reference changes (labels change), all hidden states reset automatically
- A slice that is a tiny share of the total (e.g. fees at 0.5% of revenue) can be too thin to see. Set `minSliceAngle`
  (e.g. `10`) to draw it at least that many degrees wide; the legend and tooltip keep the true values. A smaller
  `borderWidth` also helps, since the border is drawn over each slice
- Once the legend hides every slice that has a value, the empty ring says "All slices hidden". Pass `allHiddenMessage`
  to word it differently, or `null` to show nothing
- The legend's hidden slices last until the labels change. A chart that shows another set of slices under the same
  labels (one doughnut across tabs, say) passes `resetKey` (the tab), so each set opens with every slice shown.
  Prefer it to `key={tab}`: a new `key` mounts a new chart, so every tab switch rebuilds the Chart.js instance and
  replays the opening animation, while `resetKey` keeps the chart and only shows its slices again
