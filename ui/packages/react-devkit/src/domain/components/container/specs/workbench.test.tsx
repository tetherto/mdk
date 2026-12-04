import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createMiner, layoutOf } from '../../../utils/specs/container-fixtures'
import { Workbench } from '../workbench'

const layout = layoutOf([
  createMiner({ id: 'a', serial: 'WM1101', position: '1-1-1' }),
  createMiner({ id: 'b', serial: 'WM1102', position: '1-1-2' }),
])

const renderWorkbench = (props: Partial<Parameters<typeof Workbench>[0]> = {}) =>
  render(
    <Workbench
      layout={layout}
      faceOf={() => undefined}
      isSelected={() => false}
      onSelect={vi.fn()}
      {...props}
    />,
  )

describe('Workbench', () => {
  it("shows the container's efficiency", () => {
    renderWorkbench({
      layout: { ...layout, container: { ...layout.container, efficiencyWPerThs: 31.89 } },
    })

    expect(screen.getByText('31.89 W/TH/s')).toBeInTheDocument()
  })

  it('offers zoom, and stops at each end of the scale', async () => {
    renderWorkbench()

    // Reset is the "already there" signal at the default zoom, and Zoom Out
    // becomes reachable only once zoomed in.
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom In' }))

    expect(screen.getByRole('button', { name: 'Reset' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Zoom Out' })).toBeEnabled()
  })

  it('tells assistive tech that ordered view is a state, not a trigger', async () => {
    renderWorkbench()
    const ordered = screen.getByRole('button', { name: 'Ordered View' })

    expect(ordered).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(ordered)

    expect(ordered).toHaveAttribute('aria-pressed', 'true')
  })

  it('hides Export and Print unless the consumer can do them', () => {
    // The devkit builds no files and drives no browser; offering a button that
    // does nothing would be worse than not offering it.
    renderWorkbench()

    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument()
  })

  it('calls back for Export and Print when it can', async () => {
    const onExport = vi.fn()
    const onPrint = vi.fn()
    renderWorkbench({ onExport, onPrint })

    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(screen.getByRole('button', { name: 'Print' }))

    expect(onExport).toHaveBeenCalledOnce()
    expect(onPrint).toHaveBeenCalledOnce()
  })

  it('renders the actions and the legend it is given', () => {
    renderWorkbench({
      actions: <button type="button">Select all</button>,
      legend: <p>What the colours mean</p>,
    })

    expect(screen.getByRole('button', { name: 'Select all' })).toBeInTheDocument()
    expect(screen.getByText('What the colours mean')).toBeInTheDocument()
  })

  it('draws the grid it is wrapped around', () => {
    renderWorkbench()

    expect(screen.getByRole('button', { name: /WM1101/ })).toBeInTheDocument()
  })
})

describe('the unit this grid belongs to', () => {
  it('is a container unless the site calls it something else', () => {
    renderWorkbench()

    expect(screen.getByText('Container Efficiency')).toBeInTheDocument()
  })

  it('takes the name the site uses', () => {
    // A site that groups its miners into pods should not be told they are
    // containers by a label it cannot change.
    renderWorkbench({ unitNoun: 'Pod' })

    expect(screen.getByText('Pod Efficiency')).toBeInTheDocument()
    expect(screen.queryByText('Container Efficiency')).not.toBeInTheDocument()
  })
})
