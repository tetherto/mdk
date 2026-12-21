import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts'
import type { MutableRefObject } from 'react'

export type { IChartApi } from 'lightweight-charts'
export type LineDataPoint = { x: number; y: number | null | undefined }
export type ExtraTooltipData = Record<number, string>
/** Stroke pattern of a line series */
export type LineDashStyle = 'solid' | 'dotted' | 'dashed' | 'largeDashed' | 'sparseDotted'
export type LineDataset = {
  label?: string
  visible?: boolean
  borderColor: string
  /**
   * Line width in px. Fractional widths such as `1.5` are drawn as given.
   * Without it the line is lightweight-charts' default 3px
   */
  borderWidth?: number
  /** Stroke pattern, e.g. `dashed` for a target or nominal line. Defaults to `solid` */
  lineStyle?: LineDashStyle
  /**
   * Fills the area under the line with its own color, fading to nothing at the axis
   * @default false
   */
  fill?: boolean
  /**
   * Opacity (0 to 1) of a `fill` at the top of the plot, fading to nothing at its bottom
   * @default 0.35
   */
  fillOpacity?: number
  extraTooltipData?: ExtraTooltipData
  data: LineDataPoint[]
}
/** Y-axis step and decimals, passed to every series as a lightweight-charts `price` format */
export type LineChartPriceFormat = {
  /** Smallest step between y values and axis ticks. Defaults to `0.01` */
  minMove?: number
  /** Decimals shown. Derived from `minMove` when unset */
  precision?: number
}
/** A dataset's series: a line, or an area when the dataset sets `fill` */
export type LineSeriesApi = ISeriesApi<'Line', Time> | ISeriesApi<'Area', Time>
export type LineChartData = {
  /** One line series per entry; `visible: false` hides a series without removing it */
  datasets: LineDataset[]
}

/**
 * How the chart canvas draws its axes, gridlines and plot. Every field is optional and an
 * unset field keeps the chart's default. The canvas cannot read CSS, so colors and the font
 * are CSS values (`#ffffff66`, `rgba(255, 255, 255, 0.4)`, a font-family list), not `var(...)`
 */
export type LineChartStyle = {
  /**
   * Font family of the axis and crosshair labels, as a CSS font-family list
   * @default lightweight-charts' system sans-serif stack
   */
  fontFamily?: string
  /**
   * Font size of the axis and crosshair labels, in px
   * @default 12
   */
  fontSize?: number
  /**
   * Color of the axis labels
   * @default '#FFFFFF99'
   */
  textColor?: string
  /**
   * Color of the horizontal gridlines
   * @default '#FFFFFF1A'
   */
  gridColor?: string
  /**
   * Color of the time axis line under the plot. Set it to the `gridColor` for a bottom line
   * no stronger than the gridlines
   * @default '#FFFFFF33'
   */
  axisLineColor?: string
  /**
   * Draws the major time-axis marks (a new day, month or year) in bold
   * @default true
   */
  boldTimeLabels?: boolean
  /**
   * Share (0 to 1) of the plot height kept clear above the highest value (`top`) and below the
   * lowest (`bottom`). An unset side keeps its default
   * @default { top: 0.2, bottom: 0.1 }
   */
  scaleMargins?: { top?: number; bottom?: number }
  /**
   * Runs the series from the left edge of the plot to the right edge. By default each point
   * sits in the middle of its slot, which leaves half a slot empty at each end. Zoom and scroll
   * work as without it. With `customDateFormat`, the labels of the first and last points start
   * and end at their point instead of being centered on it, so the axis does not cut them in half
   * @default false
   */
  edgeToEdge?: boolean
}

export type LightWeightLineChartProps = {
  /**
   * Mutable ref to hold the LightWeightCharts reference
   */
  chartRef?: MutableRefObject<IChartApi | null>
  /**
   * Data of the chart
   */
  data: LineChartData
  /**
   * Callback to format ticks on y axis. If `priceFormatter` is given. It would be used instead.
   */
  yTicksFormatter?: (value: number) => string
  /**
   * Name shown in the tooltip row of a series that has no `label`; a dataset's own `label` wins
   */
  customLabel?: string
  /**
   * Callback to format ticks on y axis.
   */
  priceFormatter?: (value: number) => string
  /**
   * The number of decimals to show
   */
  roundPrecision?: number
  /**
   * Y-axis step and decimals. The default `minMove` of `0.01` leaves a series that moves less
   * than that (e.g. 0.942 to 0.945) with no y-axis labels; set e.g. `{ minMove: 0.001 }`
   */
  priceFormat?: LineChartPriceFormat
  /**
   * Bucket interval of the data (`1m`, `5m`, `30m`, `3h`, `1D`; case-sensitive). Sets how many
   * of the latest points are visible on load or when it changes (15, 12, 12, 12, 14; 24 for any
   * other key) while `shouldResetZoom` is on. Without it the whole series fits
   */
  timeline?: string
  /**
   * IANA time zone (e.g. `Europe/Berlin`) whose offset is added to every timestamp, so the
   * default UTC axis labels read as that zone's wall-clock time
   */
  fixedTimezone?: string
  /**
   * Wether to Reset Zoom
   */
  shouldResetZoom?: boolean
  /**
   * Prevent rounding of values
   */
  skipRound?: boolean
  /**
   * Do not enforce a min width
   */
  skipMinWidth?: boolean
  /**
   * Use a faded background
   */
  fadedBackground?: boolean
  /**
   * Background color of the chart
   */
  backgroundColor?: string
  /**
   * `date-fns` format for axis and crosshair time labels, rendered in the browser's local time
   * zone. Without it, labels are in UTC
   */
  customDateFormat?: string
  /**
   * With `customDateFormat`, leaves a time-axis mark unlabeled when it is finer than the format
   * shows: an hour mark under a date-only format such as `dd/MM`, which would otherwise print
   * the same day a second time. Without it every mark is printed in `customDateFormat`
   * @default false
   */
  skipFinerTimeLabels?: boolean
  /**
   * Show vertical line at mouse position
   */
  verticalLineLabelVisible?: boolean
  /**
   * Show horizontal line at mouse position
   */
  horizontalLineLabelVisible?: boolean
  /**
   * Show date line in tooltip
   */
  showDateInTooltip?: boolean
  /**
   * Disable automatically determining range
   */
  disableAutoRange?: boolean
  /**
   * Changes horizontal scale marks generation. With this flag equal to true, marks of the same weight are either all drawn or none are drawn at all.
   */
  uniformDistribution?: boolean
  /**
   * The unit to display with values
   * @default ""
   */
  unit?: string
  /**
   * Starts the value axis at 0. A series whose values are all `>= 0` never gets a negative axis
   * in any case, including one sitting flat at 0
   */
  beginAtZero?: boolean
  /**
   * Show a marker on the line
   */
  showPointMarkers?: boolean
  /**
   * Controls the height of the chart
   * @default 240
   */
  height?: number
  /**
   * Axis label font and color, gridline and axis line colors, scale margins and an
   * edge-to-edge plot. Unset fields keep their defaults, listed on `LineChartStyle`
   */
  chartStyle?: LineChartStyle
}
