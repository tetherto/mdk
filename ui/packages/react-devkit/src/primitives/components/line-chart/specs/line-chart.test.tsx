import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LineChart } from '../index'

const chart = vi.hoisted(() => {
  const series: Array<{
    setData: ReturnType<typeof vi.fn>
    applyOptions: ReturnType<typeof vi.fn>
  }> = []
  const timeScale = {
    applyOptions: vi.fn(),
    fitContent: vi.fn(),
    setVisibleLogicalRange: vi.fn(),
    subscribeVisibleLogicalRangeChange: vi.fn(),
    unsubscribeVisibleLogicalRangeChange: vi.fn(),
  }
  const api = {
    addLineSeries: vi.fn(() => {
      const s = { setData: vi.fn(), applyOptions: vi.fn() }
      series.push(s)
      return s
    }),
    addAreaSeries: vi.fn(() => {
      const s = { setData: vi.fn(), applyOptions: vi.fn() }
      series.push(s)
      return s
    }),
    removeSeries: vi.fn(),
    applyOptions: vi.fn(),
    options: () => ({ layout: { fontSize: 10, fontFamily: 'monospace' } }),
    timeScale: () => timeScale,
    priceScale: () => ({ applyOptions: vi.fn() }),
    subscribeCrosshairMove: vi.fn(),
    unsubscribeCrosshairMove: vi.fn(),
  }
  return { series, timeScale, api, createChart: vi.fn(() => api) }
})

vi.mock('lightweight-charts', () => ({ createChart: chart.createChart }))

const HOUR = 3_600_000
const points = Array.from({ length: 24 }, (_, i) => ({
  x: 1_700_000_000_000 + i * HOUR,
  y: 70 + i,
}))
// Built once and never changed, like a demo fixture or a one-shot fetch.
const data = { datasets: [{ label: 'Hashrate', borderColor: '#59E8E8', data: points }] }

describe('lineChart', () => {
  beforeEach(() => {
    chart.series.length = 0
    vi.clearAllMocks()
  })

  it('draws data that is already set when lightweight-charts finishes loading', async () => {
    render(<LineChart data={data} timeline="1D" />)

    await waitFor(() => expect(chart.series[0]?.setData).toHaveBeenCalled())
    const drawn = chart.series[0]!.setData.mock.calls.at(-1)![0] as Array<{
      time: number
      value: number
    }>
    expect(drawn).toHaveLength(24)
    expect(drawn[0]).toEqual({ time: points[0]!.x / 1000, value: 70 })
  })

  it('subscribes to visible-range changes once the chart exists', async () => {
    render(<LineChart data={data} />)

    await waitFor(() =>
      expect(chart.timeScale.subscribeVisibleLogicalRangeChange).toHaveBeenCalled(),
    )
  })

  it('draws each dataset with its lineStyle, solid by default', async () => {
    const nominal = {
      label: 'Nominal',
      borderColor: '#FFFFFF',
      lineStyle: 'dashed' as const,
      data: points,
    }
    render(<LineChart data={{ datasets: [...data.datasets, nominal] }} />)

    await waitFor(() => expect(chart.api.addLineSeries).toHaveBeenCalledTimes(2))
    expect(chart.api.addLineSeries).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ lineStyle: 0 }),
    )
    expect(chart.api.addLineSeries).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ lineStyle: 2 }),
    )
  })

  it('updates lineStyle on an existing series', async () => {
    const { rerender } = render(<LineChart data={data} />)
    await waitFor(() => expect(chart.series).toHaveLength(1))

    const dotted = { datasets: [{ ...data.datasets[0]!, lineStyle: 'dotted' as const }] }
    rerender(<LineChart data={dotted} />)

    expect(chart.api.addLineSeries).toHaveBeenCalledTimes(1)
    expect(chart.series[0]!.applyOptions).toHaveBeenCalledWith(
      expect.objectContaining({ lineStyle: 1 }),
    )
  })

  it('passes priceFormat to every series as a price format', async () => {
    render(<LineChart data={data} priceFormat={{ minMove: 0.001 }} />)

    await waitFor(() =>
      expect(chart.api.addLineSeries).toHaveBeenCalledWith(
        expect.objectContaining({ priceFormat: { type: 'price', minMove: 0.001 } }),
      ),
    )
  })

  it('uses the library default price format without priceFormat', async () => {
    render(<LineChart data={data} />)

    await waitFor(() =>
      expect(chart.api.addLineSeries).toHaveBeenCalledWith(
        expect.objectContaining({ priceFormat: { type: 'price', precision: 2, minMove: 0.01 } }),
      ),
    )
  })

  it('resets an existing series to the default price format when priceFormat is removed', async () => {
    const { rerender } = render(<LineChart data={data} priceFormat={{ minMove: 0.001 }} />)
    await waitFor(() => expect(chart.series).toHaveLength(1))

    rerender(<LineChart data={data} />)

    expect(chart.api.addLineSeries).toHaveBeenCalledTimes(1)
    expect(chart.series[0]!.applyOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ priceFormat: { type: 'price', precision: 2, minMove: 0.01 } }),
    )
  })

  /**
   * The builder is covered in `utils.test.ts`; this drives the crosshair
   * handler the chart actually registers, so the assertion lands on the node
   * the operator would be looking at. A dataset `label` is a device, container
   * or pool name in a real deployment, which is what makes a fleet rename an
   * attack on whoever hovers the chart.
   */
  it('renders a hostile dataset label into the tooltip as text', async () => {
    const payload = '<img src=x onerror="globalThis.__PWNED = true">Miner 1'
    const hostile = {
      datasets: [{ label: payload, borderColor: '#59E8E8', data: points }],
    }
    const { container } = render(<LineChart data={hostile} />)

    await waitFor(() => expect(chart.api.subscribeCrosshairMove).toHaveBeenCalled())
    const onCrosshairMove = chart.api.subscribeCrosshairMove.mock.calls[0]![0] as (
      param: unknown,
    ) => void

    onCrosshairMove({
      seriesData: new Map([[chart.series[0], { time: points[0]!.x / 1000, value: 70 }]]),
      point: { x: 10, y: 10 },
    })

    expect(container.querySelector('img')).toBeNull()
    expect((globalThis as Record<string, unknown>).__PWNED).toBeUndefined()
    expect(container.textContent).toContain(payload)
  })

  it('draws a dataset with fill as an area in its own colour, fading to nothing', async () => {
    const filled = {
      datasets: [{ label: 'Power', borderColor: '#F7931A', fill: true, data: points }],
    }
    render(<LineChart data={filled} />)

    await waitFor(() => expect(chart.api.addAreaSeries).toHaveBeenCalledTimes(1))
    expect(chart.api.addLineSeries).not.toHaveBeenCalled()
    expect(chart.api.addAreaSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        lineColor: '#F7931A',
        topColor: 'rgba(247, 147, 26, 0.35)',
        bottomColor: 'rgba(247, 147, 26, 0)',
      }),
    )
    await waitFor(() => expect(chart.series[0]?.setData).toHaveBeenCalled())
    expect(chart.series[0]!.setData.mock.calls.at(-1)![0]).toHaveLength(24)
  })

  it('keeps an area in its colours when its options are applied again', async () => {
    const filled = {
      datasets: [{ label: 'Power', borderColor: '#F7931A', fill: true, data: points }],
    }
    render(<LineChart data={filled} />)

    await waitFor(() => expect(chart.series[0]?.applyOptions).toHaveBeenCalled())
    const applied = chart.series[0]!.applyOptions.mock.calls.at(-1)![0] as Record<string, unknown>
    expect(applied).toMatchObject({ lineColor: '#F7931A', topColor: 'rgba(247, 147, 26, 0.35)' })
    expect(applied).not.toHaveProperty('color')
  })

  it('swaps the line for an area when a dataset starts to fill', async () => {
    const { rerender } = render(<LineChart data={data} />)
    await waitFor(() => expect(chart.api.addLineSeries).toHaveBeenCalledTimes(1))

    rerender(<LineChart data={{ datasets: [{ ...data.datasets[0]!, fill: true }] }} />)

    await waitFor(() => expect(chart.api.addAreaSeries).toHaveBeenCalledTimes(1))
    expect(chart.api.removeSeries).toHaveBeenCalledTimes(1)
  })
})

describe('lineChart chartStyle', () => {
  beforeEach(() => {
    chart.series.length = 0
    vi.clearAllMocks()
  })

  /** The options the chart was created with. */
  const createdOptions = (): Record<string, any> =>
    (chart.createChart.mock.calls[0] as unknown as [unknown, Record<string, any>])[1]

  it('keeps the default axis, grid and scale options without chartStyle', async () => {
    render(<LineChart data={data} />)

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    const options = createdOptions()
    expect(options.layout.textColor).toBe('#FFFFFF99')
    // lightweight-charts' own defaults, sent so a cleared style goes back to them
    expect(options.layout.fontFamily).toBe(
      "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
    )
    expect(options.layout.fontSize).toBe(12)
    expect(options.grid.horzLines).toEqual({ color: '#FFFFFF1A', visible: true })
    expect(options.timeScale.borderColor).toBe('#FFFFFF33')
    expect(options.timeScale.allowBoldLabels).toBe(true)
    expect(options.timeScale.lockVisibleTimeRangeOnResize).toBe(false)
    expect(options.leftPriceScale.scaleMargins).toEqual({ top: 0.2, bottom: 0.1 })
  })

  it('sets the axis label font and colour', async () => {
    render(
      <LineChart
        data={data}
        chartStyle={{
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: 10,
          textColor: '#ffffff66',
        }}
      />,
    )

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(createdOptions().layout).toMatchObject({
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: 10,
      textColor: '#ffffff66',
    })
  })

  it('sets the gridline and axis line colours', async () => {
    render(
      <LineChart data={data} chartStyle={{ gridColor: '#ffffff14', axisLineColor: '#ffffff14' }} />,
    )

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(createdOptions().grid.horzLines.color).toBe('#ffffff14')
    expect(createdOptions().timeScale.borderColor).toBe('#ffffff14')
  })

  it('turns bold time labels off', async () => {
    render(<LineChart data={data} chartStyle={{ boldTimeLabels: false }} />)

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(createdOptions().timeScale.allowBoldLabels).toBe(false)
  })

  it('sets the scale margins, keeping the default for an unset side', async () => {
    render(<LineChart data={data} chartStyle={{ scaleMargins: { top: 0.05 } }} />)

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(createdOptions().leftPriceScale.scaleMargins).toEqual({ top: 0.05, bottom: 0.1 })
  })

  it('applies a changed chartStyle to the existing chart', async () => {
    const { rerender } = render(<LineChart data={data} />)
    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())

    rerender(<LineChart data={data} chartStyle={{ gridColor: '#ffffff14' }} />)

    expect(chart.api.applyOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        grid: expect.objectContaining({ horzLines: { color: '#ffffff14', visible: true } }),
      }),
    )
    expect(chart.createChart).toHaveBeenCalledTimes(1)
  })

  it('draws a series at its borderWidth, fractional included, and at the default without one', async () => {
    const nominal = {
      label: 'Nominal',
      borderColor: '#FFFFFF',
      borderWidth: 1,
      lineStyle: 'dashed' as const,
      data: points,
    }
    render(<LineChart data={{ datasets: [{ ...data.datasets[0]!, borderWidth: 1.5 }, nominal] }} />)

    await waitFor(() => expect(chart.api.addLineSeries).toHaveBeenCalledTimes(2))
    expect(chart.api.addLineSeries).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ lineWidth: 1.5 }),
    )
    expect(chart.api.addLineSeries).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ lineWidth: 1 }),
    )
  })

  it("draws at lightweight-charts' default width without borderWidth", async () => {
    render(<LineChart data={data} />)

    await waitFor(() => expect(chart.api.addLineSeries).toHaveBeenCalled())
    expect(chart.api.addLineSeries).toHaveBeenCalledWith(expect.objectContaining({ lineWidth: 3 }))
  })

  it('returns a series to the default width when its borderWidth is removed', async () => {
    const { rerender } = render(
      <LineChart data={{ datasets: [{ ...data.datasets[0]!, borderWidth: 1 }] }} />,
    )
    await waitFor(() => expect(chart.series).toHaveLength(1))

    chart.series[0]!.applyOptions.mockClear()
    rerender(<LineChart data={{ datasets: [{ ...data.datasets[0]! }] }} />)

    expect(chart.series[0]!.applyOptions).toHaveBeenCalledWith(
      expect.objectContaining({ lineWidth: 3 }),
    )
  })

  it('sends the defaults back when a chartStyle is cleared', async () => {
    const { rerender } = render(
      <LineChart
        data={data}
        chartStyle={{
          boldTimeLabels: false,
          edgeToEdge: true,
          fontFamily: 'monospace',
          fontSize: 10,
        }}
      />,
    )
    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())

    rerender(<LineChart data={data} />)

    expect(chart.api.applyOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        layout: expect.objectContaining({
          fontSize: 12,
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
        }),
        timeScale: expect.objectContaining({
          allowBoldLabels: true,
          lockVisibleTimeRangeOnResize: false,
        }),
      }),
    )
  })

  it('counts two samples inside one second as one time point when fitting edge to edge', async () => {
    const offset = {
      label: 'Offset',
      borderColor: '#FFFFFF',
      data: points.map(({ x, y }) => ({ x: x + 100, y })),
    }
    render(
      <LineChart
        data={{ datasets: [data.datasets[0]!, offset] }}
        disableAutoRange
        chartStyle={{ edgeToEdge: true }}
      />,
    )

    await waitFor(() =>
      expect(chart.timeScale.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 0.5, to: 22.5 }),
    )
  })

  it('refits the range when edgeToEdge is switched on and off', async () => {
    const { rerender } = render(<LineChart data={data} disableAutoRange />)
    await waitFor(() => expect(chart.series[0]?.setData).toHaveBeenCalled())

    rerender(<LineChart data={data} disableAutoRange chartStyle={{ edgeToEdge: true }} />)
    await waitFor(() =>
      expect(chart.timeScale.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 0.5, to: 22.5 }),
    )

    chart.timeScale.fitContent.mockClear()
    rerender(<LineChart data={data} disableAutoRange />)
    await waitFor(() => expect(chart.timeScale.fitContent).toHaveBeenCalled())
  })

  it('updates the width of an existing series', async () => {
    const { rerender } = render(<LineChart data={data} />)
    await waitFor(() => expect(chart.series).toHaveLength(1))

    rerender(<LineChart data={{ datasets: [{ ...data.datasets[0]!, borderWidth: 2 }] }} />)

    expect(chart.api.addLineSeries).toHaveBeenCalledTimes(1)
    expect(chart.series[0]!.applyOptions).toHaveBeenCalledWith(
      expect.objectContaining({ lineWidth: 2 }),
    )
  })

  it("fills an area at the dataset's fillOpacity", async () => {
    const filled = {
      datasets: [
        { label: 'Power', borderColor: '#F7931A', fill: true, fillOpacity: 0.3, data: points },
      ],
    }
    render(<LineChart data={filled} />)

    await waitFor(() => expect(chart.api.addAreaSeries).toHaveBeenCalledTimes(1))
    expect(chart.api.addAreaSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        topColor: 'rgba(247, 147, 26, 0.3)',
        bottomColor: 'rgba(247, 147, 26, 0)',
      }),
    )
  })

  it('fits the whole series edge to edge, half a slot in at each end', async () => {
    render(<LineChart data={data} disableAutoRange chartStyle={{ edgeToEdge: true }} />)

    await waitFor(() =>
      expect(chart.timeScale.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 0.5, to: 22.5 }),
    )
    expect(createdOptions().timeScale.lockVisibleTimeRangeOnResize).toBe(true)
  })

  it('keeps zoom and scroll on edge to edge', async () => {
    render(<LineChart data={data} chartStyle={{ edgeToEdge: true }} />)

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(createdOptions()).not.toHaveProperty('handleScroll')
    expect(createdOptions().handleScale).toEqual({
      pinch: true,
      axisPressedMouseMove: { time: true, price: false },
    })
  })

  it('leaves a disableAutoRange chart to lightweight-charts without edgeToEdge', async () => {
    render(<LineChart data={data} disableAutoRange />)

    await waitFor(() => expect(chart.series[0]?.setData).toHaveBeenCalled())
    expect(chart.timeScale.setVisibleLogicalRange).not.toHaveBeenCalled()
  })

  it("pulls a timeline's zoom in half a slot at each end edge to edge", async () => {
    render(<LineChart data={data} timeline="1D" chartStyle={{ edgeToEdge: true }} />)

    // 1D shows the latest 14 of 24 points: indexes 10 to 23
    await waitFor(() =>
      expect(chart.timeScale.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 10.5, to: 22.5 }),
    )
  })

  it("keeps a timeline's zoom on whole slots without edgeToEdge", async () => {
    render(<LineChart data={data} timeline="1D" />)

    await waitFor(() =>
      expect(chart.timeScale.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 10, to: 23 }),
    )
  })
})

describe('lineChart edge time labels', () => {
  beforeEach(() => {
    chart.series.length = 0
    vi.clearAllMocks()
  })

  const tickMarkFormatter = (): ((time: number, type: number) => string) =>
    (chart.createChart.mock.calls[0] as unknown as [unknown, Record<string, any>])[1].timeScale
      .tickMarkFormatter

  const FIRST = points[0]!.x / 1000
  const MIDDLE = points[12]!.x / 1000
  const LAST = points.at(-1)!.x / 1000
  const TIME_MARK = 3

  it('starts the first label and ends the last at their points edge to edge', async () => {
    const { rerender } = render(
      <LineChart data={data} customDateFormat="HH:mm" chartStyle={{ edgeToEdge: true }} />,
    )

    await waitFor(() => expect(chart.series[0]?.setData).toHaveBeenCalled())
    // One space per character where there is no canvas to measure with
    expect(tickMarkFormatter()(FIRST, TIME_MARK)).toMatch(/^ {5}\d{2}:\d{2}$/)
    expect(tickMarkFormatter()(LAST, TIME_MARK)).toMatch(/^\d{2}:\d{2} {5}$/)
    expect(tickMarkFormatter()(MIDDLE, TIME_MARK)).toMatch(/^\d{2}:\d{2}$/)

    // A new latest point: the old last label is centred again, and lightweight-charts'
    // cached labels are cleared so it is drawn that way
    const next = [...points.slice(1), { x: points.at(-1)!.x + 3_600_000, y: 99 }]
    rerender(
      <LineChart
        data={{ datasets: [{ ...data.datasets[0]!, data: next }] }}
        customDateFormat="HH:mm"
        chartStyle={{ edgeToEdge: true }}
      />,
    )
    expect(chart.timeScale.applyOptions).toHaveBeenCalledWith({})
    expect(tickMarkFormatter()(LAST, TIME_MARK)).toMatch(/^\d{2}:\d{2}$/)
  })

  it('centres every label on its point without edgeToEdge', async () => {
    render(<LineChart data={data} customDateFormat="HH:mm" />)

    await waitFor(() => expect(chart.series[0]?.setData).toHaveBeenCalled())
    expect(tickMarkFormatter()(FIRST, TIME_MARK)).toMatch(/^\d{2}:\d{2}$/)
    expect(tickMarkFormatter()(LAST, TIME_MARK)).toMatch(/^\d{2}:\d{2}$/)
    expect(chart.timeScale.applyOptions).not.toHaveBeenCalled()
  })
})

describe('lineChart time labels', () => {
  beforeEach(() => {
    chart.series.length = 0
    vi.clearAllMocks()
  })

  const tickMarkFormatter = (): ((time: number, type: number) => string) =>
    (chart.createChart.mock.calls[0] as unknown as [unknown, Record<string, any>])[1].timeScale
      .tickMarkFormatter

  // 2023-11-14 22:13:20 UTC; 3 is lightweight-charts' TickMarkType.Time
  const HOUR_MARK = [1_700_000_000, 3] as const

  it('prints every mark in customDateFormat by default', async () => {
    render(<LineChart data={data} customDateFormat="dd/MM" />)

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(tickMarkFormatter()(...HOUR_MARK)).not.toBe('')
  })

  it('leaves an hour mark blank under a date-only format with skipFinerTimeLabels', async () => {
    render(<LineChart data={data} customDateFormat="dd/MM" skipFinerTimeLabels />)

    await waitFor(() => expect(chart.createChart).toHaveBeenCalled())
    expect(tickMarkFormatter()(...HOUR_MARK)).toBe('')
    // 2 is TickMarkType.DayOfMonth
    expect(tickMarkFormatter()(HOUR_MARK[0], 2)).not.toBe('')
  })
})
