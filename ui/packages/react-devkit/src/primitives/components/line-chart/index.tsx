import { format } from 'date-fns/format'
import { getTimezoneOffset } from 'date-fns-tz'
import type {
  DeepPartial,
  IChartApi,
  ISeriesApi,
  LineData,
  LineStyleOptions,
  MouseEventHandler,
  SeriesOptionsCommon,
  Time,
} from 'lightweight-charts'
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
  formatTimeTickMark,
  getVisibleDataPointsForTimeline,
  padEdgeTickLabel,
} from './line-chart.utils'
import {
  CHART_COLORS,
  DEFAULT_PRICE_FORMAT,
  DEFAULT_SCALE_MARGINS,
  GAP,
  LINE_STYLE,
  OFFSET,
} from './line-chart.constants'
import { withErrorBoundary } from '../error-boundary'
import { cn } from '../../utils'
import { getAreaFillColors, resolveChartLegendStrokeColor } from '../../utils/chart-options'
import type { LightWeightLineChartProps, LineDataset, LineSeriesApi } from './types'

/** The color options of a line series. */
const lineColorOf = (dataset: LineDataset): { color: string } => ({
  color: resolveChartLegendStrokeColor(dataset.borderColor),
})

/** The color options of an area series: the line, and the fill under it. */
const areaColorsOf = (
  dataset: LineDataset,
): { lineColor: string; topColor: string; bottomColor: string } => ({
  lineColor: resolveChartLegendStrokeColor(dataset.borderColor),
  ...getAreaFillColors(dataset.borderColor, dataset.fillOpacity),
})

/** The options a line and an area series share. */
type SharedSeriesOptions = DeepPartial<
  Pick<LineStyleOptions, 'lineStyle' | 'lineWidth'> & SeriesOptionsCommon
>

// lightweight-charts' own defaults for the options below. `applyOptions` merges,
// so an option that is simply left out keeps whatever was applied last: a value
// that is cleared has to be sent back as its default.
const DEFAULT_LINE_WIDTH = 3
const DEFAULT_FONT_SIZE = 12
const DEFAULT_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif"

/**
 * A dataset's `borderWidth` as series options, or lightweight-charts' default
 * width without one. Its type allows whole pixels only, but the renderer draws
 * any width, so a fractional one such as 1.5 is passed as is.
 */
const lineWidthOf = (dataset: LineDataset): Pick<SharedSeriesOptions, 'lineWidth'> => ({
  lineWidth: (dataset.borderWidth || DEFAULT_LINE_WIDTH) as LineStyleOptions['lineWidth'],
})

/** Fewest time points an edge-to-edge plot needs: two slots span the plot at most. */
const EDGE_TO_EDGE_MIN_POINTS = 3

/**
 * Applies options to a dataset's series together with its colors, which a line
 * and an area name differently (`color` against `lineColor` and its fill).
 */
const applySeriesOptions = (
  series: LineSeriesApi,
  dataset: LineDataset,
  options: SharedSeriesOptions,
): void => {
  if (dataset.fill) {
    ;(series as ISeriesApi<'Area', Time>).applyOptions({ ...options, ...areaColorsOf(dataset) })
  } else {
    ;(series as ISeriesApi<'Line', Time>).applyOptions({ ...options, ...lineColorOf(dataset) })
  }
}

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
  skipFinerTimeLabels = false,
  chartStyle,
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
  // The first and last time on the time scale (seconds), for the edge labels of an
  // edge-to-edge chart
  const edgeTimesRef = useRef<{ first: number; last: number } | null>(null)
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

  const {
    fontFamily,
    fontSize,
    textColor,
    gridColor,
    axisLineColor,
    boldTimeLabels,
    scaleMargins,
    edgeToEdge = false,
  } = chartStyle ?? {}
  const scaleMarginTop = scaleMargins?.top ?? DEFAULT_SCALE_MARGINS.top
  const scaleMarginBottom = scaleMargins?.bottom ?? DEFAULT_SCALE_MARGINS.bottom

  // Time points on the time scale: every distinct `x` of every dataset, gaps included.
  // Counted in whole seconds, as the series are plotted: two samples inside the
  // same second share one slot.
  const timePointCount = useMemo(() => {
    const times = new Set<number>()
    _forEach(data?.datasets, ({ data: points }) => {
      _forEach(points, ({ x }) => {
        times.add(_round(x / 1000))
      })
    })
    return times.size
  }, [data?.datasets])

  /**
   * Shows the logical range from `from` to `to`. Edge to edge, the range is
   * pulled in half a slot at each end, so the first and last points sit on the
   * plot's edges instead of in the middle of their slots.
   */
  const showLogicalRange = (from: number, to: number): void => {
    const timeScale = chartRef.current?.timeScale()
    if (!timeScale) return
    timeScale.setVisibleLogicalRange(
      edgeToEdge && to - from >= EDGE_TO_EDGE_MIN_POINTS - 1
        ? { from: from + 0.5, to: to - 0.5 }
        : { from, to },
    )
  }

  /** Fits the whole series: `fitContent`, or edge to edge when `chartStyle.edgeToEdge` is set. */
  const fitTimeScale = (): void => {
    if (edgeToEdge && timePointCount >= EDGE_TO_EDGE_MIN_POINTS) {
      showLogicalRange(0, timePointCount - 1)
      return
    }
    chartRef.current?.timeScale().fitContent()
  }
  // The latest helpers, for callbacks that outlive a render (the debounced resize, the
  // memoised range update) without being rebuilt each time the data changes
  const fitTimeScaleRef = useRef(fitTimeScale)
  fitTimeScaleRef.current = fitTimeScale
  const showLogicalRangeRef = useRef(showLogicalRange)
  showLogicalRangeRef.current = showLogicalRange

  const debouncedResetTimeScale = useMemo(
    () =>
      _debounce(() => {
        fitTimeScaleRef.current()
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
        textColor: textColor ?? CHART_COLORS.WHITE_ALPHA_06,
        fontFamily: fontFamily || DEFAULT_FONT_FAMILY,
        fontSize: fontSize || DEFAULT_FONT_SIZE,
        background: {
          type: 'solid',
          color: backgroundColor,
        },
        attributionLogo: false, // Hide the TradingView logo
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: gridColor ?? CHART_COLORS.WHITE_ALPHA_01, visible: true },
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
        borderColor: axisLineColor ?? CHART_COLORS.WHITE_ALPHA_02,
        uniformDistribution,
        allowBoldLabels: boldTimeLabels !== false,
        // Keeps an edge-to-edge range when the chart is resized, where a resize would
        // otherwise keep the slot width and lose the edges
        lockVisibleTimeRangeOnResize: Boolean(edgeToEdge),
        ...(customDateFormat && {
          tickMarkFormatter: (timestamp: number, tickMarkType: number) => {
            const label = formatTimeTickMark(
              timestamp,
              tickMarkType,
              customDateFormat,
              skipFinerTimeLabels,
            )
            const edges = edgeTimesRef.current
            if (!edgeToEdge || !edges || !label) return label
            // Edge to edge the first and last points sit on the plot's edges, where a label
            // centered on its point would be cut in half: pad it so its text starts (first)
            // or ends (last) at the point and stays whole
            const font = chartRef.current?.options().layout
            if (timestamp === edges.first) return padEdgeTickLabel(label, 'start', font)
            if (timestamp === edges.last) return padEdgeTickLabel(label, 'end', font)
            return label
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
          top: scaleMarginTop,
          bottom: scaleMarginBottom,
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
      skipFinerTimeLabels,
      textColor,
      fontFamily,
      fontSize,
      gridColor,
      axisLineColor,
      boldTimeLabels,
      edgeToEdge,
      scaleMarginTop,
      scaleMarginBottom,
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
        // A line and an area are different series types, so a changed `fill` rebuilds.
        if (!!mapped.fill !== !!ds.fill) {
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
      const sharedOptions = {
        ...lineWidthOf(dataset),
        lineStyle: LINE_STYLE[dataset.lineStyle ?? 'solid'],
        priceFormat: seriesPriceFormat,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceLineVisible: false,
        pointMarkersVisible: showPointMarkers,
        autoscaleInfoProvider: autoscaleProvider(beginAtZero),
      }
      const lineSeries: LineSeriesApi = dataset.fill
        ? chartRef.current.addAreaSeries({ ...sharedOptions, ...areaColorsOf(dataset) })
        : chartRef.current.addLineSeries({ ...sharedOptions, ...lineColorOf(dataset) })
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
        applySeriesOptions(series, ds, {
          visible: ds.visible !== false,
          lineStyle: LINE_STYLE[ds.lineStyle ?? 'solid'],
          ...lineWidthOf(ds),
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
        showLogicalRangeRef.current(fromIndex, toIndex)
      } else {
        fitTimeScaleRef.current()
      }
      didZoomRef.current = true
    }

    isUpdatingRangeRef.current = false
  }, [chartRef, disableAutoRange, totalDataPoints, shouldResetZoom, timeline])

  useEffect(() => {
    // Use browser's current timezone offset for consistent time display
    // Only apply offset if fixedTimezone is provided, otherwise timestamps are already in local time
    const currentTimezoneOffset = fixedTimezone ? getTimezoneOffset(fixedTimezone) : 0
    let firstTime = Infinity
    let lastTime = -Infinity

    _forEach(data.datasets, (dataset, index) => {
      const { data: datasetData, visible } = dataset
      if (_isArray(datasetData)) {
        const formattedData = _map(datasetData, ({ x, y }) => {
          const time = _round((x + currentTimezoneOffset) / 1000)
          firstTime = Math.min(firstTime, time)
          lastTime = Math.max(lastTime, time)
          return {
            time: time as Time,
            value: _isNil(y) ? undefined : skipRound ? y : _round(y, roundPrecision || 0),
          }
        })
        const series = lineSeriesRef.current[index]
        if (series) {
          series.setData(formattedData as LineData<Time>[])
          applySeriesOptions(series, dataset, { visible })
        }
      }
    })

    if (edgeToEdge) {
      const previous = edgeTimesRef.current
      edgeTimesRef.current = Number.isFinite(firstTime)
        ? { first: firstTime, last: lastTime }
        : null
      // Time-axis labels are cached by time, so a point that stops being an edge would keep
      // its padded label: applying time-scale options clears the cache
      if (
        previous?.first !== edgeTimesRef.current?.first ||
        previous?.last !== edgeTimesRef.current?.last
      ) {
        chartRef.current?.timeScale().applyOptions({})
      }
    }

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
    edgeToEdge,
  ])

  useEffect(() => {
    updateVisibleRange()
  }, [timeline, updateVisibleRange])

  useEffect(() => {
    if (chartRef?.current && disableAutoRange) {
      if (totalDataPoints === 0) return
      fitTimeScale()
    }
  }, [disableAutoRange, totalDataPoints])

  // Edge to edge with `disableAutoRange`, the chart is fitted once it exists and whenever its
  // time points or the setting change. Without the setting lightweight-charts' own edge
  // clamping fits a new chart, with the half-slot inset this setting removes.
  useEffect(() => {
    if (!edgeToEdge || !disableAutoRange || !chartRef?.current) return
    if (timePointCount === 0) return
    fitTimeScale()
  }, [createChart, edgeToEdge, disableAutoRange, timePointCount])

  // `edgeToEdge` switched on or off on a chart that is already showing: the range it was
  // given was fitted the other way, so fit it again. A range the user zoomed or panned to
  // is theirs and is left alone.
  const fittedEdgeToEdgeRef = useRef(edgeToEdge)
  useEffect(() => {
    if (fittedEdgeToEdgeRef.current === edgeToEdge) return
    fittedEdgeToEdgeRef.current = edgeToEdge
    if (!chartRef?.current || timePointCount === 0 || userHasZoomedRef.current) return
    if (disableAutoRange) {
      fitTimeScale()
      return
    }
    didZoomRef.current = false
    updateVisibleRange()
  }, [edgeToEdge])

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
 * Customizable time-series line chart built on `lightweight-charts`, with
 * built-in zoom, tooltip, and legend. Data is passed via props; the
 * component does no fetching.
 *
 * @category charts
 * @domain generic
 * @tier agent-ready
 */
export const LineChart = withErrorBoundary(LightWeightLineChart, 'LightWeightLineChart')
export * from './types'
