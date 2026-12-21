import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { RackTable } from '../rack-table'
import { SocketLegend } from '../socket-legend'
import { DEFAULT_ZOOM, SocketZoomControls, ZOOM_LEVELS } from '../socket-zoom-controls'
import { makeCard, makeMiner, makeRack } from './fixtures'
import { socketStateCountsOf } from '../../../utils/container-layout'

describe('SocketZoomControls', () => {
  it('steps one level at a time, in both directions', async () => {
    const onZoomChange = vi.fn()
    render(<SocketZoomControls zoom={1} onZoomChange={onZoomChange} />)

    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(onZoomChange).toHaveBeenLastCalledWith(1.25)

    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(onZoomChange).toHaveBeenLastCalledWith(0.75)
  })

  it('disables the button at each end of the range, rather than no-opping', () => {
    const { rerender } = render(<SocketZoomControls zoom={ZOOM_LEVELS[0]} onZoomChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled()

    rerender(<SocketZoomControls zoom={ZOOM_LEVELS.at(-1)!} onZoomChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
  })

  it('disables Reset only at the default level', async () => {
    const onZoomChange = vi.fn()
    const { rerender } = render(
      <SocketZoomControls zoom={DEFAULT_ZOOM} onZoomChange={onZoomChange} />,
    )
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()

    rerender(<SocketZoomControls zoom={1.5} onZoomChange={onZoomChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))

    expect(onZoomChange).toHaveBeenCalledWith(DEFAULT_ZOOM)
  })
})

describe('SocketLegend', () => {
  const rack = makeRack([makeMiner({ id: 'a' }), makeMiner({ id: 'b', status: 'error' }), null])

  it('lists every state and both power keys, including the states at zero', () => {
    render(<SocketLegend stateCounts={socketStateCountsOf([rack])} />)

    const items = screen.getByRole('list', { name: 'Legend' }).querySelectorAll('li')

    // Eight states plus the two power keys: the strip behind a socket's
    // position and the tile's tint answer different questions, so the legend
    // has to explain both.
    expect(items).toHaveLength(10)
    expect(screen.getByText('Socket On')).toBeInTheDocument()
    expect(screen.getByText('Offline').parentElement).toHaveTextContent('0')
    expect(screen.getByText('Mining with Error').parentElement).toHaveTextContent('1')
    expect(screen.getByText('No Miner').parentElement).toHaveTextContent('1')
  })

  it('is the plain key when no counts are given', () => {
    // The design's legend carries no numbers; a consumer that has them can
    // still pass them, so one component serves both without a variant prop.
    render(<SocketLegend />)

    expect(screen.getByText('No Miner').parentElement?.textContent).not.toMatch(/\d/)
  })

  it('spells out what the number on a tile means when given a caption', () => {
    render(
      <SocketLegend
        stateCounts={socketStateCountsOf([rack])}
        caption="Sockets show the miner's hash rate in TH/s."
      />,
    )

    expect(screen.getByText(/hash rate in TH\/s/)).toBeInTheDocument()
  })
})

describe('RackTable', () => {
  it('shows each rack in display units, with a fallback for no hashrate', () => {
    render(<RackTable racks={makeCard().racks} />)

    expect(screen.getByText('418 kW')).toBeInTheDocument()
    expect(screen.getByText('13.30 PH/s')).toBeInTheDocument()
    expect(screen.getByText('31.40 W/TH/s')).toBeInTheDocument()
    expect(screen.getByText('-')).toBeInTheDocument()
  })

  it('retitles the first column for a site that does not call them racks', () => {
    render(<RackTable racks={makeCard().racks} rackHeader="Group" />)

    expect(screen.getByText('Group')).toBeInTheDocument()
    expect(screen.queryByText('Rack')).not.toBeInTheDocument()
  })
})
