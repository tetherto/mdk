# `BarChart`

A Chart.js bar chart with gradient fills, optional stacking, horizontal layout, data labels, and a custom HTML tooltip.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Required | `any` | - | Chart data - required, provided by parent. Use `as any` for mixed bar+line datasets |
| `ariaLabel` | Optional | `string` | - | What the chart shows, in words: the canvas is otherwise silent to a screen reader. Given, the canvas is `role="img"` with this as its name, e.g. "Hashrate over 30 days, in PH/s" |
| `className` | Optional | `string` | - | Additional class for the wrapper `div` |
| `formatDataLabel` | Optional | `(value: number) => string` | - | Format data label values (default: round to nearest integer) |
| `formatYLabel` | Optional | `(value: number) => string` | - | Format Y-axis tick labels |
| `height` | Optional | `number` | `300` | Chart height in pixels |
| `isHorizontal` | Optional | `boolean` | `false` | Render bars horizontally (indexAxis: 'y') |
| `isStacked` | Optional | `boolean` | `false` | Stack bars on top of each other |
| `legendAlign` | Optional | `"center" \| "start" \| "end"` | `"start"` | Alignment of the legend labels within their position |
| `legendPosition` | Optional | `"left" \| "right" \| "top" \| "bottom"` | `"top"` | Position of the legend |
| `options` | Optional | `object` | - | Chart.js options - merged with defaults |
| `showDataLabels` | Optional | `boolean \| "auto"` | `false` | Show values above each bar. `auto` shows them only where every bar has room for one (at most 13 bars shown, counting a stack as one; a `hidden` series or one switched off in the legend does not count) and leaves out any that reads as zero; the tooltip still has every value |
| `showLegend` | Optional | `boolean` | `true` | Show built-in Chart.js legend |
| `tooltip` | Optional | `ChartTooltipConfig` | - | Custom HTML tooltip configuration. When provided, replaces the default Chart.js tooltip |
<!-- END GENERATED: props -->

## Example

```tsx
import { BarChart } from "@tetherto/mdk-react-devkit"

const data = {
  labels: ["Jan", "Feb", "Mar"],
  datasets: [
    {
      label: "Hashrate",
      data: [120, 95, 140],
      backgroundColor: "#59E8E8",
    },
  ],
}

<BarChart data={data} height={280} formatYLabel={(value) => `${value} TH/s`} />

// Stacked with data labels
<BarChart
  data={stackedData}
  isStacked
  showDataLabels
  formatDataLabel={(value) => `${value}%`}
/>
```

## Notes

- Bar datasets automatically receive a vertical gradient fill derived from `backgroundColor`. Pass `backgroundColor` as a function to opt out.
- For mixed bar + line charts pass the dataset `type: 'line'` inside `data.datasets` and use `data` typed as `any`
- `showDataLabels` adds `chartjs-plugin-datalabels`; it adds 20 px of top padding to prevent label clipping
- Clicking a legend item hides its series and dims the item; swatches are filled at 0.2 opacity inside a
  1px border, whatever the series' own border width. The border is solid, except that a dashed line (such as a
  `dashed: true` line from `buildBarChartData`) gets a dotted one, so the legend tells it from a solid one. A dataset that starts
  with `hidden: true` is dimmed the same way. `buildBarChartOptions` keeps this legend, so options built with it don't
  fall back to Chart.js's struck-through labels.
- `showDataLabels="auto"` labels the bars only where every bar has room for one (at most 13 bars, a stack counting as
  one, lines as none), and leaves out any label that reads as zero once formatted. The tooltip still has every value.
  Only shown bars count: a series that starts `hidden`, or one the legend switches off, does not.
- `buildBarChartOptions({ yUnit, yRightUnit, yUnitPlacement: 'top' })` writes the units once, level above the plot, the
  left axis's at the top left and the right axis's at the top right, instead of as titles run up the axes.
- `buildBarChartOptions({ yTicksPrecision: 0 })` ticks the value axis only on whole numbers, for a count (miners,
  devices): an all-zero count reads 0 and 1, not 0, 0.1 … 1 (or 0 0 0 1 1 1 once a whole-number formatter rounds them).
  It applies to the value axis only; a count on the right axis takes `yRightTicksPrecision: 0` alongside
  `yRightTicksFormatter`.
- `buildBarChartOptions({ tooltipUnits: { y: 'PH/s', y1: '%' } })` writes each tooltip value as its axis's ticks write
  it, followed by its axis's unit. It applies to the default tooltip and to a `tooltip` config without its own
  `valueFormatter`; pass the tooltip through `buildBarChartOptions` rather than `BarChart`'s `tooltip` prop to use it
- `buildBarChartData` takes `null` values as gaps, `fill: 'solid'` for a bar in its color as given (pass one with
  alpha for a lighter bar), `yAxisID: 'y1'` for bars on the right axis, and `dashed: true` for a line. A line joins
  across a `null` by default; pass `spanGaps: false` on it to break the line there.
