import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { LineChart } from '@primitives'

import { LineChartCard } from '../index'
import type { LineChartCardData } from '../types'

// The card's own job here is the mapping it hands to `ChartContainer`, so the
// container stands in as a plain list of buttons built from `rangeSelector`.
vi.mock('@primitives', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@primitives')>()
  return {
    ...actual,
    ChartContainer: vi.fn(({ rangeSelector, error, children }) => (
      <div data-testid="chart-container" data-error={typeof error === 'string' ? error : undefined}>
        {rangeSelector?.options.map(
          (option: { label: string; value: string; disabled?: boolean }) => (
            <button
              key={option.value}
              data-testid={`range-${option.value}`}
              disabled={option.disabled}
              onClick={() => rangeSelector.onChange(option.value)}
            >
              {option.label}
            </button>
          ),
        )}
        {children}
      </div>
    )),
    LineChart: vi.fn(({ data: chartData }) => (
      <div
        data-testid="line-chart"
        data-fill={chartData.datasets.map((ds: { fill?: boolean }) => String(!!ds.fill)).join(',')}
      />
    )),
    Loader: vi.fn(() => <div data-testid="loader" />),
  }
})

const data: LineChartCardData = {
  datasets: [
    {
      label: 'Hashrate',
      borderColor: '#00ff00',
      data: [
        { x: 1724299140000, y: 1 },
        { x: 1724299200000, y: 2 },
      ],
    },
  ],
}

const timelineOptions = [
  { label: '5 Min', value: '5m' },
  { label: '1 D', value: '1D', disabled: true },
]

describe('LineChartCard range selector', () => {
  it('forwards a disabled timeline option to the range selector', () => {
    render(<LineChartCard data={data} timelineOptions={timelineOptions} />)

    expect(screen.getByTestId('range-1D')).toBeDisabled()
    expect(screen.getByTestId('range-5m')).toBeEnabled()
  })

  it('leaves an option enabled when it does not declare disabled', () => {
    render(
      <LineChartCard
        data={data}
        timelineOptions={[
          { label: '5 Min', value: '5m' },
          { label: '1 D', value: '1D' },
        ]}
      />,
    )

    expect(screen.getByTestId('range-5m')).toBeEnabled()
    expect(screen.getByTestId('range-1D')).toBeEnabled()
  })

  it('keeps label and value paired when mapping the options', () => {
    const onTimelineChange = vi.fn()
    render(
      <LineChartCard
        data={data}
        timelineOptions={timelineOptions}
        onTimelineChange={onTimelineChange}
      />,
    )

    expect(screen.getByTestId('range-5m')).toHaveTextContent('5 Min')

    fireEvent.click(screen.getByTestId('range-5m'))

    expect(onTimelineChange).toHaveBeenCalledWith('5m')
  })
})

describe('LineChartCard states', () => {
  it("passes a dataset's fill on to the chart", () => {
    const filled: LineChartCardData = {
      datasets: [
        { ...data.datasets[0]!, fill: true },
        { ...data.datasets[0]!, label: 'Nominal' },
      ],
    }
    render(<LineChartCard data={filled} />)

    expect(screen.getByTestId('line-chart')).toHaveAttribute('data-fill', 'true,false')
  })

  it('keeps the chart mounted, dimmed under a loader, while stale', () => {
    const { container } = render(<LineChartCard data={data} isStale />)

    expect(screen.getByTestId('line-chart')).toBeInTheDocument()
    expect(screen.getByTestId('loader')).toBeInTheDocument()
    expect(container.firstChild).toHaveClass('mdk-line-chart-card--stale')
    expect(container.firstChild).toHaveAttribute('aria-busy', 'true')
  })

  it('leaves loading to the container when loading and stale are both set', () => {
    const { container } = render(<LineChartCard data={data} isStale isLoading />)

    expect(screen.queryByTestId('loader')).not.toBeInTheDocument()
    expect(container.firstChild).not.toHaveClass('mdk-line-chart-card--stale')
    expect(container.firstChild).toHaveAttribute('aria-busy', 'true')
  })

  it('shows no stale loader over an error', () => {
    const { container } = render(<LineChartCard data={data} isStale error="Could not load" />)

    expect(screen.queryByTestId('loader')).not.toBeInTheDocument()
    expect(container.firstChild).not.toHaveClass('mdk-line-chart-card--stale')
    expect(container.firstChild).not.toHaveAttribute('aria-busy')
  })

  it('is busy while loading', () => {
    const { container } = render(<LineChartCard data={data} isLoading />)

    expect(container.firstChild).toHaveAttribute('aria-busy', 'true')
  })

  it('shows no loader and is not busy when not stale', () => {
    const { container } = render(<LineChartCard data={data} />)

    expect(screen.queryByTestId('loader')).not.toBeInTheDocument()
    expect(container.firstChild).not.toHaveClass('mdk-line-chart-card--stale')
    expect(container.firstChild).not.toHaveAttribute('aria-busy')
  })

  it('hands an error to the container', () => {
    render(<LineChartCard data={data} error="Nothing serves /api/history (HTTP 404)." />)

    expect(screen.getByTestId('chart-container')).toHaveAttribute(
      'data-error',
      'Nothing serves /api/history (HTTP 404).',
    )
  })
})

describe('LineChartCard chart styling', () => {
  /** The props the card last handed to `LineChart`. */
  const lineChartProps = (): Record<string, any> =>
    vi.mocked(LineChart).mock.calls.at(-1)![0] as unknown as Record<string, any>

  it('leaves width, fill opacity and chart style to the chart by default', () => {
    render(<LineChartCard data={data} />)

    const props = lineChartProps()
    expect(props.data.datasets[0].borderWidth).toBeUndefined()
    expect(props.data.datasets[0].fillOpacity).toBeUndefined()
    expect(props.chartStyle).toBeUndefined()
    expect(props.skipFinerTimeLabels).toBeUndefined()
  })

  it("passes a dataset's borderWidth and fillOpacity on to the chart", () => {
    const styled: LineChartCardData = {
      datasets: [
        { ...data.datasets[0]!, borderWidth: 1.5, fill: true, fillOpacity: 0.3 },
        { ...data.datasets[0]!, label: 'Nominal', lineStyle: 'dashed', borderWidth: 1 },
      ],
    }
    render(<LineChartCard data={styled} />)

    const [measured, nominal] = lineChartProps().data.datasets
    expect(measured).toMatchObject({ borderWidth: 1.5, fill: true, fillOpacity: 0.3 })
    expect(nominal).toMatchObject({ borderWidth: 1, lineStyle: 'dashed' })
  })

  it('passes chartStyle and skipFinerTimeLabels through chartProps', () => {
    const chartStyle = {
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: 10,
      textColor: '#ffffff66',
      gridColor: '#ffffff14',
      axisLineColor: '#ffffff14',
      boldTimeLabels: false,
      scaleMargins: { top: 0.1, bottom: 0.05 },
      edgeToEdge: true,
    }
    render(
      <LineChartCard
        data={data}
        chartProps={{ chartStyle, customDateFormat: 'dd/MM', skipFinerTimeLabels: true }}
      />,
    )

    expect(lineChartProps()).toMatchObject({
      chartStyle,
      customDateFormat: 'dd/MM',
      skipFinerTimeLabels: true,
    })
  })
})
