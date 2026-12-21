import type { Chart as ChartJS, TooltipItem } from 'chart.js'
import { PIE_CHART_COLORS } from '../../constants/colors'
import type { Position } from '../../types'
import { cn } from '../../utils'
import { colorWithAlpha } from '../../utils/chart-options'
import { buildChartTooltip } from '../../utils/chart-tooltip'
import type { ChartTooltipConfig } from '../../utils/chart-tooltip'
import type { ReactNode } from 'react'
import {
  forwardRef,
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { formatPercentShare } from '../../utils/number'
import { drawnSliceValues } from './doughnut-chart.utils'

// chart.js + react-chartjs-2 are code-split into a lazy chunk so importing this
// component does not pull the chart engine into a consumer's initial bundle.
const DoughnutCanvas = lazy(() => import('./doughnut-canvas'))

export type DoughnutChartDataset = {
  /** Slice label */
  label: string
  /** Numeric slice value */
  value: number
  /** Slice color (falls back to the built-in palette) */
  color?: string
}

export type DoughnutChartProps = {
  /** Array of labeled slices */
  data: DoughnutChartDataset[]
  /**
   * Unit suffix appended to values in tooltips and legends
   * @default ''
   */
  unit?: string
  /** Chart.js options – merged with defaults */
  options?: ChartJS<'doughnut'>['options']
  /**
   * Doughnut cutout percentage (default: '75%')
   * @default '75%'
   */
  cutout?: string
  /**
   * Border width between segments (default: 4)
   * @default 4
   */
  borderWidth?: number
  /**
   * Chart height in pixels
   * @default 260
   */
  height?: number
  /**
   * Where to place the legend relative to the chart (default: 'top')
   * @default 'top'
   */
  legendPosition?: Position
  /**
   * Custom HTML tooltip configuration. When provided, replaces the default doughnut tooltip
   *  (which shows label, value with unit, and percentage). Use `valueFormatter` to replicate
   *  the percentage display if needed.
   */
  tooltip?: ChartTooltipConfig
  /**
   * Smallest angle, in degrees, a visible non-zero slice is drawn with, so a tiny share (e.g. 0.5%)
   * stays visible. Only the drawing changes: the legend and tooltip keep the true values and
   * percentages. `0` draws every slice to scale
   * @default 0
   */
  minSliceAngle?: number
  /**
   * Shown in the ring when the legend has hidden every slice that has a value, so the chart
   * does not go blank. `null` shows nothing
   * @default 'All slices hidden'
   */
  allHiddenMessage?: ReactNode
  /**
   * Shows every slice again when it changes, for one chart fed another set of slices under the
   * same labels (one per tab, say). The legend's hidden slices otherwise carry over until the
   * labels change, so new data can open with every slice hidden
   */
  resetKey?: string | number
  /** Formats slice values in the built-in legend and default tooltip (default: raw number). */
  formatValue?: (value: number) => string
  /** Additional class for the root element */
  className?: string
  /**
   * What the chart shows, in words: the canvas is otherwise silent to a screen reader. Given,
   * the canvas is `role="img"` with this as its name, e.g. "Subsidy 99.5%, Fees 0.5%".
   */
  ariaLabel?: string
}

/**
 * DoughnutChart – Presentational Chart.js doughnut chart
 * with custom HTML legend matching the MDK design.
 *
 * @example
 * ```tsx
 * <DoughnutChart
 *   data={[
 *     { label: 'Online', value: 120, color: '#34C759' },
 *     { label: 'Offline', value: 30, color: '#FF3B30' },
 *   ]}
 * />
 * ```
 * @category charts
 * @domain generic
 * @tier agent-ready
 */
export const DoughnutChart = forwardRef<HTMLDivElement, DoughnutChartProps>(
  (
    {
      data,
      unit = '',
      options,
      cutout = '75%',
      borderWidth = 4,
      height = 260,
      legendPosition = 'top',
      tooltip: tooltipConfig,
      formatValue,
      minSliceAngle = 0,
      allHiddenMessage = 'All slices hidden',
      resetKey,
      className,
      ariaLabel,
    },
    ref,
  ) => {
    const formatDisplayValue = formatValue ?? ((v: number) => String(v))
    const chartRef = useRef<ChartJS<'doughnut'> | null>(null)
    const [hiddenItems, setHiddenItems] = useState<Record<number, boolean>>({})
    // The slices hidden as of the last render, for the reset below to show again.
    const hiddenRef = useRef(hiddenItems)
    hiddenRef.current = hiddenItems

    // New labels, or a new resetKey, show every slice again: the legend's state and the
    // chart's own, which the legend toggled. Both are dependencies as they are, not folded
    // into one string, so `1` → `'1'` or `undefined` → `''` still counts as a new key.
    // A layout effect, so new data never paints a frame through the old hidden slices.
    const dataKey = useMemo(() => data.map((d) => d.label).join('|'), [data])
    useLayoutEffect(() => {
      const hidden = Object.keys(hiddenRef.current).map(Number)
      // Nothing hidden: the state is already empty, so skip the render and chart update.
      if (hidden.length === 0) return
      const chart = chartRef.current
      if (chart) {
        for (const index of hidden) {
          if (!chart.getDataVisibility(index)) chart.toggleDataVisibility(index)
        }
        chart.update()
      }
      setHiddenItems({})
    }, [dataKey, resetKey])

    const total = useMemo(() => data.reduce((acc, d) => acc + d.value, 0), [data])

    const colors = useMemo(
      () => data.map((d, i) => d.color ?? PIE_CHART_COLORS[i % PIE_CHART_COLORS.length]),
      [data],
    )

    const chartData = useMemo(
      () => ({
        labels: data.map((d) => d.label),
        datasets: [
          {
            data: drawnSliceValues(
              data.map((d) => d.value),
              minSliceAngle,
              hiddenItems,
            ),
            backgroundColor: colors,
            hoverBackgroundColor: colors,
            cutout,
            borderWidth,
            borderColor: '#17130F',
          },
        ],
      }),
      [data, colors, cutout, borderWidth, minSliceAngle, hiddenItems],
    )

    const mergedOptions = useMemo((): ChartJS<'doughnut'>['options'] => {
      // The chart may draw a slice larger than it is (`minSliceAngle`), so tooltips read the true
      // value by index rather than the drawn one Chart.js passes
      const trueValue = (index: number, drawn: number): number => data[index]?.value ?? drawn
      const tooltipPlugin = tooltipConfig
        ? buildChartTooltip({
            ...tooltipConfig,
            valueFormatter: (v, item) => {
              const value = trueValue(item.dataIndex, v)
              return tooltipConfig.valueFormatter
                ? tooltipConfig.valueFormatter(value, item)
                : String(value)
            },
          })
        : {
            backgroundColor: '#17130F',
            titleFont: { size: 10 },
            bodyFont: { size: 12 },
            callbacks: {
              title: () => '',
              label: (ctx: TooltipItem<'doughnut'>) => {
                const v = trueValue(ctx.dataIndex, ctx.parsed ?? 0)
                const pct = formatPercentShare(v, total)
                const suffix = unit ? ` ${unit}` : ''
                return [`${ctx.label}`, `${formatDisplayValue(v)}${suffix} (${pct}%)`]
              },
            },
          }

      const base: ChartJS<'doughnut'>['options'] = {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: tooltipPlugin,
          datalabels: { display: false },
        },
        elements: { arc: { borderWidth: 0 } },
      }

      if (options) {
        return { ...base, ...options }
      }
      return base
    }, [data, total, unit, options, tooltipConfig, formatDisplayValue])

    const onToggleItem = useCallback((index: number) => {
      const chart = chartRef.current
      if (!chart) return
      chart.toggleDataVisibility(index)
      chart.update()
      setHiddenItems((prev) => ({
        ...prev,
        [index]: !chart.getDataVisibility(index),
      }))
    }, [])

    // The legend has switched off every slice that would draw, leaving an empty ring
    const allHidden =
      data.some((_d, i) => hiddenItems[i]) && data.every((d, i) => hiddenItems[i] || !(d.value > 0))

    const legendEl = (
      <div className="mdk-doughnut-chart__legend">
        {data.map((item, i) => {
          const isHidden = !!hiddenItems[i]
          const pct = formatPercentShare(item.value, total)
          return (
            <button
              key={`${item.label}-${i}`}
              type="button"
              className={cn(
                'mdk-doughnut-chart__legend-item',
                isHidden && 'mdk-doughnut-chart__legend-item--hidden',
              )}
              onClick={() => onToggleItem(i)}
            >
              <span
                className="mdk-doughnut-chart__legend-color"
                // oxlint-disable-next-line react/forbid-dom-props -- per-series colour from the chart data
                style={{
                  borderColor: colors[i],
                  backgroundColor: colorWithAlpha(colors[i] ?? '#888', 0.2),
                }}
              />
              <span className="mdk-doughnut-chart__legend-label">{item.label}</span>
              <span className="mdk-doughnut-chart__legend-stats">
                <span className="mdk-doughnut-chart__legend-pct">({pct}%)</span>
                <span className="mdk-doughnut-chart__legend-count">
                  {formatDisplayValue(item.value)}
                  {unit ? ` ${unit}` : ''}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    )

    const chartEl = (
      <div
        className="mdk-doughnut-chart__chart"
        // oxlint-disable-next-line react/forbid-dom-props -- height is a runtime prop
        style={{ height, maxWidth: height }}
      >
        <Suspense fallback={null}>
          <DoughnutCanvas
            ref={chartRef}
            data={chartData}
            options={mergedOptions}
            ariaLabel={ariaLabel}
          />
        </Suspense>
        {allHidden && allHiddenMessage !== null && (
          <div className="mdk-doughnut-chart__all-hidden" role="status">
            {allHiddenMessage}
          </div>
        )}
      </div>
    )

    const legendFirst = legendPosition === 'top' || legendPosition === 'left'

    return (
      <div
        ref={ref}
        className={cn(
          'mdk-doughnut-chart',
          `mdk-doughnut-chart--legend-${legendPosition}`,
          className,
        )}
      >
        {legendFirst ? legendEl : chartEl}
        {legendFirst ? chartEl : legendEl}
      </div>
    )
  },
)
DoughnutChart.displayName = 'DoughnutChart'
