import type { Chart as ChartJS } from 'chart.js'
import type { FlexAlign, Position } from '../../types'
import { cn } from '../../utils'
import { defaultChartColors, defaultChartOptions, makeBarGradient } from '../../utils/chart-options'
import { buildChartTooltip } from '../../utils/chart-tooltip'
import type { ChartTooltipConfig } from '../../utils/chart-tooltip'
import { forwardRef, lazy, Suspense, useMemo } from 'react'

// chart.js + react-chartjs-2 (and the datalabels plugin) are code-split into a
// lazy chunk so importing this component does not pull the chart engine into a
// consumer's initial bundle.
const BarCanvas = lazy(() => import('./bar-canvas'))

type BarDataset = {
  type?: string
  stack?: string
  data?: unknown[]
}

type DataLabelContext = {
  chart: ChartJS
  dataset: BarDataset
  datasetIndex: number
  dataIndex: number
}

/**
 * The most value labels `showDataLabels="auto"` prints: a year of monthly bars, which for a
 * rolling year is the 13 months it touches. More run together.
 */
const MAX_AUTO_DATA_LABELS = 13

/** Room kept above the plot, in px, so a value label over the tallest bar is not clipped */
const DATA_LABEL_ROOM = 20

type BarChartDataset = { type?: string; stack?: string }

/**
 * Whether every bar on the chart has room for a value label: the buckets times the bars side
 * by side in each (one per stack when stacked, else one per bar dataset; lines carry none) is
 * at most {@link MAX_AUTO_DATA_LABELS}. Asked at draw time, so a series that starts `hidden` or
 * that the legend switches off does not count.
 */
const fitsDataLabels = (chart: ChartJS, isStacked: boolean): boolean => {
  const datasets = (chart.data.datasets ?? []) as BarChartDataset[]
  const bars = datasets.filter((ds, i) => ds.type !== 'line' && chart.isDatasetVisible(i))
  const perBucket = isStacked ? new Set(bars.map((ds) => ds.stack ?? '')).size : bars.length
  return (chart.data.labels?.length ?? 0) * perBucket <= MAX_AUTO_DATA_LABELS
}

// A label that reads as zero ("0", "0.00", "$0") says nothing the axis doesn't
const readsAsZero = (text: string): boolean => !/[1-9]/.test(text)

type BarGradientContext = {
  chart: ChartJS
  dataIndex: number
}

export type BarChartProps = {
  /** Chart data - required, provided by parent. Use `as any` for mixed bar+line datasets. */

  data: any
  /** Chart.js options - merged with defaults */
  options?: ChartJS<'bar'>['options']
  /**
   * Stack bars on top of each other
   * @default false
   */
  isStacked?: boolean
  /**
   * Render bars horizontally (indexAxis: 'y')
   * @default false
   */
  isHorizontal?: boolean
  /** Format Y-axis tick labels */
  formatYLabel?: (value: number) => string
  /**
   * Show built-in Chart.js legend
   * @default true
   */
  showLegend?: boolean
  /**
   * Position of the legend
   * @default 'top'
   */
  legendPosition?: Position
  /**
   * Alignment of the legend labels within their position
   * @default 'start'
   */
  legendAlign?: FlexAlign
  /**
   * Show values above each bar. `auto` shows them only where every bar has room for one
   * (at most 13 bars shown, counting a stack as one; a `hidden` series or one switched off in
   * the legend does not count) and leaves out any that reads as zero; the tooltip still has
   * every value
   * @default false
   */
  showDataLabels?: boolean | 'auto'
  /** Format data label values (default: round to nearest integer) */
  formatDataLabel?: (value: number) => string
  /** Custom HTML tooltip configuration. When provided, replaces the default Chart.js tooltip. */
  tooltip?: ChartTooltipConfig
  /**
   * Chart height in pixels
   * @default 300
   */
  height?: number
  /** Additional class for the wrapper `div` */
  className?: string
  /**
   * What the chart shows, in words: the canvas is otherwise silent to a screen reader. Given,
   * the canvas is `role="img"` with this as its name, e.g. "Hashrate over 30 days, in PH/s".
   */
  ariaLabel?: string
}

/**
 * Presentational Chart.js bar chart. Data must be pre-aggregated; use grouped or stacked categories via `datasets`.
 *
 * @category charts
 * @domain generic
 * @tier agent-ready
 */
export const BarChart = forwardRef<HTMLDivElement, BarChartProps>(
  (
    {
      data,
      options,
      isStacked = false,
      isHorizontal = false,
      formatYLabel,
      showLegend = true,
      legendPosition = 'top',
      legendAlign = 'start',
      tooltip: tooltipConfig,
      showDataLabels = false,
      formatDataLabel,
      height = 300,
      className,
      ariaLabel,
    },
    ref,
  ) => {
    const isAutoLabels = showDataLabels === 'auto'
    // In `auto` mode the labels are wired up whatever the bar count, and the display callback
    // counts the bars shown at draw time, so labels come and go as the legend hides or shows a
    // series. Room above the plot is kept for them throughout, so one that appears is not clipped.
    const labelsWired = isAutoLabels || showDataLabels === true

    const mergedOptions = useMemo(() => {
      const base = {
        ...defaultChartOptions,
        ...options,
      }

      if (tooltipConfig) {
        base.plugins = {
          ...base.plugins,
          tooltip: buildChartTooltip(tooltipConfig),
        }
      }

      if (isHorizontal) {
        ;(base as Record<string, unknown>).indexAxis = 'y'
      }

      base.plugins = {
        ...base.plugins,
        legend: {
          ...base.plugins?.legend,
          display: showLegend,
          position: legendPosition,
          align: legendAlign,
        },
        datalabels: labelsWired
          ? {
              display: (context: DataLabelContext): boolean => {
                const { chart, dataset, datasetIndex, dataIndex } = context
                if (dataset.type === 'line') return false
                if (isAutoLabels) {
                  if (!fitsDataLabels(chart, isStacked)) return false
                  const v = Array.isArray(dataset.data) ? dataset.data[dataIndex] : null
                  if (typeof v !== 'number') return false
                  const text = formatDataLabel ? formatDataLabel(v) : String(Math.round(v))
                  if (readsAsZero(text)) return false
                }
                if (!isStacked) return true
                const stackKey = dataset.stack || '__default__'
                const dsets = chart.data.datasets ?? []
                for (let i = dsets.length - 1; i >= 0; i--) {
                  const ds = dsets[i] as BarDataset | undefined
                  if (!ds || ds.type === 'line') continue
                  if ((ds.stack || '__default__') !== stackKey) continue
                  if (!chart.isDatasetVisible(i)) continue
                  const v = Array.isArray(ds.data) ? ds.data[dataIndex] : null
                  if (v == null || v === 0) continue
                  return i === datasetIndex
                }
                return true
              },
              anchor: 'end' as const,
              align: 'end' as const,
              offset: 2,
              clamp: true,
              clip: false,
              color: 'rgba(255, 255, 255, 0.85)',
              font: { size: 11, weight: 'normal' as const },
              formatter: (v: number | null) => {
                if (v == null) return ''
                return formatDataLabel ? formatDataLabel(v) : Math.round(v)
              },
            }
          : { display: false },
      }

      if (labelsWired) {
        const baseAny = base as Record<string, unknown>
        const existingLayout = (
          typeof baseAny.layout === 'object' && baseAny.layout ? baseAny.layout : {}
        ) as { padding?: unknown }
        const padding = existingLayout.padding
        // A number pads all four sides; spread it out so only the top grows. A scriptable
        // (function) padding is the caller's call, so it is left as given.
        if (typeof padding !== 'function') {
          const sides: Record<string, unknown> =
            typeof padding === 'number'
              ? { top: padding, right: padding, bottom: padding, left: padding }
              : typeof padding === 'object' && padding
                ? (padding as Record<string, unknown>)
                : {}
          const top = typeof sides.top === 'number' ? sides.top : 0
          baseAny.layout = {
            ...existingLayout,
            padding: { ...sides, top: Math.max(top, DATA_LABEL_ROOM) },
          }
        }
      }

      const scales = { ...base.scales } as Record<string, Record<string, unknown>>

      if (isStacked) {
        scales.x = { ...scales.x, stacked: true }
        scales.y = { ...scales.y, stacked: true }
      }

      if (formatYLabel) {
        const valueAxis = isHorizontal ? 'x' : 'y'
        const existing = scales[valueAxis] ?? {}
        const existingTicks =
          typeof existing === 'object' && 'ticks' in existing ? existing.ticks : {}
        scales[valueAxis] = {
          ...(existing as Record<string, unknown>),
          ticks: {
            ...(typeof existingTicks === 'object' ? existingTicks : {}),
            callback: (_value: unknown, index: number, values: { value: number }[]) =>
              formatYLabel(values[index]?.value ?? 0),
          },
        }
      }

      return { ...base, scales }
    }, [
      options,
      isStacked,
      isHorizontal,
      formatYLabel,
      showLegend,
      legendPosition,
      legendAlign,
      labelsWired,
      isAutoLabels,
      formatDataLabel,
      tooltipConfig,
    ])

    const chartData = useMemo(() => {
      const datasets = data.datasets?.map((ds: any, i: number) => {
        const dsType = ds.type as string | undefined
        const isLine = dsType === 'line'

        const solidColor = String(
          ds.borderColor ?? ds.backgroundColor ?? defaultChartColors[i % defaultChartColors.length],
        )

        if (isLine) {
          return {
            ...ds,
            borderColor: ds.borderColor ?? solidColor,
            backgroundColor: ds.backgroundColor ?? solidColor,
          }
        }

        // `buildBarChartData`'s `fill: 'solid'`: the colour as given, no gradient
        if (ds._fill === 'solid') return ds

        const bgIsFunction = typeof ds.backgroundColor === 'function'
        const bgIsArray = Array.isArray(ds.backgroundColor)

        let backgroundColor: unknown
        if (bgIsFunction) {
          backgroundColor = ds.backgroundColor
        } else if (bgIsArray) {
          backgroundColor = ((context: BarGradientContext) =>
            makeBarGradient(
              context,
              ds.backgroundColor[context.dataIndex] ?? solidColor,
            )) as unknown as string
        } else {
          backgroundColor = ((context: { chart: ChartJS }) =>
            makeBarGradient(context, solidColor)) as unknown as string
        }

        return {
          ...ds,
          backgroundColor,
          borderColor: ds.borderColor ?? solidColor,
          borderWidth:
            ds.borderWidth ??
            (isHorizontal
              ? { top: 0, right: 1.5, bottom: 0, left: 0 }
              : { top: 1.5, right: 0, bottom: 0, left: 0 }),
          borderSkipped: ds.borderSkipped ?? (false as const),
          borderRadius: ds.borderRadius ?? 0,
        }
      })
      return { ...data, datasets }
    }, [data, isHorizontal])

    return (
      <div
        ref={ref}
        className={cn('mdk-bar-chart', className)}
        // oxlint-disable-next-line react/forbid-dom-props -- height is a runtime prop
        style={{ height }}
      >
        <Suspense fallback={null}>
          <BarCanvas
            data={chartData}
            options={mergedOptions}
            showDataLabels={labelsWired}
            ariaLabel={ariaLabel}
          />
        </Suspense>
      </div>
    )
  },
)
BarChart.displayName = 'BarChart'
