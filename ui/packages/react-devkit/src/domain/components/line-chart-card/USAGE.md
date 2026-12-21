# `LineChartCard`

Composable line-chart card with title, timeline range selector, legend
(basic or detailed), error boundary, and an optional min/max/avg footer.

Accepts either pre-shaped `data` or `rawData` + a `dataAdapter` callback so
upstream domain components can keep their data wrangling local.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `chartProps` | Optional | `Partial<LightWeightLineChartProps>` | - | Pass-through props to the core LineChart. Its `chartStyle` sets the axis label font and color, gridline and axis line colors, scale margins and an edge-to-edge plot, and `skipFinerTimeLabels` keeps a date-only `customDateFormat` from printing a day twice |
| `chartRef` | Optional | `React.MutableRefObject<IChartApi \| null>` | - | Ref to the lightweight-charts IChartApi |
| `className` | Optional | `string` | - | Custom class name |
| `data` | Optional | `LineChartCardData` | - | Pre-adapted chart data (use this OR rawData+dataAdapter) |
| `dataAdapter` | Optional | `(data: unknown) => LineChartCardData` | - | Adapter to transform rawData into LineChartCardData |
| `defaultTimeline` | Optional | `string` | `first option` | Default timeline when uncontrolled |
| `detailLegends` | Optional | `boolean` | `false` | Show detail legends with current values |
| `error` | Optional | `React.ReactNode` | - | Hides the chart and says why it could not load: a string shows as an `ErrorCard` titled "Could not load", any other element as it is. `isLoading` wins over it |
| `headerAction` | Optional | `React.ReactNode` | - | Optional action rendered on the right of the card header (e.g. an expand toggle). Passed straight through to `ChartContainer`. Additive - omit it and the card header is unchanged |
| `isLoading` | Optional | `boolean` | `false` | Loading state |
| `isStale` | Optional | `boolean` | `false` | The data on screen is known to be behind: the last range while the next one loads, or the last good read kept through a failed refresh. The chart stays mounted and dims under a loader, where `isLoading` swaps it out. `isLoading` and `error` both win over it |
| `minHeight` | Optional | `string \| number` | `350` | Minimum chart height |
| `onTimelineChange` | Optional | `(timeline: string) => void` | - | Callback when timeline changes |
| `rawData` | Optional | `unknown` | - | Raw data to be transformed by dataAdapter |
| `shouldResetZoom` | Optional | `boolean` | `true` | Whether to reset zoom on timeline change (default: true) |
| `timeline` | Optional | `string` | - | Controlled timeline value |
| `timelineOptions` | Optional | `TimelineOption[]` | - | Timeline range selector options |
| `title` | Optional | `string` | - | Chart title |
| `titleExtra` | Optional | `React.ReactNode` | - | Optional node rendered next to the title (e.g. an info tooltip). Passed straight through to `ChartContainer`. Additive |

### `TimelineOption`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `label` | Required | `string` | - | Range-selector button text |
| `value` | Required | `string` | - | Timeline key passed to `onTimelineChange`, matched against `timeline` and passed to the chart's `timeline`. Known keys: `1m`, `5m`, `30m`, `3h`, `1D` |
| `disabled` | Optional | `boolean` | - | Renders the option grayed out and unselectable — a range the current data source cannot serve, say. Honored by both the card's range selector and `TimelineSelector` |
<!-- END GENERATED: props -->

## Minimal example

```tsx
<LineChartCard
  title="Hashrate"
  data={chartData}
  timelineOptions={[
    { label: '5m', value: '5m' },
    { label: '3h', value: '3h' },
  ]}
  defaultTimeline="5m"
/>
```

## Data contracts

`LineChartCardData` exposes `datasets`, `minMaxAvg`, `highlightedValue`,
`footerStats`, `yTicksFormatter`, and `priceFormatter`. See [`types.ts`](./types.ts) in
the same directory for the full shape.

## Notes

- The selected timeline option's `value` goes to the chart's `timeline`, which only sets the initial zoom. Known keys
  are `1m`, `5m`, `30m`, `3h` and `1D` (capital `D`); any other key shows the latest 24 points. The
  [`LineChart` timeline table](../../../primitives/components/line-chart/USAGE.md#timeline) has the counts.
- Time labels are in UTC. The card has no time zone prop of its own: pass `customDateFormat` or `fixedTimezone` through
  `chartProps`, as the [`LineChart` time zone table](../../../primitives/components/line-chart/USAGE.md#time-labels-and-time-zones)
  describes.
- Wrapped in `withErrorBoundary` — chart-level crashes won't blow up the page
- For mining-domain charts, map your history route's response to the
  `ChartCardData` payload in the query's `select` and pass it in
- A dataset's `lineStyle` (for example `dashed`) is passed to the chart; see
  [dashed lines](../../../primitives/components/line-chart/USAGE.md#dashed-lines).
- A dataset's `fill` fills the area under its line; see
  [filled area](../../../primitives/components/line-chart/USAGE.md#filled-area).
- `isLoading` swaps the chart for a loader, so it is for the first load. `isStale` is for data that is on screen but
  known to be behind (the last range while the next one loads, or the last good read kept through a failed refresh):
  the chart stays mounted and dims under a loader. With a `QueryView` from `useQueryView`, pass
  `isStale={view.status === 'ready' && view.stale === true}`.
- `error` hides the chart and says why it could not load: a string shows as an `ErrorCard` titled "Could not load".
  `isLoading` wins over it.
- A dataset's `borderWidth` sets its line width in px (fractional widths such as `1.5` included; lightweight-charts
  draws 3px without it), and `fillOpacity` sets how strong its `fill` starts (0.35 by default).
- A series with a narrow range needs a smaller y-axis step: pass `priceFormat` through `chartProps`, as in
  `chartProps={{ priceFormat: { minMove: 0.001 } }}`. See the [y-axis step](../../../primitives/components/line-chart/USAGE.md#y-axis-step).

## Chart styling

The chart is drawn on a canvas, so CSS cannot reach its axis labels, gridlines or series. Pass the look through
`chartProps.chartStyle` instead, with CSS values (`#ffffff66`, `rgba(255, 255, 255, 0.4)`, a font-family list), not
`var(...)`. Every field is optional and an unset field keeps its default; see the
[`LineChart` chart style table](../../../primitives/components/line-chart/USAGE.md#chart-style).

```tsx
<LineChartCard
  title="Hash Rate"
  data={{
    datasets: [
      { label: 'Hash rate', borderColor: '#f7931a', borderWidth: 1.5, fill: true, fillOpacity: 0.3, data },
      { label: 'Nominal', borderColor: 'rgba(255, 255, 255, 0.5)', borderWidth: 1, lineStyle: 'largeDashed', data: nominal },
    ],
  }}
  chartProps={{
    customDateFormat: 'dd/MM',
    skipFinerTimeLabels: true,
    chartStyle: {
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: 10,
      textColor: 'rgba(255, 255, 255, 0.4)',
      gridColor: 'rgba(255, 255, 255, 0.08)',
      axisLineColor: 'rgba(255, 255, 255, 0.08)',
      boldTimeLabels: false,
      edgeToEdge: true,
    },
  }}
/>
```

A date-only `customDateFormat` such as `dd/MM` over a range of several days prints a date on every time-axis mark,
and lightweight-charts places hour marks between the day marks, so a day can show twice. `skipFinerTimeLabels` leaves
those hour marks blank. A dash scales with the line's width, so a 1px `dashed` line reads as dots; use `largeDashed`
for a thin dashed line. With `edgeToEdge` and a `customDateFormat`, the first and last time labels start and end at
their points so they stay whole; zoom and scroll work as usual. None of this needs a restyle through `chartRef`, which
the card undoes anyway: it re-applies its own options whenever `chartProps` change.
