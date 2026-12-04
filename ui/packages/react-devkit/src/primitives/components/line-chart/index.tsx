import { format } from 'date-fns/format'
import { getTimezoneOffset } from 'date-fns-tz'
import type { IChartApi, LineData, MouseEventHandler, Time } from 'lightweight-charts'
import _forEach from 'lodash/forEach'
import _isArray from 'lodash/isArray'
import _isEqual from 'lodash/isEqual'
import _isNil from 'lodash/isNil'
import _map from 'lodash/map'
import _max from 'lodash/max'
import _round from 'lodash/round'
import _size from 'lodash/size'
import _debounce from 'lodash/debounce'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import {
  autoscaleProvider,
  buildTooltipContent,
  getVisibleDataPointsForTimeline,
} from './line-chart.utils'
import { CHART_COLORS, DEFAULT_PRICE_FORMAT, GAP, LINE_STYLE, OFFSET } from './line-chart.constants'
import { withErrorBoundary } from '../error-boundary'
import { cn } from '../../utils'
import { resolveChartLegendStrokeColor } from '../../utils/chart-options'
import type { LightWeightLineChartProps, LineDataset, LineSeriesApi } from './types'

/**
 * Time-series line chart built on `lightweight-charts`. Supports multi-series
 * data, custom tooltips, vertical / horizontal crosshair labels, manual zoom,
 * point markers, fixed-timezone formatting, and auto-scaling.
 *
 * Prefer wrapping in {@link ChartContainer} or {@link LineChartCard} for
 * title, legend, range selector, and loading / empty states.
 *
 * @category charts
 *
 * @example
 * ```tsx
 * <LineChart data={{ datasets: [{ label: 'Hashrate', data: points }] }} height={320} />
 * ```
 */
const LightWeightLineChart = ({
  chartRef: providedChartRef,
  data,
  yTicksFormatter,
  customLabel,
  priceFormatter,
  roundPrecision,
  priceFormat,
  timeline,
  fixedTimezone,
  shouldResetZoom = true,
  skipRound = true,
  skipMinWidth = false,
  backgroundColor = 'transparent',
  customDateFormat,
  verticalLineLabelVisible = true,
  horizontalLineLabelVisible = false,
  showDateInTooltip = false,
  uniformDistribution = false,
  disableAutoRange = false,
  unit = '',
  beginAtZero = false,
  showPointMarkers = false,
  height = 240,
}: LightWeightLineChartProps): JSX.Element => {
  const chartContainerRef = useRef<HTMLDivElement | null>(null)
  const lineSeriesRef = useRef<LineSeriesApi[]>([])
  const initResizedRef = useRef(false)
  const toolTipRef = useRef<HTMLDivElement | null>(null)
  const [showTooltip, setShowTooltip] = useState(false)
  const seriesToDatasetMap = useRef<Map<LineSeriesApi, LineDataset>>(new Map())
  const outerWrapperRef = useRef<HTMLDivElement>(null)
  const didZoomRef = useRef(false)
  const userHasZoomedRef = useRef(false)
  const isUpdatingRangeRef = useRef(false)
  const lastTimelineRef = useRef<string | undefined>(undefined)
  const priceScaleWidthCache = useRef<Map<number, number>>(new Map())
  const lastAppliedPriceScaleWidth = useRef(0)

  const chartRef = useRef<IChartApi | null>(null)
  const handleChartRef = (apiRef?: IChartApi): void => {
    const api = apiRef ?? null
    if (providedChartRef) {
      providedChartRef.current = api
    }
    chartRef.current = api
  }

  // lightweight-charts is loaded lazily so it lands in its own async chunk and
  // is kept out of a consumer's initial bundle until a line chart renders.
  // Until it resolves there is no chart and no series, so every effect below
  // that talks to the chart lists `createChart` as a dependency: it has to run
  // again once the chart exists, or static data is never drawn.
  const [createChart, setCreateChart] = useState<
    typeof import('lightweight-charts').createChart | null
  >(null)
  useEffect(() => {
    let active = true
    void import('lightweight-charts').then((m) => {
      if (active) {
        setCreateChart(() => m.createChart)
      }
    })
    return () => {
      active = false
    }
  }, [])

  const debouncedResetTimeScale = useMemo(
    () =>
      _debounce(() => {
        chartRef.current?.timeScale().fitContent()
      }, 250),
    [],
  )

  useEffect(() => {
    window.addEventListener('resize', debouncedResetTimeScale)
    return () => {
      window.removeEventListener('resize', debouncedResetTimeScale)
    }
  }, [])

  const chartOptions = useMemo(
    () => ({
      height,
      autoSize: true,
      layout: {
        textColor: CHART_COLORS.WHITE_ALPHA_06,
        background: {
          type: 'solid',
          color: backgroundColor,
        },
        attributionLogo: false, // Hide the TradingView logo
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: CHART_COLORS.WHITE_ALPHA_01, visible: true },
      },
      localization: {
        priceFormatter: priceFormatter || yTicksFormatter,
        ...(customDateFormat && {
          timeFormatter: (timestamp: number) => {
            const date = new Date(timestamp * 1000)

            return format(date, customDateFormat)
          },
        }),
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        borderColor: CHART_COLORS.WHITE_ALPHA_02,
        uniformDistribution,
        ...(customDateFormat && {
          tickMarkFormatter: (timestamp: number) => {
            // Check if timestamp is valid before processing
            if (
              typeof timestamp !== 'number' ||
              Number.isNaN(timestamp) ||
              !Number.isFinite(timestamp)
            ) {
              return ''
            }

            const date = new Date(timestamp * 1000)

            // Validate date before formatting
            if (Number.isNaN(date.getTime())) {
              return ''
            }

            return format(date, customDateFormat)
          },
        }),
      },
      crosshair: {
        vertLine: {
          color: CHART_COLORS.WHITE_ALPHA_02,
          labelVisible: verticalLineLabelVisible,
        },
        horzLine: {
          visible: false,
          labelVisible: horizontalLineLabelVisible,
        },
      },
      // @NOTE: This is to disable yAxis zooming and panning.
      handleScale: {
        pinch: true,
        axisPressedMouseMove: {
          time: true,
          price: false,
        },
      },
      leftPriceScale: {
        visible: true,
        borderVisible: false,
        minimumWidth: 50,
        scaleMargins: {
          top: 0.2,
          bottom: 0.1,
        },
        ticksVisible: true,
      },
      rightPriceScale: {
        visible: false,
      },
    }),
    [
      height,
      backgroundColor,
      customDateFormat,
      horizontalLineLabelVisible,
      priceFormatter,
      uniformDistribution,
      verticalLineLabelVisible,
      yTicksFormatter,
    ],
  )

  const { minMove, precision } = priceFormat ?? {}
  const seriesPriceFormat = useMemo(
    () =>
      _isNil(minMove) && _isNil(precision)
        ? DEFAULT_PRICE_FORMAT
        : {
            type: 'price' as const,
            ...(!_isNil(minMove) && { minMove }),
            ...(!_isNil(precision) && { precision }),
          },
    [minMove, precision],
  )

  const totalDataPoints =
    _max(_map(data?.datasets ?? [], ({ data }) => (_isArray(data) ? data.length : 0))) ?? 0

  useEffect(() => {
    if (!createChart) {
      return
    }

    if (!chartRef?.current && chartContainerRef.current) {
      if (chartRef) {
        handleChartRef(
          createChart(
            chartContainerRef.current,
            chartOptions as Parameters<typeof import('lightweight-charts').createChart>[1],
          ),
        )
      }
    }

    if (!chartRef?.current) {
      return
    }

    const datasetCount = _size(data.datasets)

    const seriesMatchesData = (): boolean => {
      if (lineSeriesRef.current.length !== datasetCount) {
        return false
      }
      for (let i = 0; i < datasetCount; i++) {
        const ds = data.datasets[i]
        const series = lineSeriesRef.current[i]
        if (!ds || !series) {
          return false
        }
        const mapped = seriesToDatasetMap.current.get(series)
        if (!mapped) {
          return false
        }
        if (mapped.label !== ds.label) {
          return false
        }
        if (
          resolveChartLegendStrokeColor(mapped.borderColor) !==
          resolveChartLegendStrokeColor(ds.borderColor)
        ) {
          return false
        }
      }
      return true
    }

    const removeAllSeries = (): void => {
      if (!chartRef.current) {
        return
      }
      for (const series of [...lineSeriesRef.current]) {
        chartRef.current.removeSeries(series)
        seriesToDatasetMap.current.delete(series)
      }
      lineSeriesRef.current = []
    }

    const addSeriesForDataset = (dataset: LineDataset): void => {
      if (!chartRef.current) {
        return
      }
      const lineColor = resolveChartLegendStrokeColor(dataset.borderColor)
      const lineSeriesOptions: Parameters<IChartApi['addLineSeries']>[0] = {
        color: lineColor,
        ...(dataset.borderWidth && { lineWidth: dataset.borderWidth as 1 | 2 | 3 | 4 }),
        lineStyle: LINE_STYLE[dataset.lineStyle ?? 'solid'],
        priceFormat: seriesPriceFormat,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceLineVisible: false,
        pointMarkersVisible: showPointMarkers,
      }
      lineSeriesOptions.autoscaleInfoProvider = autoscaleProvider(beginAtZero)
      const lineSeries = chartRef.current.addLineSeries(lineSeriesOptions)
      lineSeriesRef.current.push(lineSeries)
      seriesToDatasetMap.current.set(lineSeries, dataset)
    }

    if (!seriesMatchesData()) {
      removeAllSeries()
      for (let i = 0; i < datasetCount; i++) {
        const dataset = data.datasets[i]
        if (dataset) {
          addSeriesForDataset(dataset)
        }
      }
    } else {
      for (let i = 0; i < datasetCount; i++) {
        const ds = data.datasets[i]
        const series = lineSeriesRef.current[i]
        if (!ds || !series) {
          continue
        }
        series.applyOptions({
          visible: ds.visible !== false,
          color: resolveChartLegendStrokeColor(ds.borderColor),
          lineStyle: LINE_STYLE[ds.lineStyle ?? 'solid'],
          priceFormat: seriesPriceFormat,
        })
        seriesToDatasetMap.current.set(series, ds)
      }
    }
  }, [
    createChart,
    chartRef,
    data.datasets,
    data,
    priceFormatter,
    yTicksFormatter,
    chartOptions,
    beginAtZero,
    showPointMarkers,
    seriesPriceFormat,
  ])

  const resetPriceScaleWidth = (): void => {
    lastAppliedPriceScaleWidth.current = 0
    priceScaleWidthCache.current.clear()
    chartRef?.current?.priceScale('left').applyOptions({ minimumWidth: 50 })
  }

  useEffect(() => {
    if (chartRef?.current) {
      chartRef.current.applyOptions(chartOptions as Parameters<IChartApi['applyOptions']>[0])
    }
  }, [chartOptions, chartRef])

  const handleCrosshairMove = (param: Parameters<MouseEventHandler<Time>>[0] | null): void => {
    if (!param || !param.seriesData || !toolTipRef?.current) {
      if (chartRef?.current) {
        resetPriceScaleWidth()
      }
      setShowTooltip(false)
      return
    }

    const seriesDataArray = Array.from(param.seriesData.entries())
    if (seriesDataArray.length === 0) {
      if (chartRef?.current) {
        resetPriceScaleWidth()
      }
      setShowTooltip(false)
      return
    }

    const content = buildTooltipContent({
      seriesData: param.seriesData,
      seriesToDatasetMap: seriesToDatasetMap.current,
      yTicksFormatter,
      unit,
      customLabel,
      showDateInTooltip,
      skipMinWidth,
    })

    if (!content) {
      setShowTooltip(false)
      return
    }

    if (toolTipRef.current) {
      toolTipRef.current.replaceChildren(content)
    }

    // Position tooltip relative to chart - use actual mouse position
    if (toolTipRef.current && outerWrapperRef.current) {
      const tooltipElement = toolTipRef.current
      const {
        top: outerWrapperTop,
        left: outerWrapperLeft,
        width: outerWrapperWidth,
        height: outerWrapperHeight,
      } = outerWrapperRef.current.getBoundingClientRect()

      // Get cursor position - prefer sourceEvent (actual mouse), fallback to param.point
      let cursorX: number
      let cursorY: number

      if (param.sourceEvent) {
        const { clientX, clientY } = param.sourceEvent
        cursorX = clientX - outerWrapperLeft
        cursorY = clientY - outerWrapperTop
      } else if (param.point) {
        cursorX = param.point.x
        cursorY = param.point.y
      } else {
        setShowTooltip(false)
        return
      }

      tooltipElement.style.position = 'absolute'
      tooltipElement.style.visibility = 'hidden'
      tooltipElement.style.display = 'block'

      // Force a reflow to get accurate dimensions
      const { width: tooltipWidth, height: tooltipHeight } = tooltipElement.getBoundingClientRect()

      // Check if tooltip fits on the right side of cursor
      const fitsOnRight = cursorX + GAP + tooltipWidth <= outerWrapperWidth

      // Position tooltip away from cursor
      let left: number
      if (fitsOnRight) {
        left = cursorX + GAP
      } else {
        left = cursorX - tooltipWidth - GAP
      }

      // Keep within horizontal bounds
      if (left < OFFSET) {
        left = OFFSET
      }
      if (left + tooltipWidth > outerWrapperWidth - OFFSET) {
        left = outerWrapperWidth - tooltipWidth - OFFSET
      }

      // Vertical position
      let top = cursorY

      // Keep within vertical bounds
      if (top < OFFSET) {
        top = OFFSET
      }
      if (top + tooltipHeight > outerWrapperHeight - OFFSET) {
        top = outerWrapperHeight - tooltipHeight - OFFSET
      }

      tooltipElement.style.left = `${left}px`
      tooltipElement.style.top = `${top}px`
      tooltipElement.style.visibility = 'visible'
    }

    setShowTooltip(true)
  }

  useEffect(() => {
    if (!chartRef?.current) return
    chartRef.current.subscribeCrosshairMove(handleCrosshairMove)
    return () => {
      if (chartRef?.current) {
        chartRef.current.unsubscribeCrosshairMove(handleCrosshairMove)
      }
    }
  }, [chartRef, handleCrosshairMove])

  useEffect(() => {
    if (!chartRef?.current) return

    const timeScale = chartRef.current.timeScale()
    const handleVisibleRangeChange = (): void => {
      if (!isUpdatingRangeRef.current && initResizedRef.current) {
        userHasZoomedRef.current = true
      }
    }

    timeScale.subscribeVisibleLogicalRangeChange(handleVisibleRangeChange)

    return () => {
      timeScale.unsubscribeVisibleLogicalRangeChange(handleVisibleRangeChange)
    }
  }, [chartRef, createChart])

  const updateVisibleRange = useCallback(() => {
    if (!chartRef?.current) return

    if (disableAutoRange) return

    if (!_isEqual(timeline, lastTimelineRef.current)) {
      didZoomRef.current = false
      userHasZoomedRef.current = false
      lastTimelineRef.current = timeline
    }

    if (userHasZoomedRef.current) {
      return
    }

    if (totalDataPoints === 0) return

    isUpdatingRangeRef.current = true

    if (shouldResetZoom && !didZoomRef.current && chartRef.current) {
      const visiblePoints = timeline ? getVisibleDataPointsForTimeline(timeline) : totalDataPoints

      if (visiblePoints < totalDataPoints) {
        const fromIndex = totalDataPoints - visiblePoints
        const toIndex = totalDataPoints - 1
        chartRef.current.timeScale().setVisibleLogicalRange({ from: fromIndex, to: toIndex })
      } else {
        chartRef.current.timeScale().fitContent()
      }
      didZoomRef.current = true
    }

    isUpdatingRangeRef.current = false
  }, [chartRef, disableAutoRange, totalDataPoints, shouldResetZoom, timeline])

  useEffect(() => {
    // Use browser's current timezone offset for consistent time display
    // Only apply offset if fixedTimezone is provided, otherwise timestamps are already in local time
    const currentTimezoneOffset = fixedTimezone ? getTimezoneOffset(fixedTimezone) : 0

    _forEach(data.datasets, ({ data: datasetData, visible, borderColor }, index) => {
      if (_isArray(datasetData)) {
        const formattedData = _map(datasetData, ({ x, y }) => ({
          time: _round((x + currentTimezoneOffset) / 1000) as Time,

          value: _isNil(y) ? undefined : skipRound ? y : _round(y, roundPrecision || 0),
        }))
        const lineColor = resolveChartLegendStrokeColor(borderColor)
        lineSeriesRef.current[index]?.setData(formattedData as LineData<Time>[])
        lineSeriesRef.current[index]?.applyOptions({
          visible,
          color: lineColor,
        })
      }
    })

    // Use requestAnimationFrame to ensure chart has processed the data before setting visible range
    if (shouldResetZoom) {
      requestAnimationFrame(() => {
        updateVisibleRange()
      })
    }
  }, [
    createChart,
    data.datasets,
    fixedTimezone,
    skipRound,
    roundPrecision,
    shouldResetZoom,
    updateVisibleRange,
  ])

  useEffect(() => {
    updateVisibleRange()
  }, [timeline, updateVisibleRange])

  useEffect(() => {
    if (chartRef?.current && disableAutoRange) {
      if (totalDataPoints === 0) return
      chartRef.current.timeScale().fitContent()
    }
  }, [disableAutoRange, totalDataPoints])

  // Initial visible range setup after chart is ready
  useEffect(() => {
    if (!initResizedRef.current && chartRef?.current) {
      initResizedRef.current = true
      // Use requestAnimationFrame to ensure chart is fully rendered
      requestAnimationFrame(() => {
        updateVisibleRange()
      })
    }
  }, [chartRef, createChart, updateVisibleRange])

  return (
    <div
      className={cn('mdk-lw-line-chart-wrapper', 'mdk-lw-line-chart-wrapper-outer')}
      ref={outerWrapperRef}
    >
      <div className={cn('mdk-lw-line-chart-wrapper')} ref={chartContainerRef} />
      <div
        className={cn('mdk-lw-line-chart-tooltip', {
          'mdk-lw-line-chart-tooltip--no-min-width': skipMinWidth,
        })}
        ref={toolTipRef}
        // oxlint-disable-next-line react/forbid-dom-props -- the crosshair handler also writes display imperatively, so React must own the reset; a class could not override the inline value
        style={{
          display: showTooltip ? 'block' : 'none',
        }}
      />
    </div>
  )
}

/**
 * Customisable time-series line chart built on `lightweight-charts`, with
 * built-in zoom, tooltip, and legend. Data is passed via props; the
 * component does no fetching.
 *
 * @category charts
 * @domain generic
 * @tier agent-ready
 */
export const LineChart = withErrorBoundary(LightWeightLineChart, 'LightWeightLineChart')
export * from './types'
