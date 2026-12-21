import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { forwardRef, useImperativeHandle } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { DoughnutChart } from '../index'

type CanvasProps = {
  ariaLabel?: string
  data: { datasets: Array<{ data: number[] }> }
  options: {
    plugins: {
      tooltip: {
        callbacks?: { label?: (ctx: unknown) => string[] }
        external?: unknown
      }
    }
  }
}

// The real canvas needs Chart.js and a 2D context; record what it was given instead.
const canvas = vi.hoisted(() => ({
  props: undefined as CanvasProps | undefined,
  hidden: undefined as Set<number> | undefined,
}))
// It stands in for the chart's slice visibility too, which the legend toggles through the ref.
vi.mock('../doughnut-canvas', () => ({
  default: forwardRef((props: CanvasProps, ref) => {
    canvas.props = props
    useImperativeHandle(ref, () => {
      const hidden = new Set<number>()
      canvas.hidden = hidden
      return {
        toggleDataVisibility: (i: number) => (hidden.has(i) ? hidden.delete(i) : hidden.add(i)),
        getDataVisibility: (i: number) => !hidden.has(i),
        update: () => undefined,
      }
    }, [])
    return null
  }),
}))

const data = [
  { label: 'Subsidy', value: 199 },
  { label: 'Fees', value: 1 },
]

describe('DoughnutChart minSliceAngle', () => {
  it('draws a small slice at the minimum angle but keeps the legend on the true values', async () => {
    render(<DoughnutChart data={data} minSliceAngle={10} />)

    await waitFor(() => expect(canvas.props).toBeDefined())
    const [subsidy, fees] = canvas.props!.data.datasets[0]!.data
    expect((fees! / (subsidy! + fees!)) * 360).toBeCloseTo(10)
    expect(screen.getByText('(0.50%)')).toBeInTheDocument()
  })

  it('shows the true value in the default tooltip', async () => {
    render(<DoughnutChart data={data} minSliceAngle={10} />)

    await waitFor(() => expect(canvas.props).toBeDefined())
    const label = canvas.props!.options.plugins.tooltip.callbacks!.label!
    const drawnFees = canvas.props!.data.datasets[0]!.data[1]
    expect(label({ dataIndex: 1, parsed: drawnFees, label: 'Fees' })).toEqual(['Fees', '1 (0.50%)'])
  })

  it('draws every slice to scale by default', async () => {
    render(<DoughnutChart data={data} />)

    await waitFor(() => expect(canvas.props).toBeDefined())
    expect(canvas.props!.data.datasets[0]!.data).toEqual([199, 1])
  })
})

describe('DoughnutChart with every slice hidden', () => {
  const toggle = (label: string) =>
    fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }))

  it('says so in the ring once the legend hides every slice', async () => {
    render(<DoughnutChart data={data} />)
    await waitFor(() => expect(canvas.props).toBeDefined())

    toggle('Subsidy')
    expect(screen.queryByText('All slices hidden')).not.toBeInTheDocument()
    toggle('Fees')
    expect(screen.getByText('All slices hidden')).toBeInTheDocument()
    toggle('Fees')
    expect(screen.queryByText('All slices hidden')).not.toBeInTheDocument()
  })

  it('counts a slice with no value as hidden already', async () => {
    render(
      <DoughnutChart
        data={[
          { label: 'Subsidy', value: 5 },
          { label: 'Fees', value: 0 },
        ]}
      />,
    )
    await waitFor(() => expect(canvas.props).toBeDefined())

    toggle('Subsidy')
    expect(screen.getByText('All slices hidden')).toBeInTheDocument()
  })

  it('takes a message of its own, or none', async () => {
    const { rerender } = render(<DoughnutChart data={data} allHiddenMessage="Pick a slice" />)
    await waitFor(() => expect(canvas.props).toBeDefined())
    toggle('Subsidy')
    toggle('Fees')
    expect(screen.getByText('Pick a slice')).toBeInTheDocument()

    rerender(<DoughnutChart data={data} allHiddenMessage={null} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows every slice again when resetKey changes, in the legend and the chart', async () => {
    const { rerender } = render(<DoughnutChart data={data} resetKey="all" />)
    await waitFor(() => expect(canvas.props).toBeDefined())
    toggle('Subsidy')
    toggle('Fees')
    expect(screen.getByText('All slices hidden')).toBeInTheDocument()

    rerender(<DoughnutChart data={data} resetKey="offline" />)
    await waitFor(() => expect(screen.queryByText('All slices hidden')).not.toBeInTheDocument())
    expect(canvas.hidden?.size).toBe(0)
    expect(canvas.props!.data.datasets[0]!.data).toEqual([199, 1])
  })

  it('treats a resetKey of another type as a new key', async () => {
    const { rerender } = render(<DoughnutChart data={data} resetKey={1} />)
    await waitFor(() => expect(canvas.props).toBeDefined())
    toggle('Fees')
    expect(canvas.hidden?.has(1)).toBe(true)

    rerender(<DoughnutChart data={data} resetKey="1" />)
    await waitFor(() => expect(canvas.hidden?.size).toBe(0))
  })

  it('keeps hidden slices while resetKey and the labels stay the same', async () => {
    const { rerender } = render(<DoughnutChart data={data} resetKey="all" />)
    await waitFor(() => expect(canvas.props).toBeDefined())
    toggle('Fees')

    rerender(
      <DoughnutChart
        data={[
          { label: 'Subsidy', value: 150 },
          { label: 'Fees', value: 3 },
        ]}
        resetKey="all"
      />,
    )
    expect(canvas.hidden?.has(1)).toBe(true)
    expect(screen.getByRole('button', { name: /Fees/ })).toHaveClass(
      'mdk-doughnut-chart__legend-item--hidden',
    )
  })

  it('shows nothing for a chart with no data', async () => {
    render(<DoughnutChart data={[]} />)
    expect(screen.queryByText('All slices hidden')).not.toBeInTheDocument()
  })
})

describe('DoughnutChart ariaLabel', () => {
  it('passes the label to the canvas', async () => {
    render(<DoughnutChart data={data} ariaLabel="Subsidy 199, Fees 1" />)

    await waitFor(() => expect(canvas.props).toBeDefined())
    expect(canvas.props!.ariaLabel).toBe('Subsidy 199, Fees 1')
  })
})
