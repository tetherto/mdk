import { describe, expect, it, vi } from 'vitest'

import {
  buildBarChartData,
  buildBarChartOptions,
  canvasLabel,
  colorWithAlpha,
  computeStats,
  defaultChartOptions,
  formatMinMaxAvg,
  getChartLegendItemStyles,
  getDatasetValues,
  makeBarGradient,
  resolveChartLegendStrokeColor,
  resolveCssColor,
  resolveLineSeriesColor,
  standardBarChartScalesXY,
} from '../chart-options'
import { buildChartTooltip } from '../chart-tooltip'

// The real tooltip builder, wrapped so a test can read the config it was handed
vi.mock('../chart-tooltip', async (importActual) => {
  const actual = await importActual<typeof import('../chart-tooltip')>()
  return { ...actual, buildChartTooltip: vi.fn(actual.buildChartTooltip) }
})

describe('standardBarChartScalesXY', () => {
  it('enables both axes with expected layout flags', () => {
    expect(standardBarChartScalesXY.x.display).toBe(true)
    expect(standardBarChartScalesXY.x.beginAtZero).toBe(true)
    expect(standardBarChartScalesXY.y.display).toBe(true)
    expect(standardBarChartScalesXY.y.grid?.display).toBe(true)
  })
})

describe('computeStats', () => {
  it('computes min, max, avg from array', () => {
    expect(computeStats([1, 2, 3, 4, 5])).toEqual({
      min: 1,
      max: 5,
      avg: 3,
    })
  })

  it('handles single value', () => {
    expect(computeStats([42])).toEqual({
      min: 42,
      max: 42,
      avg: 42,
    })
  })

  it('returns zeros for empty array', () => {
    expect(computeStats([])).toEqual({
      min: 0,
      max: 0,
      avg: 0,
    })
  })

  it('handles negative values', () => {
    expect(computeStats([-5, -2, -10])).toEqual({
      min: -10,
      max: -2,
      avg: -5.666666666666667,
    })
  })
})

describe('formatMinMaxAvg', () => {
  it('formats each stat with the provided formatter', () => {
    const stats = computeStats([10, 20, 30])
    expect(
      formatMinMaxAvg(stats, (value, key) => (key === 'avg' ? `~${value}` : String(value))),
    ).toEqual({
      min: '10',
      max: '30',
      avg: '~20',
    })
  })
})

describe('getDatasetValues', () => {
  it('extracts all numeric values from datasets', () => {
    const datasets = [{ data: [1, 2, null, 3] }, { data: [4, null, 5] }]
    expect(getDatasetValues(datasets)).toEqual([1, 2, 3, 4, 5])
  })

  it('returns empty array for empty datasets', () => {
    expect(getDatasetValues([])).toEqual([])
  })

  it('filters out null values', () => {
    const datasets = [{ data: [null, null, 1, null, 2] }]
    expect(getDatasetValues(datasets)).toEqual([1, 2])
  })
})

describe('getChartLegendItemStyles', () => {
  it('matches BarChart legend swatch and label colors when visible', () => {
    expect(getChartLegendItemStyles('#59E8E8')).toEqual({
      fill: 'rgba(89, 232, 232, 0.2)',
      stroke: '#59E8E8',
      labelColor: 'rgba(255, 255, 255, 0.7)',
    })
  })

  it('dims swatch and label when hidden', () => {
    const hidden = getChartLegendItemStyles('rgb(34, 197, 94)', true)
    expect(hidden.stroke).toBe('rgba(34, 197, 94, 0.3)')
    expect(hidden.fill).toBe('rgba(34, 197, 94, 0.06)')
    expect(hidden.labelColor).toBe('rgba(255, 255, 255, 0.21)')
  })

  it('applies semi-transparent fill for CSS named colors when visible', () => {
    expect(getChartLegendItemStyles('red')).toEqual({
      fill: 'rgba(255, 0, 0, 0.2)',
      stroke: '#ff0000',
      labelColor: 'rgba(255, 255, 255, 0.7)',
    })
  })
})

describe('resolveChartLegendStrokeColor', () => {
  it('matches visible legend stroke', () => {
    expect(resolveChartLegendStrokeColor('#4ade80')).toBe(
      getChartLegendItemStyles('#4ade80', false).stroke,
    )
  })
})

describe('resolveLineSeriesColor', () => {
  it('returns undefined for empty input', () => {
    expect(resolveLineSeriesColor(undefined)).toBeUndefined()
    expect(resolveLineSeriesColor('   ')).toBeUndefined()
  })

  it('matches legend stroke for hex colors', () => {
    const color = '#4ade80'
    expect(resolveLineSeriesColor(color)).toBe(getChartLegendItemStyles(color).stroke)
  })
})

describe('resolveCssColor', () => {
  it('resolves common named colors to hex', () => {
    expect(resolveCssColor('red')).toBe('#ff0000')
    expect(resolveCssColor('lightblue')).toBe('#add8e6')
  })

  it('passes through hex and rgb', () => {
    expect(resolveCssColor('#59E8E8')).toBe('#59E8E8')
    expect(resolveCssColor('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)')
  })
})

describe('colorWithAlpha', () => {
  it('adds alpha to hex color (6 digits)', () => {
    expect(colorWithAlpha('#FF0000', 0.5)).toBe('#FF000080')
  })

  it('adds alpha to hex color (9 digits with existing alpha)', () => {
    expect(colorWithAlpha('#FF0000FF', 0.5)).toBe('#FF000080')
  })

  it('adds alpha to hsl color', () => {
    expect(colorWithAlpha('hsl(0, 100%, 50%)', 0.5)).toBe('hsla(0, 100%, 50%, 0.5)')
  })

  it('adds alpha to rgb color', () => {
    expect(colorWithAlpha('rgb(255, 0, 0)', 0.75)).toBe('rgba(255, 0, 0, 0.75)')
  })

  it('adds alpha to space-separated hsl', () => {
    expect(colorWithAlpha('hsl(180 70% 50%)', 0.25)).toBe('hsla(180, 70%, 50%, 0.25)')
  })

  it('adds alpha to rgba and drops existing alpha', () => {
    expect(colorWithAlpha('rgba(34, 197, 94, 0.1)', 0.25)).toBe('rgba(34, 197, 94, 0.25)')
  })

  it('returns original for non-string input', () => {
    expect(colorWithAlpha(123 as unknown as string, 0.5)).toBe(123)
  })

  it('returns original for unknown format', () => {
    expect(colorWithAlpha('unknown', 0.5)).toBe('unknown')
  })

  it('handles full opacity', () => {
    expect(colorWithAlpha('#00FF00', 1)).toBe('#00FF00ff')
  })

  it('handles zero opacity', () => {
    expect(colorWithAlpha('#0000FF', 0)).toBe('#0000FF00')
  })
})

describe('makeBarGradient', () => {
  it('creates vertical gradient for default indexAxis', () => {
    const mockChart = {
      chartArea: { top: 0, bottom: 100, left: 0, right: 100 },
      ctx: {
        createLinearGradient: vi.fn().mockReturnValue({
          addColorStop: vi.fn(),
        }),
      },
      config: { options: {} },
    }

    const result = makeBarGradient({ chart: mockChart as any }, '#FF0000', {
      top: 0.8,
      bottom: 0.2,
    })

    expect(mockChart.ctx.createLinearGradient).toHaveBeenCalledWith(0, 0, 0, 100)
    expect(result).toHaveProperty('addColorStop')
  })

  it('creates horizontal gradient for horizontal bar chart', () => {
    const mockChart = {
      chartArea: { top: 0, bottom: 100, left: 0, right: 100 },
      ctx: {
        createLinearGradient: vi.fn().mockReturnValue({
          addColorStop: vi.fn(),
        }),
      },
      config: { options: { indexAxis: 'y' } },
    }

    makeBarGradient({ chart: mockChart as any }, '#FF0000')

    expect(mockChart.ctx.createLinearGradient).toHaveBeenCalledWith(0, 0, 100, 0)
  })

  it('returns base color when chartArea is missing', () => {
    const mockChart = {
      chartArea: null,
      ctx: { createLinearGradient: vi.fn() },
      config: { options: {} },
    }

    const result = makeBarGradient({ chart: mockChart as any }, '#FF0000')
    expect(result).toBe('#FF0000')
  })
})

describe('buildBarChartData', () => {
  it('builds datasets from series with explicit labels', () => {
    const input = {
      labels: ['A', 'B', 'C'],
      series: [{ label: 'Series 1', values: [10, 20, 30], color: '#FF0000' }],
    }

    const result = buildBarChartData(input)

    expect(result.labels).toEqual(['A', 'B', 'C'])
    expect(result.datasets).toHaveLength(1)
    expect(result.datasets[0]).toMatchObject({
      type: 'bar',
      label: 'Series 1',
      data: [10, 20, 30],
      borderColor: '#FF0000',
    })
  })

  it('derives labels from object values', () => {
    const input = {
      series: [{ label: 'Series 1', values: { A: 10, B: 20 } }],
    }

    const result = buildBarChartData(input)

    expect(result.labels).toContain('A')
    expect(result.labels).toContain('B')
  })

  it('handles mixed series, lines, and constants', () => {
    const input = {
      labels: ['A', 'B'],
      series: [{ label: 'Bar', values: [10, 20] }],
      lines: [{ label: 'Line', values: [15, 25] }],
      constants: [{ label: 'Threshold', value: 18, color: '#00FF00' }],
    }

    const result = buildBarChartData(input)

    expect(result.datasets).toHaveLength(3)
    expect(result.datasets[0]?.type).toBe('bar')
    expect(result.datasets[1]?.type).toBe('line')
    expect(result.datasets[2]?.type).toBe('line')
    expect(result.datasets[2]?.data).toEqual([18, 18])
  })

  it('handles stacked bars', () => {
    const input = {
      labels: ['A', 'B'],
      series: [
        { label: 'Stack 1', values: [10, 20], stack: 'group1' },
        { label: 'Stack 2', values: [5, 10], stack: 'group1' },
      ],
    }

    const result = buildBarChartData(input)

    expect(result.datasets[0]?.stack).toBe('group1')
    expect(result.datasets[1]?.stack).toBe('group1')
  })

  it('generates numeric labels when no labels provided and values are arrays', () => {
    const input = {
      series: [{ label: 'Series', values: [10, 20, 30] }],
    }

    const result = buildBarChartData(input)

    expect(result.labels).toEqual(['1', '2', '3'])
  })

  it('converts object values to array using labels', () => {
    const input = {
      labels: ['A', 'B', 'C'],
      series: [{ label: 'Series', values: { A: 10, C: 30 } }],
    }

    const result = buildBarChartData(input)

    expect(result.datasets[0]?.data).toEqual([10, null, 30])
  })
})

describe('buildBarChartData – gaps, fills, dashes and the right axis', () => {
  it('keeps null values as gaps, in an array or keyed by label', () => {
    const { datasets } = buildBarChartData({
      labels: ['a', 'b', 'c'],
      series: [{ label: 'S', values: [1, null, 3] }],
      lines: [{ label: 'L', values: { a: 2, c: null } }],
    })

    expect(datasets[0]?.data).toEqual([1, null, 3])
    expect(datasets[1]?.data).toEqual([2, null, null])
  })

  it('fills a solid series with its colour as given, edge-free, and marks it for BarChart', () => {
    const { datasets } = buildBarChartData({
      labels: ['a'],
      series: [
        { label: 'Solid', values: [1], color: '#ff000080', fill: 'solid' },
        { label: 'Gradient', values: [1], color: '#00ff00' },
      ],
    })

    expect(datasets[0]).toMatchObject({
      backgroundColor: '#ff000080',
      borderWidth: 0,
      _fill: 'solid',
    })
    expect(typeof datasets[1]?.backgroundColor).toBe('function')
    expect(datasets[1]).not.toHaveProperty('_fill')
  })

  it('dashes a dashed line and leaves others solid', () => {
    const { datasets } = buildBarChartData({
      labels: ['a'],
      series: [],
      lines: [
        { label: 'Nominal', values: [1], dashed: true },
        { label: 'Actual', values: [1] },
      ],
    })

    expect(datasets[0]?.borderDash).toEqual([6, 6])
    expect(datasets[1]).not.toHaveProperty('borderDash')
  })

  it('joins a line across a null unless it sets spanGaps: false', () => {
    const { datasets } = buildBarChartData({
      labels: ['a', 'b', 'c'],
      series: [],
      lines: [
        { label: 'Joined', values: [1, null, 3] },
        { label: 'Broken', values: [1, null, 3], spanGaps: false },
      ],
    })

    expect(datasets[0]?.spanGaps).toBe(true)
    expect(datasets[1]?.spanGaps).toBe(false)
    expect(datasets[1]?.data).toEqual([1, null, 3])
  })

  it('puts bars on the right axis when asked', () => {
    const { datasets } = buildBarChartData({
      labels: ['a'],
      series: [
        { label: 'Right', values: [1], yAxisID: 'y1' },
        { label: 'Left', values: [1] },
      ],
    })

    expect(datasets[0]?.yAxisID).toBe('y1')
    expect(datasets[1]).not.toHaveProperty('yAxisID')
  })
})

describe('buildBarChartOptions – yUnitPlacement', () => {
  it('titles the axes with their units by default', () => {
    const options = buildBarChartOptions({
      yUnit: 'PH/s',
      yRightUnit: '%',
      yRightTicksFormatter: String,
    })

    expect((options.scales?.y as any).title).toMatchObject({ display: true, text: 'PH/s' })
    expect((options.scales?.y1 as any).title).toMatchObject({ display: true, text: '%' })
    expect(options.plugins).not.toHaveProperty('axisUnits')
  })

  it("writes the units above the plot instead with 'top'", () => {
    const options = buildBarChartOptions({
      yUnit: 'PH/s',
      yRightUnit: '%',
      yRightTicksFormatter: String,
      yUnitPlacement: 'top',
    })

    expect((options.scales?.y as any).title).toBeUndefined()
    expect((options.scales?.y1 as any).title).toBeUndefined()
    expect((options.plugins as any).axisUnits).toEqual({ left: 'PH/s', right: '%' })
  })

  it('leaves the right unit out when there is no right axis, and the row out with no units', () => {
    expect(
      (
        buildBarChartOptions({ yUnit: 'MWh', yRightUnit: '%', yUnitPlacement: 'top' })
          .plugins as any
      ).axisUnits,
    ).toEqual({ left: 'MWh', right: undefined })
    expect(buildBarChartOptions({ yUnitPlacement: 'top' }).plugins).not.toHaveProperty('axisUnits')
  })
})

describe('buildBarChartOptions', () => {
  it('writes each axis unit once, as its title', () => {
    const result = buildBarChartOptions({
      yUnit: 'PH/s',
      yRightTicksFormatter: String,
      yRightUnit: 'W/TH/s',
    })
    const scales = result.scales as Record<string, { title?: { display: boolean; text: string } }>
    expect(scales.y?.title).toMatchObject({ display: true, text: 'PH/s' })
    expect(scales.y1?.title).toMatchObject({ display: true, text: 'W/TH/s' })
    expect(buildBarChartOptions({ yUnit: 'MWh', isHorizontal: true }).scales).toMatchObject({
      x: { title: { text: 'MWh' } },
    })
  })

  it('adds no axis title without a unit', () => {
    const scales = buildBarChartOptions().scales as Record<string, { title?: unknown }>
    expect(scales.y?.title).toBeUndefined()
  })

  it('limits the value axis ticks to the precision asked', () => {
    type Scales = Record<string, { ticks: { precision?: number } }>
    const scales = buildBarChartOptions({ yTicksPrecision: 0 }).scales as Scales
    expect(scales.y?.ticks.precision).toBe(0)
    expect(scales.x?.ticks.precision).toBeUndefined()
    const horizontal = buildBarChartOptions({ yTicksPrecision: 0, isHorizontal: true })
      .scales as Scales
    expect(horizontal.x?.ticks.precision).toBe(0)
    const defaults = buildBarChartOptions().scales as Scales
    expect(defaults.y?.ticks).not.toHaveProperty('precision')
  })

  it('limits the right axis ticks to their own precision', () => {
    type Scales = Record<string, { ticks: { precision?: number } }>
    const scales = buildBarChartOptions({
      yRightTicksFormatter: (v) => `${v}%`,
      yRightTicksPrecision: 0,
    }).scales as Scales
    expect(scales.y1?.ticks.precision).toBe(0)
    expect(scales.y?.ticks).not.toHaveProperty('precision')
    const leftOnly = buildBarChartOptions({
      yRightTicksFormatter: (v) => `${v}%`,
      yTicksPrecision: 0,
    }).scales as Scales
    expect(leftOnly.y1?.ticks).not.toHaveProperty('precision')
  })

  it('spaces out category labels when asked', () => {
    const scales = buildBarChartOptions({ categoryTicksPadding: 24 }).scales as Record<
      string,
      { ticks: { autoSkipPadding?: number } }
    >
    expect(scales.x?.ticks.autoSkipPadding).toBe(24)
    const defaults = buildBarChartOptions().scales as typeof scales
    expect(defaults.x?.ticks.autoSkipPadding).toBeUndefined()
  })

  it('keeps category labels level, on either axis', () => {
    type Scales = Record<string, { ticks: { maxRotation?: number } }>
    const vertical = buildBarChartOptions().scales as Scales
    const padded = buildBarChartOptions({ categoryTicksPadding: 24 }).scales as Scales
    const horizontal = buildBarChartOptions({ isHorizontal: true }).scales as Scales
    expect(vertical.x?.ticks.maxRotation).toBe(0)
    expect(padded.x?.ticks.maxRotation).toBe(0)
    expect(horizontal.y?.ticks.maxRotation).toBe(0)
  })

  it('builds default vertical bar chart options', () => {
    const options = buildBarChartOptions()

    expect(options.indexAxis).toBe('x')
    expect(options.responsive).toBe(true)
    expect(options.maintainAspectRatio).toBe(false)
  })

  it('builds horizontal bar chart options', () => {
    const options = buildBarChartOptions({ isHorizontal: true })

    expect(options.indexAxis).toBe('y')
  })

  it('enables stacking when isStacked is true', () => {
    const options = buildBarChartOptions({ isStacked: true })

    expect((options.scales as any).x.stacked).toBe(true)
    expect((options.scales as any).y.stacked).toBe(true)
  })

  it('adds right Y-axis when yRightTicksFormatter provided', () => {
    const formatter = (v: number) => `${v}%`
    const options = buildBarChartOptions({ yRightTicksFormatter: formatter })

    expect((options.scales as any).y1).toBeDefined()
    expect((options.scales as any).y1.position).toBe('right')
  })

  it('applies custom legend settings', () => {
    const options = buildBarChartOptions({
      legendPosition: 'bottom',
      legendAlign: 'center',
      showLegend: false,
    })

    expect((options.plugins as any).legend.display).toBe(false)
    expect((options.plugins as any).legend.position).toBe('bottom')
    expect((options.plugins as any).legend.align).toBe('center')
  })

  it('keeps the devkit legend labels, so hidden series dim instead of striking through', () => {
    const options = buildBarChartOptions()

    expect((options.plugins as any).legend.labels.generateLabels).toBe(
      defaultChartOptions.plugins.legend.labels.generateLabels,
    )
  })

  it('uses custom y-axis formatter in tooltip', () => {
    const formatter = (v: number) => `$${v}`
    const options = buildBarChartOptions({ yTicksFormatter: formatter })

    const tooltipCallbacks = (options.plugins as any).tooltip.callbacks
    const mockCtx = {
      dataset: { label: 'Test' },
      parsed: { y: 100, x: 0 },
    }

    expect(tooltipCallbacks.label(mockCtx)).toBe('Test: $100')
  })

  it('writes the fallback for a gap in the tooltip', () => {
    const options = buildBarChartOptions()

    const tooltipCallbacks = (options.plugins as any).tooltip.callbacks
    const mockCtx = {
      dataset: { label: 'Empty' },
      parsed: { y: null, x: null },
    }

    expect(tooltipCallbacks.label(mockCtx)).toBe('Empty: -')
  })

  it('points the tooltip at the index axis in both orientations', () => {
    // Chart.js resolves `mode: 'index'` against `axis || 'x'` and ignores `indexAxis`,
    // so a horizontal chart must say `axis: 'y'` or the tooltip tracks bar length.
    expect((buildBarChartOptions().plugins as any).tooltip.axis).toBe('x')
    expect((buildBarChartOptions({ isHorizontal: true }).plugins as any).tooltip.axis).toBe('y')
  })

  it('threads the index axis into a custom tooltip config', () => {
    const horizontal = buildBarChartOptions({ isHorizontal: true, tooltip: {} })
    const vertical = buildBarChartOptions({ tooltip: {} })

    expect((horizontal.plugins as any).tooltip.axis).toBe('y')
    expect((vertical.plugins as any).tooltip.axis).toBe('x')
  })

  it('lets a caller override the tooltip axis', () => {
    const options = buildBarChartOptions({ isHorizontal: true, tooltip: { axis: 'x' } })

    expect((options.plugins as any).tooltip.axis).toBe('x')
  })

  it('reads the value axis, not the index axis, in a horizontal tooltip', () => {
    const formatter = (v: number) => `${v} W`
    const options = buildBarChartOptions({ isHorizontal: true, yTicksFormatter: formatter })

    const tooltipCallbacks = (options.plugins as any).tooltip.callbacks
    // A horizontal chart parses to `{ y: <category index>, x: <value> }`.
    const mockCtx = {
      dataset: { label: 'Miners' },
      parsed: { y: 2, x: 3400 },
    }

    expect(tooltipCallbacks.label(mockCtx)).toBe('Miners: 3400 W')
  })

  it('writes the fallback for a gap in a horizontal tooltip', () => {
    const options = buildBarChartOptions({ isHorizontal: true })

    const tooltipCallbacks = (options.plugins as any).tooltip.callbacks
    const mockCtx = {
      dataset: { label: 'Empty' },
      parsed: { y: 2, x: null },
    }

    expect(tooltipCallbacks.label(mockCtx)).toBe('Empty: -')
  })

  it('uses right axis formatter for y1 datasets in tooltip', () => {
    const leftFormatter = (v: number) => `${v} units`
    const rightFormatter = (v: number) => `${v}%`
    const options = buildBarChartOptions({
      yTicksFormatter: leftFormatter,
      yRightTicksFormatter: rightFormatter,
    })

    const tooltipCallbacks = (options.plugins as any).tooltip.callbacks
    const mockCtx = {
      dataset: { label: 'Right', yAxisID: 'y1' },
      parsed: { y: 50, x: 0 },
    }

    expect(tooltipCallbacks.label(mockCtx)).toBe('Right: 50%')
  })

  describe('tooltipUnits', () => {
    const options = () =>
      buildBarChartOptions({
        yTicksFormatter: (v) => v.toFixed(2),
        yRightTicksFormatter: (v) => String(Math.round(v)),
        tooltipUnits: { y: 'PH/s', y1: '%' },
      })

    it("writes each value in its axis's format, then its axis's unit", () => {
      const { label } = (options().plugins as any).tooltip.callbacks

      expect(label({ dataset: { label: 'Hashrate' }, parsed: { y: 1.234, x: 0 } })).toBe(
        'Hashrate: 1.23 PH/s',
      )
      expect(
        label({ dataset: { label: 'Uptime', yAxisID: 'y1' }, parsed: { y: 97.6, x: 0 } }),
      ).toBe('Uptime: 98 %')
    })

    it('leaves the unit off an axis it names none for', () => {
      const { label } = (buildBarChartOptions({ tooltipUnits: { y1: '%' } }).plugins as any).tooltip
        .callbacks

      expect(label({ dataset: { label: 'Count' }, parsed: { y: 4, x: 0 } })).toBe('Count: 4')
    })

    it('gives a custom tooltip config the same formatter', () => {
      vi.mocked(buildChartTooltip).mockClear()
      buildBarChartOptions({
        yTicksFormatter: (v) => v.toFixed(2),
        yRightTicksFormatter: (v) => String(Math.round(v)),
        tooltipUnits: { y: 'PH/s', y1: '%' },
        tooltip: { showTitle: true },
      })

      const config = vi.mocked(buildChartTooltip).mock.calls[0]?.[0]
      const format = config?.valueFormatter
      expect(config?.showTitle).toBe(true)
      const point = (y: number | null, dataset = {}) =>
        ({ raw: y, parsed: { x: 0, y }, dataset }) as any
      expect(format?.(1.234, point(1.234))).toBe('1.23 PH/s')
      expect(format?.(97.6, point(97.6, { yAxisID: 'y1' }))).toBe('98 %')
      // A gap in the series is not a zero
      expect(format?.(0, point(null))).toBe('-')
    })

    it('reads a point given as { x, y }, and its value on a horizontal chart', () => {
      vi.mocked(buildChartTooltip).mockClear()
      buildBarChartOptions({ tooltipUnits: { y: 'PH/s' }, tooltip: {} })
      const vertical = vi.mocked(buildChartTooltip).mock.calls[0]?.[0]?.valueFormatter
      expect(
        vertical?.(12, { raw: { x: 'Jan', y: 12 }, parsed: { x: 0, y: 12 }, dataset: {} } as any),
      ).toBe('12 PH/s')

      vi.mocked(buildChartTooltip).mockClear()
      buildBarChartOptions({ isHorizontal: true, tooltipUnits: { y: 'W' }, tooltip: {} })
      const horizontal = vi.mocked(buildChartTooltip).mock.calls[0]?.[0]?.valueFormatter
      expect(horizontal?.(3400, { raw: 3400, parsed: { x: 3400, y: 2 }, dataset: {} } as any)).toBe(
        '3400 W',
      )
      expect(horizontal?.(2, { raw: null, parsed: { x: null, y: 2 }, dataset: {} } as any)).toBe(
        '-',
      )
    })

    it("keeps a custom tooltip's own valueFormatter", () => {
      vi.mocked(buildChartTooltip).mockClear()
      const valueFormatter = (v: number) => `${v}!`
      buildBarChartOptions({ tooltipUnits: { y: 'PH/s' }, tooltip: { valueFormatter } })

      expect(vi.mocked(buildChartTooltip).mock.calls[0]?.[0]?.valueFormatter).toBe(valueFormatter)
    })
  })
})

describe('defaultChartOptions – buildLegendLabels', () => {
  const generateLabels = defaultChartOptions.plugins.legend.labels.generateLabels

  it('builds legend items for visible datasets', () => {
    const mockChart = {
      data: {
        datasets: [
          { label: 'Series A', borderColor: '#FF0000', borderWidth: 2 },
          { label: 'Series B', borderColor: '#00FF00' },
        ],
      },
      getDatasetMeta: vi.fn().mockReturnValue({ hidden: false }),
    }

    const labels = generateLabels(mockChart as any)

    expect(labels).toHaveLength(2)
    expect(labels[0]).toMatchObject({
      text: 'Series A',
      strokeStyle: '#FF0000',
      hidden: false,
      datasetIndex: 0,
    })
    expect(labels[0]?.fontColor).toBe('rgba(255, 255, 255, 0.7)')
  })

  it('dims hidden datasets with reduced opacity', () => {
    const mockChart = {
      data: {
        datasets: [{ label: 'Hidden', borderColor: '#0000FF' }],
      },
      getDatasetMeta: vi.fn().mockReturnValue({ hidden: true }),
    }

    const labels = generateLabels(mockChart as any)

    expect(labels).toHaveLength(1)
    // fontColor should be dimmed (opacity 0.7 * 0.3 = 0.21)
    expect(labels[0]?.fontColor).toContain('rgba(255, 255, 255,')
    expect(labels[0]?.fontColor).not.toBe('rgba(255, 255, 255, 0.7)')
  })

  it('dims a dataset that starts hidden, before any legend click sets its meta', () => {
    const mockChart = {
      data: {
        datasets: [{ label: 'Starts hidden', borderColor: '#0000FF', hidden: true }],
      },
      getDatasetMeta: vi.fn().mockReturnValue({ hidden: null }),
    }

    const labels = generateLabels(mockChart as any)

    expect(labels[0]?.fontColor).not.toBe('rgba(255, 255, 255, 0.7)')
  })

  it('falls back to #888 when dataset has no border or background color', () => {
    const mockChart = {
      data: {
        datasets: [{ label: 'No Color' }],
      },
      getDatasetMeta: vi.fn().mockReturnValue({ hidden: false }),
    }

    const labels = generateLabels(mockChart as any)

    expect(labels[0]?.strokeStyle).toContain('#888')
  })

  it('draws every box with a 1px border, dotted for a dashed line and solid otherwise', () => {
    const mockChart = {
      data: {
        datasets: [
          { label: 'Bars', backgroundColor: '#FF0000', borderWidth: 0 },
          { label: 'Dashed bars', backgroundColor: '#FF0000', borderDash: [6, 6] },
          { type: 'line', label: 'Uptime', borderColor: '#00FF00', borderWidth: 2 },
          {
            type: 'line',
            label: 'Nominal',
            borderColor: '#0000FF',
            borderDash: [6, 6],
            borderDashOffset: 3,
          },
        ],
      },
      getDatasetMeta: vi.fn().mockReturnValue({ hidden: false }),
    }

    const [bars, dashedBars, uptime, nominal] = generateLabels(mockChart as any)
    expect(bars).toMatchObject({ lineWidth: 1, lineDash: [], lineDashOffset: 0 })
    expect(dashedBars).toMatchObject({ lineWidth: 1, lineDash: [], lineDashOffset: 0 })
    expect(uptime).toMatchObject({ lineWidth: 1, lineDash: [], lineDashOffset: 0 })
    expect(nominal).toMatchObject({ lineWidth: 1, lineDash: [2, 2], lineDashOffset: 0 })
  })

  it('dots the box of a dashed dataset in a line chart that gives no type of its own', () => {
    const mockChart = {
      config: { type: 'line' },
      data: { datasets: [{ label: 'Target', borderColor: '#0000FF', borderDash: [4, 4] }] },
      getDatasetMeta: vi.fn().mockReturnValue({ hidden: false }),
    }

    expect(generateLabels(mockChart as any)[0]).toMatchObject({ lineWidth: 1, lineDash: [2, 2] })
  })

  it('handles empty datasets array', () => {
    const mockChart = {
      data: { datasets: [] },
      getDatasetMeta: vi.fn(),
    }

    expect(generateLabels(mockChart as any)).toEqual([])
  })
})

describe('canvasLabel', () => {
  it('gives the canvas an image role and the label', () => {
    expect(canvasLabel('Revenue by month')).toEqual({
      role: 'img',
      'aria-label': 'Revenue by month',
    })
  })

  it('adds nothing without a label', () => {
    expect(canvasLabel(undefined)).toEqual({})
    expect(canvasLabel('')).toEqual({})
  })
})
