import type { MutableRefObject, ReactNode } from 'react'

import type {
  ChartStatsFooterItem,
  IChartApi,
  LightWeightLineChartProps,
  LineDashStyle,
  MinMaxAvgValues,
} from '@primitives'

export type LineChartCardDataset = {
  /** Label for the dataset (used in legend) */
  label?: string
  /** Line color */
  borderColor: string
  /**
   * Line width in px, fractional widths such as `1.5` included. Without it the line is
   * lightweight-charts' default 3px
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
  /**
   * Data points. `x` is a Unix timestamp in **milliseconds** — `LineChart`
   * divides it by 1000 to derive the lightweight-charts `UTCTimestamp`.
   * `y` is `null` to render a gap.
   */
  data: Array<{ x: number; y: number | null }>
  /** Whether this dataset is visible */
  visible?: boolean
  /** Custom icon for detail legend */
  legendIcon?: ReactNode
  /** Current value for detail legend display */
  currentValue?: {
    value: number | string
    unit?: string
  }
  /** Percentage change for detail legend */
  percentChange?: number | null
}

export type LineChartCardData = {
  /** Chart datasets */
  datasets: LineChartCardDataset[]
} & Partial<{
  /** Y-axis tick formatter */
  yTicksFormatter: (value: number) => string
  /** Price formatter for lightweight-charts */
  priceFormatter: (value: number) => string
  /** Whether to skip value rounding */
  skipRound: boolean
  /** Min/Max/Avg stats for footer */
  minMaxAvg: MinMaxAvgValues
  /** Additional footer stats */
  footerStats: ChartStatsFooterItem[]
  /** Stats items per column in footer grid */
  footerStatsPerColumn: number
  /** Highlighted value in header */
  highlightedValue: {
    value: string | number
    unit?: string
  }
  /** Secondary label for footer */
  secondaryLabel: {
    title: string
    value: string | number
  }
}>

export type TimelineOption = {
  /**
   * Timeline key passed to `onTimelineChange`, matched against `timeline` and passed to the
   * chart's `timeline`. Known keys: `1m`, `5m`, `30m`, `3h`, `1D`
   */
  value: string
  /** Range-selector button text */
  label: string
  /**
   * Renders the option grayed out and unselectable — a range the current data source cannot
   * serve, say. Honored by both the card's range selector and `TimelineSelector`
   */
  disabled?: boolean
}

export type LineChartCardProps = Partial<{
  /** Pre-adapted chart data (use this OR rawData+dataAdapter) */
  data: LineChartCardData
  /** Raw data to be transformed by dataAdapter */
  rawData: unknown
  /** Adapter to transform rawData into LineChartCardData */
  dataAdapter: (data: unknown) => LineChartCardData
  /** Timeline range selector options */
  timelineOptions: TimelineOption[]
  /** Controlled timeline value */
  timeline: string
  /**
   * Default timeline when uncontrolled
   * @default first option
   */
  defaultTimeline: string
  /** Callback when timeline changes */
  onTimelineChange: (timeline: string) => void
  /** Chart title */
  title: string
  /**
   * Show detail legends with current values
   * @default false
   */
  detailLegends: boolean
  /**
   * Loading state
   * @default false
   */
  isLoading: boolean
  /**
   * The data on screen is known to be behind: the last range while the next one
   * loads, or the last good read kept through a failed refresh. The chart stays
   * mounted and dims under a loader, where `isLoading` swaps it out. `isLoading`
   * and `error` both win over it
   * @default false
   */
  isStale: boolean
  /**
   * Hides the chart and says why it could not load: a string shows as an
   * `ErrorCard` titled "Could not load", any other element as it is. `isLoading`
   * wins over it
   */
  error: ReactNode
  /**
   * Whether to reset zoom on timeline change (default: true)
   * @default true
   */
  shouldResetZoom: boolean
  /**
   * Pass-through props to the core LineChart. Its `chartStyle` sets the axis label font and
   * color, gridline and axis line colors, scale margins and an edge-to-edge plot, and
   * `skipFinerTimeLabels` keeps a date-only `customDateFormat` from printing a day twice
   */
  chartProps: Partial<LightWeightLineChartProps>
  /** Ref to the lightweight-charts IChartApi */
  chartRef: MutableRefObject<IChartApi | null>
  /* Chart container min height  */
  /**
   * Minimum chart height
   * @default 350
   */
  minHeight: number | string
  /** Custom class name */
  className: string
  /**
   * Optional action rendered on the right of the card header (e.g. an
   * expand toggle). Passed straight through to `ChartContainer`. Additive -
   * omit it and the card header is unchanged.
   */
  headerAction: ReactNode
  /**
   * Optional node rendered next to the title (e.g. an info tooltip). Passed
   * straight through to `ChartContainer`. Additive.
   */
  titleExtra: ReactNode
}>
