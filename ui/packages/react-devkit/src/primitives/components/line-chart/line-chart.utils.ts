import { format } from 'date-fns/format'
import type {
  BarData,
  CustomData,
  HistogramData,
  ISeriesApi,
  LineData,
  SeriesType,
  Time,
} from 'lightweight-charts'
import _isNumber from 'lodash/isNumber'
import _isObject from 'lodash/isObject'
import _trim from 'lodash/trim'

import {
  MARGIN_ABOVE_FACTOR,
  MARGIN_BELOW_FACTOR,
  SCALE_MIN_PADDING,
  SCALE_PADDING_FACTOR_FOR_FLOAT,
  SCALE_PADDING_FACTOR_FOR_INT,
  TIME_OF_DAY_TICK_MARK_TYPES,
  TOOLTIP_DEFAULT_OFFSET,
  VISIBLE_POINTS_BY_TIMELINE,
} from './line-chart.constants'

import type { LineDataset, LineSeriesApi } from './types'

export type {
  ExtraTooltipData,
  LineChartData,
  LineDataPoint,
  LineDataset,
  LineSeriesApi,
} from './types'

export type SeriesDataMap = Map<
  ISeriesApi<SeriesType, Time>,
  BarData<Time> | LineData<Time> | HistogramData<Time> | CustomData<Time>
>

export const getTooltipPosition = (
  clientX: number,
  clientY: number,
  tooltipWidth: number,
  tooltipHeight: number,
  tooltipOffset = TOOLTIP_DEFAULT_OFFSET,
): { left: number; top: number } => {
  let left = clientX + tooltipOffset
  let top = clientY + tooltipOffset

  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  if (left + tooltipWidth > viewportWidth) {
    left = clientX - tooltipWidth - tooltipOffset
  }

  if (left < 0) {
    if (tooltipWidth > clientX && tooltipWidth > viewportWidth - clientX) {
      left = Math.max(tooltipOffset, (viewportWidth - tooltipWidth) / 2)
    } else {
      left =
        clientX > viewportWidth / 2
          ? clientX - tooltipWidth - tooltipOffset
          : clientX + tooltipOffset
    }
  }

  if (top + tooltipHeight > viewportHeight) {
    top = clientY - tooltipHeight - tooltipOffset
  }

  if (top < 0) {
    top = tooltipOffset
  }

  return { left, top }
}

export const autoscaleProvider =
  (beginAtZero: boolean) =>
  (
    original: () => {
      priceRange: { minValue: number; maxValue: number }
      margins?: { above: number; below: number }
    } | null,
  ) => {
    const res = original()
    if (!res) return res

    let { minValue, maxValue } = res.priceRange

    // Read before padding: this is the series' own minimum, so `>= 0` means every value in
    // it is. The provider is attached per series and the price scale is the union of their
    // ranges, so a sibling series that really does go negative still takes the axis below
    // zero.
    const nonNegative = minValue >= 0

    if (minValue === maxValue) {
      const padding = Number.isInteger(minValue)
        ? SCALE_PADDING_FACTOR_FOR_INT
        : SCALE_PADDING_FACTOR_FOR_FLOAT

      // A flat series has no range of its own, so the axis needs a synthetic
      // band around it. The band is a fraction of the value rather than a
      // fixed number of units: the chart cannot know whether the series is
      // MW, °C or TH/s, so an absolute floor swamps any series that lives
      // near zero — site power in MW (~0.035) was scaling to an axis running
      // from -1.16 to 1.24. A series sitting exactly at zero is the one case
      // with no magnitude to scale from, and the only one the absolute
      // fallback is for.
      const magnitude = Math.abs(minValue)
      const base = magnitude > 0 ? magnitude * padding : SCALE_MIN_PADDING
      minValue -= base
      maxValue += base
    }

    // A quantity that cannot go negative must not get a negative axis. Only the
    // flat-at-zero fallback above can produce one — a proportional band is a
    // fraction of the value and so never crosses it — and that series is
    // exactly the one `beginAtZero` promises to start at 0, which it cannot do
    // on its own: `Math.min(0, -1.2)` is still -1.2. What is left is the half
    // of the band above the reading, which draws the flat zero on the axis
    // floor — where `beginAtZero` puts a zero point on any other chart too.
    if (nonNegative) {
      minValue = Math.max(0, minValue)
    }

    if (beginAtZero) {
      minValue = Math.min(0, minValue)
    }

    return {
      priceRange: { minValue, maxValue },
      margins: {
        above: MARGIN_ABOVE_FACTOR,
        below: MARGIN_BELOW_FACTOR,
      },
    }
  }

/** What the tooltip reads off a chart point, whether from the crosshair or a lookup. */
type SeriesPoint = { time?: unknown; value?: number | null }

/** A lightweight-charts `Time` as a unix timestamp, or undefined for a business day. */
const toTimestamp = (time: unknown): number | undefined => {
  if (_isNumber(time)) return time
  if (_isObject(time) && 'timestamp' in time) return (time as { timestamp: number }).timestamp
  return undefined
}

/**
 * The series' last point at or before `time`.
 *
 * `param.seriesData` holds only the series with a point at the hovered time, so
 * on a chart whose series sit on different time axes the tooltip showed one or
 * two rows out of four, changing as the pointer moved, and a reference line
 * built from two endpoints never appeared between them. Carrying the last known
 * value forward is what a reader expects a shared crosshair to report.
 *
 * Read through `series.data()` rather than the source dataset: the series holds
 * points already converted to chart time (`(x + tzOffset) / 1000`) and rounded,
 * so there is no unit or precision to reapply here. It is time-ascending, hence
 * the binary search rather than a scan on every mouse move.
 */
const pointAtOrBefore = (series: LineSeriesApi, time: number): SeriesPoint | undefined => {
  const data = series.data()
  let low = 0
  let high = data.length - 1
  let found: SeriesPoint | undefined

  while (low <= high) {
    const mid = (low + high) >> 1
    const midTime = toTimestamp(data[mid]?.time)
    if (midTime === undefined) return undefined
    if (midTime <= time) {
      found = data[mid] as SeriesPoint
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return found
}

type BuildTooltipParams = {
  seriesData: SeriesDataMap
  seriesToDatasetMap: Map<LineSeriesApi, LineDataset>
  yTicksFormatter?: (value: number) => string
  unit?: string
  customLabel?: string
  showDateInTooltip?: boolean
  skipMinWidth?: boolean
}

/** A tooltip cell: text the caller supplied, never markup. */
const textSpan = (text: string, style: Partial<CSSStyleDeclaration>): HTMLSpanElement => {
  const span = document.createElement('span')
  Object.assign(span.style, style)
  span.textContent = text
  return span
}

/**
 * Builds the tooltip's DOM for the hovered point, or `null` when no visible
 * series has a value there.
 *
 * Returns nodes rather than an HTML string on purpose. Every field on the way in
 * is attacker-controlled in a real deployment — a dataset's `label` is typically
 * a device, container or pool name read back from the fleet, and `unit` and
 * `extraTooltipData` are no better — so interpolating them into markup made a
 * rename anywhere in the fleet into script execution in the operator's
 * authenticated session. `textContent` cannot produce an element, and assigning
 * `borderColor` through CSSOM means an invalid value is dropped rather than
 * closing the `style` attribute and opening an event handler.
 *
 * `buildChartTooltip` in `primitives/utils/chart-tooltip.ts` builds the Chart.js
 * tooltip the same way; keep the two in step.
 */
export const buildTooltipContent = ({
  seriesData,
  seriesToDatasetMap,
  yTicksFormatter,
  unit = '',
  customLabel,
  showDateInTooltip = false,
  skipMinWidth = false,
}: BuildTooltipParams): DocumentFragment | null => {
  const fragment = document.createDocumentFragment()
  let rows = 0
  let extraTooltipText = ''

  // The time the crosshair is on, taken from whichever series does have a point
  // there. Every other series is then read at that same time.
  let hoveredTime: number | undefined
  for (const point of seriesData.values()) {
    hoveredTime = toTimestamp(point?.time)
    if (hoveredTime !== undefined) break
  }

  // Iterate the datasets, not `seriesData`: every series gets a row, in the
  // order they were declared, rather than only those with a point at this
  // exact time and in whatever order the map happened to hold them.
  for (const [series, dataset] of seriesToDatasetMap.entries()) {
    if (!dataset || dataset.visible === false) continue

    const point =
      seriesData.get(series) ??
      (hoveredTime === undefined ? undefined : pointAtOrBefore(series, hoveredTime))

    if (point === undefined || point === null) continue
    if (!('value' in point) || point.value === undefined || point.value === null) continue

    const { label, borderColor, extraTooltipData } = dataset
    const value = point.value

    const timestamp = toTimestamp(point?.time)

    const formattedValue = yTicksFormatter ? yTicksFormatter(value) : String(value)
    const valueWithUnit =
      unit && !formattedValue.includes(unit) ? `${formattedValue} ${unit}` : formattedValue

    const row = document.createElement('div')
    Object.assign(row.style, {
      display: 'flex',
      justifyContent: 'space-between',
      fontSize: '12px',
      lineHeight: '16px',
      marginBottom: skipMinWidth ? 'unset' : '12px',
      gap: skipMinWidth ? '8px' : 'unset',
    })

    if (showDateInTooltip && timestamp) {
      row.appendChild(textSpan(format(new Date(timestamp * 1000), 'MM-dd-yyyy'), {}))
    }

    row.appendChild(textSpan(label || customLabel || '', { marginRight: '8px' }))
    // Through CSSOM, so a value that is not a color is discarded by the parser
    // instead of ending the attribute it was being written into.
    row.appendChild(textSpan(valueWithUnit, { color: borderColor }))

    fragment.appendChild(row)
    rows += 1

    if (!extraTooltipText && timestamp && extraTooltipData?.[timestamp]) {
      const content = extraTooltipData[timestamp]
      if (content) {
        extraTooltipText = content
      }
    }
  }

  if (rows === 0) return null

  // Shown as text. The field is typed `string` and has never been documented as
  // markup, so the only reading that is safe for every caller is the literal one.
  if (extraTooltipText) fragment.appendChild(textSpan(_trim(extraTooltipText), {}))

  return fragment
}

export const getVisibleDataPointsForTimeline = (timeline: string): number =>
  VISIBLE_POINTS_BY_TIMELINE[timeline] ?? 24

/**
 * Whether a `date-fns` format prints a time of day (hours, minutes, seconds, a day
 * period, a localized time such as `p` or `Pp`, or a timestamp), ignoring text quoted
 * in `'...'`. `P` alone is a localized date and prints none.
 */
export const formatShowsTimeOfDay = (dateFormat: string): boolean =>
  /[HhKkmsSaBbpTt]/.test(dateFormat.replace(/'[^']*'/g, ''))

/**
 * The time-axis tick label of a mark in `customDateFormat`. With `skipFinerTimeLabels`, a
 * mark inside a day (lightweight-charts' `Time` and `TimeWithSeconds` marks) is left blank
 * when the format prints no time of day, since it would repeat its day's date.
 */
export const formatTimeTickMark = (
  timestamp: number,
  tickMarkType: number,
  dateFormat: string,
  skipFinerTimeLabels = false,
): string => {
  // Check if timestamp is valid before processing
  if (typeof timestamp !== 'number' || Number.isNaN(timestamp) || !Number.isFinite(timestamp)) {
    return ''
  }

  if (
    skipFinerTimeLabels &&
    TIME_OF_DAY_TICK_MARK_TYPES.has(tickMarkType) &&
    !formatShowsTimeOfDay(dateFormat)
  ) {
    return ''
  }

  const date = new Date(timestamp * 1000)

  // Validate date before formatting
  if (Number.isNaN(date.getTime())) {
    return ''
  }

  return format(date, dateFormat)
}

/** Measures text in a canvas font, or `null` where there is no canvas to measure with. */
let measureContext: OffscreenCanvasRenderingContext2D | null | undefined
const measureTextWidth = (text: string, font: string): number | null => {
  if (measureContext === undefined) {
    measureContext =
      typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d')
  }
  if (!measureContext) return null
  measureContext.font = font
  return measureContext.measureText(text).width
}

/** lightweight-charts' default axis font, for a chart whose `layout` sets none. */
const DEFAULT_AXIS_FONT = {
  fontSize: 12,
  fontFamily: `-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif`,
}

/**
 * Pads a time-axis label with spaces as wide as its text, before it (`start`) or after it
 * (`end`). lightweight-charts centers a label on its point, so the padded label's text starts
 * or ends at the point: an edge label then sits inside the axis instead of being cut in half.
 * Without a canvas to measure with, one space per character is used, exact for a monospace font.
 */
export const padEdgeTickLabel = (
  label: string,
  side: 'start' | 'end',
  font?: { fontSize?: number; fontFamily?: string },
): string => {
  const cssFont = `${font?.fontSize ?? DEFAULT_AXIS_FONT.fontSize}px ${
    font?.fontFamily ?? DEFAULT_AXIS_FONT.fontFamily
  }`
  const labelWidth = measureTextWidth(label, cssFont)
  const spaceWidth = measureTextWidth(' ', cssFont)
  const spaces =
    labelWidth !== null && spaceWidth ? Math.round(labelWidth / spaceWidth) : label.length
  const pad = ' '.repeat(spaces)
  return side === 'start' ? `${pad}${label}` : `${label}${pad}`
}
