# `LineChart`

Time-series line chart built on `lightweight-charts`. Supports multi-series
data, custom tooltips, vertical / horizontal crosshair labels, manual zoom,
point markers, fixed-timezone formatting, and auto-scaling.

For most use cases prefer wrapping in `ChartContainer` or `LineChartCard` so
you get title, legend, range selector, and loading / empty states for free.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Required | `LineChartData` | - | Data of the chart |
| `backgroundColor` | Optional | `string` | - | Background color of the chart |
| `beginAtZero` | Optional | `boolean` | - | Starts the value axis at 0. A series whose values are all `>= 0` never gets a negative axis in any case, including one sitting flat at 0 |
| `chartRef` | Optional | `React.MutableRefObject<IChartApi \| null>` | - | Mutable ref to hold the LightWeightCharts reference |
| `chartStyle` | Optional | `LineChartStyle` | - | Axis label font and color, gridline and axis line colors, scale margins and an edge-to-edge plot. Unset fields keep their defaults, listed on `LineChartStyle` |
| `customDateFormat` | Optional | `string` | - | `date-fns` format for axis and crosshair time labels, rendered in the browser's local time zone. Without it, labels are in UTC |
| `customLabel` | Optional | `string` | - | Name shown in the tooltip row of a series that has no `label`; a dataset's own `label` wins |
| `disableAutoRange` | Optional | `boolean` | - | Disable automatically determining range |
| `fadedBackground` | Optional | `boolean` | - | Use a faded background |
| `fixedTimezone` | Optional | `string` | - | IANA time zone (e.g. `Europe/Berlin`) whose offset is added to every timestamp, so the default UTC axis labels read as that zone's wall-clock time |
| `height` | Optional | `number` | `240` | Controls the height of the chart |
| `horizontalLineLabelVisible` | Optional | `boolean` | - | Show horizontal line at mouse position |
| `priceFormat` | Optional | `LineChartPriceFormat` | - | Y-axis step and decimals. The default `minMove` of `0.01` leaves a series that moves less than that (e.g. 0.942 to 0.945) with no y-axis labels; set e.g. `{ minMove: 0.001 }` |
| `priceFormatter` | Optional | `(value: number) => string` | - | Callback to format ticks on y axis |
| `roundPrecision` | Optional | `number` | - | The number of decimals to show |
| `shouldResetZoom` | Optional | `boolean` | - | Wether to Reset Zoom |
| `showDateInTooltip` | Optional | `boolean` | - | Show date line in tooltip |
| `showPointMarkers` | Optional | `boolean` | - | Show a marker on the line |
| `skipFinerTimeLabels` | Optional | `boolean` | `false` | With `customDateFormat`, leaves a time-axis mark unlabeled when it is finer than the format shows: an hour mark under a date-only format such as `dd/MM`, which would otherwise print the same day a second time. Without it every mark is printed in `customDateFormat` |
| `skipMinWidth` | Optional | `boolean` | - | Do not enforce a min width |
| `skipRound` | Optional | `boolean` | - | Prevent rounding of values |
| `timeline` | Optional | `string` | - | Bucket interval of the data (`1m`, `5m`, `30m`, `3h`, `1D`; case-sensitive). Sets how many of the latest points are visible on load or when it changes (15, 12, 12, 12, 14; 24 for any other key) while `shouldResetZoom` is on. Without it the whole series fits |
| `uniformDistribution` | Optional | `boolean` | - | Changes horizontal scale marks generation. With this flag equal to true, marks of the same weight are either all drawn or none are drawn at all |
| `unit` | Optional | `string` | `""` | The unit to display with values |
| `verticalLineLabelVisible` | Optional | `boolean` | - | Show vertical line at mouse position |
| `yTicksFormatter` | Optional | `(value: number) => string` | - | Callback to format ticks on y axis. If `priceFormatter` is given. It would be used instead |

### `LineChartData`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `datasets` | Required | `LineDataset[]` | - | One line series per entry; `visible: false` hides a series without removing it |

### `LineChartPriceFormat`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `minMove` | Optional | `number` | - | Smallest step between y values and axis ticks. Defaults to `0.01` |
| `precision` | Optional | `number` | - | Decimals shown. Derived from `minMove` when unset |

### `LineChartStyle`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `axisLineColor` | Optional | `string` | `"#FFFFFF33"` | Color of the time axis line under the plot. Set it to the `gridColor` for a bottom line no stronger than the gridlines |
| `boldTimeLabels` | Optional | `boolean` | `true` | Draws the major time-axis marks (a new day, month or year) in bold |
| `edgeToEdge` | Optional | `boolean` | `false` | Runs the series from the left edge of the plot to the right edge. By default each point sits in the middle of its slot, which leaves half a slot empty at each end. Zoom and scroll work as without it. With `customDateFormat`, the labels of the first and last points start and end at their point instead of being centered on it, so the axis does not cut them in half |
| `fontFamily` | Optional | `string` | `lightweight-charts' system sans-serif stack` | Font family of the axis and crosshair labels, as a CSS font-family list |
| `fontSize` | Optional | `number` | `12` | Font size of the axis and crosshair labels, in px |
| `gridColor` | Optional | `string` | `"#FFFFFF1A"` | Color of the horizontal gridlines |
| `scaleMargins` | Optional | `{ top?: number; bottom?: number }` | `{ top: 0.2, bottom: 0.1 }` | Share (0 to 1) of the plot height kept clear above the highest value (`top`) and below the lowest (`bottom`). An unset side keeps its default |
| `textColor` | Optional | `string` | `"#FFFFFF99"` | Color of the axis labels |
<!-- END GENERATED: props -->

## Example

```tsx
<LineChart
  data={{ datasets: [{ label: 'Hashrate', borderColor: '#4f9ef5', data: points }] }}
  height={320}
  unit="TH/s"
/>
```

## Data contracts

```ts
type LineDataPoint = { x: number; y: number | null | undefined }
type LineDataset = {
  label?: string
  visible?: boolean
  borderColor: string
  borderWidth?: number // line width in px, fractional included; lightweight-charts' 3px without it
  lineStyle?: 'solid' | 'dotted' | 'dashed' | 'largeDashed' | 'sparseDotted'
  fill?: boolean // fill the area under the line, default false
  fillOpacity?: number // opacity of the fill at the top of the plot, default 0.35
  extraTooltipData?: Record<number, string> // extra tooltip line per point time, rendered as plain text
  data: LineDataPoint[]
}
type LineChartData = { datasets: LineDataset[] }
```

## Dashed lines

Set `lineStyle` on a dataset to draw it dashed or dotted, for example a nominal or target line next to the measured
series. Datasets without it are solid.

```tsx
<LineChart
  data={{
    datasets: [
      { label: 'Power', borderColor: '#4f9ef5', data: power },
      { label: 'Nominal', borderColor: '#ffffff', lineStyle: 'dashed', data: nominal },
    ],
  }}
/>
```

The dash pattern scales with the line's width: `dotted` is 1 on / 1 off times the width, `dashed` 2 / 2,
`largeDashed` 6 / 6 and `sparseDotted` 1 / 4. A thin `dashed` line therefore reads as dots (2px on, 2px off at
`borderWidth: 1`); for visible dashes on a 1px line use `largeDashed` (6px on, 6px off). lightweight-charts has no
custom dash pattern.

## Filled area

Set `fill` on a dataset to fill the area under its line: the line's own color, fading to nothing at the axis. The
line, its tooltip row and its `lineStyle` stay as they are. Datasets without it are lines only.

```tsx
<LineChart
  data={{ datasets: [{ label: 'Power', borderColor: '#f7931a', fill: true, data: power }] }}
/>
```

The fill starts at `fillOpacity` (0.35 by default) at the top of the plot and fades to nothing at its bottom, so it
is a little fainter where it meets a line that sits lower:

```tsx
<LineChart
  data={{ datasets: [{ label: 'Power', borderColor: '#f7931a', fill: true, fillOpacity: 0.3, data: power }] }}
/>
```

## Line width

`borderWidth` sets a dataset's line width in px. lightweight-charts types it as a whole number, but it draws any
width, so `1.5` gives a 1.5px line. Without it the line is 3px.

## Chart style

The chart is a canvas, so CSS cannot restyle its labels, gridlines or plot. `chartStyle` sets them, and an unset field
keeps the default. Colors and the font are CSS values, not `var(...)`, since the canvas cannot read custom properties.

| Field            | Sets                                                     | Default                     |
| ---------------- | -------------------------------------------------------- | --------------------------- |
| `fontFamily`     | Axis and crosshair label font                            | System sans-serif stack     |
| `fontSize`       | Axis and crosshair label size, px                        | `12`                        |
| `textColor`      | Axis label color                                         | `#FFFFFF99`                 |
| `gridColor`      | Horizontal gridlines                                     | `#FFFFFF1A`                 |
| `axisLineColor`  | Time axis line under the plot                            | `#FFFFFF33`                 |
| `boldTimeLabels` | Bold major time marks (a new day, month or year)         | `true`                      |
| `scaleMargins`   | Room above the highest and below the lowest value        | `{ top: 0.2, bottom: 0.1 }` |
| `edgeToEdge`     | First and last points on the plot's edges, no half slot  | `false`                     |

```tsx
<LineChart
  data={data}
  disableAutoRange
  chartStyle={{
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: 10,
    textColor: 'rgba(255, 255, 255, 0.4)',
    gridColor: 'rgba(255, 255, 255, 0.08)',
    axisLineColor: 'rgba(255, 255, 255, 0.08)',
    boldTimeLabels: false,
    edgeToEdge: true,
  }}
/>
```

`edgeToEdge` keeps zoom and scroll as they are. A label is centered on its point, so on an edge the axis would cut it
in half (lightweight-charts only moves edge labels inward on a chart that cannot be zoomed or scrolled, or whose
points are packed closer than half a label). With `customDateFormat`, the labels of the first and last points are
padded with spaces as wide as their text, so the first label starts at its point and the last one ends at it. Once
zoomed in, the first or last point sits half a slot in from the edge, and its label still starts or ends there. Without
`customDateFormat` the library's own labels are used and the edge labels are not adjusted.

The edge-to-edge fit applies wherever the chart fits or zooms its range (on load, on a `timeline` change, on a window resize,
and with `disableAutoRange` whenever the number of time points changes), and keeps the range when the chart's own box
resizes. A series of fewer than three points keeps the default fit.

## Y-axis step

The y-axis steps in `minMove` units, `0.01` by default. A series that moves less than one step, such as 0.942 to
0.945 MW, gets no y-axis labels. Set `priceFormat` to a step that fits the data:

```tsx
<LineChart data={data} priceFormat={{ minMove: 0.001 }} unit="MW" />
```

`precision` sets the decimals shown and defaults to the decimals of `minMove`. `priceFormatter` and `yTicksFormatter`
change how a value is printed, not where ticks fall, so they don't fix a missing axis.

## Time labels and time zones

`x` is a Unix timestamp in milliseconds. The chart draws it in UTC unless a prop changes that:

| Label                              | Without either prop          | `customDateFormat`                     | `fixedTimezone`              |
| ---------------------------------- | ---------------------------- | -------------------------------------- | ---------------------------- |
| Time axis ticks                    | UTC                          | That `date-fns` format, browser's zone | The zone's wall-clock time   |
| Crosshair time                     | UTC                          | That `date-fns` format, browser's zone | The zone's wall-clock time   |
| Tooltip date (`showDateInTooltip`) | `MM-dd-yyyy`, browser's zone | `MM-dd-yyyy`, browser's zone           | Shifted by the zone's offset |

A date-only `customDateFormat` such as `dd/MM` prints a date on every mark, including the hour marks lightweight-charts
places between days on a range of several days, so a day can show twice. Set `skipFinerTimeLabels` to leave marks
finer than the format blank; a format with a time of day (`HH:mm`, `dd/MM HH:mm`) keeps every mark.

`fixedTimezone` moves the data itself, so combining it with `customDateFormat` applies the browser's offset on top of the
zone's. Pick one: `fixedTimezone` to pin a site's zone, or `customDateFormat` to label in the viewer's zone.

## Timeline

`timeline` names the bucket interval of the data. It only sets the initial zoom: how many of the latest points are
visible when the data loads or `timeline` changes, while `shouldResetZoom` is on (the default). Keys are
case-sensitive:

| `timeline` | Points visible |
| ---------- | -------------- |
| `1m`       | 15             |
| `5m`       | 12             |
| `30m`      | 12             |
| `3h`       | 12             |
| `1D`       | 14             |
| Any other  | 24             |
| Not set    | Whole series   |

A series shorter than that count fits the chart. `timeline` does not bucket, resample or relabel the data; the app's
hook fetches and shapes the series for the interval.
