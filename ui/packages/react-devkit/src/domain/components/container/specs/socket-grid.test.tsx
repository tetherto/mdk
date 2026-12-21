import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { heatColorOf } from '../../../utils/container-heat'
import {
  createMiner,
  layoutOf,
  layoutOfRacks,
  rackOf,
} from '../../../utils/specs/container-fixtures'
import type { SocketFace } from '../socket-grid'
import { SocketGrid } from '../socket-grid'

const layout = layoutOf([
  createMiner({ id: 'a', serial: 'WM1101', position: '1-1-1' }),
  createMiner({ id: 'b', serial: 'WM1102', position: '1-1-2', status: 'error', hashrateThs: 0 }),
  null,
])

const noFace = () => undefined
const never = () => false

const renderGrid = (props: Partial<Parameters<typeof SocketGrid>[0]> = {}) =>
  render(
    <SocketGrid layout={layout} faceOf={noFace} isSelected={never} onSelect={vi.fn()} {...props} />,
  )

describe('SocketGrid', () => {
  it('names each rack, so a screen reader can tell them apart', () => {
    renderGrid()

    expect(screen.getByRole('region', { name: 'Rack 1' })).toBeInTheDocument()
  })

  it('makes a socket holding a miner a button, labelled with where it is and what it is', () => {
    renderGrid()

    expect(
      screen.getByRole('button', { name: 'Socket 1-1-1, WM1101, Normal, Socket On' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Socket 1-1-2, WM1102, Error, Socket On' }),
    ).toBeInTheDocument()
  })

  it('renders an empty socket as an image, not a button nobody can press', () => {
    renderGrid()

    expect(screen.getByRole('img', { name: /no miner/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })

  it('makes an empty socket a pickable button when the view can show one', async () => {
    const onSelectEmpty = vi.fn()
    renderGrid({ onSelectEmpty, isEmptySelected: (socket) => socket.position === '1-1-3' })

    const empty = screen.getByRole('button', { name: /no miner/ })

    expect(screen.queryByRole('img', { name: /no miner/ })).not.toBeInTheDocument()
    expect(empty).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(empty)

    expect(onSelectEmpty).toHaveBeenCalledWith(expect.objectContaining({ miner: null }))
  })

  it('reaches an empty socket by keyboard once it is pickable', async () => {
    const onSelectEmpty = vi.fn()
    renderGrid({ onSelectEmpty })

    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')

    expect(onSelectEmpty).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /no miner/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('hands the clicked socket’s miner back', async () => {
    const onSelect = vi.fn()
    renderGrid({ onSelect })

    await userEvent.click(screen.getByRole('button', { name: /WM1101/ }))

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
  })

  it('marks a picked miner pressed, whichever way the view decides', () => {
    // A predicate rather than an id or a set: the layout view picks one miner
    // and the power-adjustment view picks many, and the grid serves both.
    renderGrid({ isSelected: (miner) => miner.id === 'b' })

    expect(screen.getByRole('button', { name: /WM1102/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /WM1101/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('says what the PDU knows about a socket, including when it knows nothing', () => {
    const unknown = layoutOf([createMiner({ id: 'a', serial: 'WM1101', position: '1-1-1' })])
    const [socket] = unknown.racks[0]?.sockets ?? []
    if (socket !== undefined) socket.power = 'unknown'
    render(<SocketGrid layout={unknown} faceOf={noFace} isSelected={never} onSelect={vi.fn()} />)

    // No "Socket On" or "Socket Off": an unread PDU must not be reported as
    // either, which is the whole reason `unknown` exists.
    expect(screen.getByRole('button', { name: 'Socket 1-1-1, WM1101, Normal' })).toBeInTheDocument()
  })

  it('shows the lines the view gives it, and reads them out too', () => {
    const faceOf = (): SocketFace => ({ lines: ['3.25 kW', '12.4 A'] })
    renderGrid({ faceOf })

    expect(screen.getByRole('button', { name: /WM1101.*3\.25 kW, 12\.4 A$/ })).toBeInTheDocument()
    expect(screen.getAllByText('12.4 A').length).toBeGreaterThan(0)
  })

  it('paints a heat fill the stylesheet could not have known in advance', () => {
    // The fill is interpolated per reading, so it rides a custom property;
    // `data-heat` carries the ink that keeps the value legible on it.
    const heat = heatColorOf(30, { low: 20, median: 30, high: 40 })
    const faceOf = (): SocketFace => ({ lines: ['30°'], heat })
    renderGrid({ faceOf })

    const tile = screen.getByRole('button', { name: /WM1101/ })

    expect(tile).toHaveAttribute('data-heat', heat === 'none' ? 'none' : heat.ink)
    expect(tile.getAttribute('style')).toContain('--mdk-socket-heat')
  })

  it('leaves a socket with no reading uncoloured rather than guessing one', () => {
    const faceOf = (): SocketFace => ({ lines: ['—'], heat: 'none' })
    renderGrid({ faceOf })

    expect(screen.getByRole('button', { name: /WM1101/ })).toHaveAttribute('data-heat', 'none')
  })

  it('lists every socket in position order when ordered, instead of a column per rack', () => {
    const twoRacks = layoutOfRacks([
      rackOf([createMiner({ id: 'a', position: '1-2-1' })], { id: 'r2', name: 'Rack 2' }),
      rackOf([createMiner({ id: 'b', position: '1-1-1' })]),
    ])
    render(
      <SocketGrid
        layout={twoRacks}
        ordered
        faceOf={noFace}
        isSelected={never}
        onSelect={vi.fn()}
      />,
    )

    expect(screen.queryByRole('region', { name: 'Rack 1' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button').map((tile) => tile.textContent)).toEqual([
      '1-1-1',
      '1-2-1',
    ])
  })
})
