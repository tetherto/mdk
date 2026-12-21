import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BarChart } from '../index'

type CanvasProps = {
  data: { labels?: unknown[]; datasets: Record<string, unknown>[] }
  options: Record<string, any>
  showDataLabels?: boolean
  ariaLabel?: string
}

const canvas = vi.hoisted(() => ({ last: undefined as CanvasProps | undefined }))

vi.mock('../bar-canvas', () => ({
  default: (props: CanvasProps) => {
    canvas.last = props
    return <div data-testid="bar-canvas" />
  },
}))

const months = (n: number): string[] => Array.from({ length: n }, (_, i) => `M${i + 1}`)

const renderChart = async (props: Partial<Parameters<typeof BarChart>[0]>) => {
  render(<BarChart data={{ labels: [], datasets: [] }} {...props} />)
  await screen.findByTestId('bar-canvas')
  return canvas.last!
}

// The display callback chartjs-plugin-datalabels calls for each bar
const displayed = (
  props: CanvasProps,
  datasetIndex: number,
  dataIndex: number,
  isDatasetVisible: (index: number) => boolean = () => true,
): boolean => {
  const dataset = props.data.datasets[datasetIndex] as { data: unknown[] }
  return props.options.plugins.datalabels.display({
    chart: { data: props.data, isDatasetVisible },
    dataset,
    datasetIndex,
    dataIndex,
  })
}

beforeEach(() => {
  canvas.last = undefined
})

describe('BarChart showDataLabels="auto"', () => {
  it('labels the bars when every bar has room', async () => {
    const props = await renderChart({
      data: { labels: months(13), datasets: [{ label: 'Revenue', data: months(13).map(() => 5) }] },
      showDataLabels: 'auto',
    })

    expect(props.showDataLabels).toBe(true)
    expect(props.options.layout.padding.top).toBe(20)
    expect(displayed(props, 0, 0)).toBe(true)
  })

  it('leaves the labels out when the bars are too many', async () => {
    const props = await renderChart({
      data: {
        labels: months(7),
        datasets: [
          { label: 'A', data: months(7).map(() => 1) },
          { label: 'B', data: months(7).map(() => 1) },
        ],
      },
      showDataLabels: 'auto',
    })

    expect(displayed(props, 0, 0)).toBe(false)
    // Kept anyway, so labels that appear once the legend hides a series are not clipped
    expect(props.options.layout.padding.top).toBe(20)
  })

  it('does not count a hidden series', async () => {
    const props = await renderChart({
      data: {
        labels: months(7),
        datasets: [
          { label: 'A', data: months(7).map(() => 1) },
          { label: 'B', hidden: true, data: months(7).map(() => 1) },
        ],
      },
      showDataLabels: 'auto',
    })

    expect(props.options.layout.padding.top).toBe(20)
    expect(displayed(props, 0, 0, (i) => i === 0)).toBe(true)
  })

  it('counts again when the legend hides or shows a series', async () => {
    const props = await renderChart({
      data: {
        labels: months(7),
        datasets: [
          { label: 'A', data: months(7).map(() => 1) },
          { label: 'B', data: months(7).map(() => 1) },
        ],
      },
      showDataLabels: 'auto',
    })

    expect(displayed(props, 0, 0)).toBe(false)
    expect(displayed(props, 0, 0, (i) => i === 0)).toBe(true)
  })

  it('counts a stack as one bar and lines as none', async () => {
    const props = await renderChart({
      data: {
        labels: months(12),
        datasets: [
          { label: 'Subsidy', stack: 'revenue', data: months(12).map(() => 1) },
          { label: 'Fees', stack: 'revenue', data: months(12).map(() => 1) },
          { label: 'Price', type: 'line', data: months(12).map(() => 1) },
        ],
      },
      isStacked: true,
      showDataLabels: 'auto',
    })

    // 12 buckets of one stack each fit; counting both stacked series or the line would not
    expect(displayed(props, 1, 0)).toBe(true)
  })

  it('keeps every side of a numeric padding when it adds room for labels', async () => {
    const props = await renderChart({
      data: { labels: months(3), datasets: [{ label: 'A', data: [1, 2, 3] }] },
      options: { layout: { padding: 30 } },
      showDataLabels: 'auto',
    })

    expect(props.options.layout.padding).toEqual({ top: 30, right: 30, bottom: 30, left: 30 })
  })

  it('raises only the top of a smaller padding', async () => {
    const props = await renderChart({
      data: { labels: months(3), datasets: [{ label: 'A', data: [1, 2, 3] }] },
      options: { layout: { padding: { top: 4, left: 8 } } },
      showDataLabels: true,
    })

    expect(props.options.layout.padding).toEqual({ top: 20, left: 8 })
  })

  it('skips a value that reads as zero once formatted', async () => {
    const props = await renderChart({
      data: { labels: months(3), datasets: [{ label: 'A', data: [0, 0.001, 2.5] }] },
      showDataLabels: 'auto',
      formatDataLabel: (v: number) => v.toFixed(2),
    })

    expect(displayed(props, 0, 0)).toBe(false)
    expect(displayed(props, 0, 1)).toBe(false)
    expect(displayed(props, 0, 2)).toBe(true)
  })

  it('keeps labelling zeros when showDataLabels is true', async () => {
    const props = await renderChart({
      data: { labels: months(2), datasets: [{ label: 'A', data: [0, 3] }] },
      showDataLabels: true,
    })

    expect(displayed(props, 0, 0)).toBe(true)
  })
})

describe('BarChart datasets', () => {
  it('keeps a solid fill from buildBarChartData as given', async () => {
    const props = await renderChart({
      data: {
        labels: ['a'],
        datasets: [
          { type: 'bar', label: 'Solid', data: [1], backgroundColor: '#ff000080', _fill: 'solid' },
          { type: 'bar', label: 'Gradient', data: [1], backgroundColor: '#00ff00' },
        ],
      },
    })

    expect(props.data.datasets[0]?.backgroundColor).toBe('#ff000080')
    expect(typeof props.data.datasets[1]?.backgroundColor).toBe('function')
  })
})

describe('BarChart ariaLabel', () => {
  it('passes the label to the canvas', async () => {
    const props = await renderChart({ ariaLabel: 'Revenue over 13 months' })

    expect(props.ariaLabel).toBe('Revenue over 13 months')
  })
})
