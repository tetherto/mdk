import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { PowerAdjustment } from '../../../hooks/use-power-adjustment'
import type { PowerSelection } from '../../../hooks/use-power-selection'
import type { ContainerMiner } from '../../../utils/container-layout'
import { createMiner, layoutOf } from '../../../utils/specs/container-fixtures'
import { COMMANDS_OFF_MESSAGE } from '../power-commands'
import { PowerAdjustmentPanel } from '../power-adjustment-panel'
import { makeMiner } from './fixtures'

// The panel is fully controlled, so its state arrives as plain objects — no
// hook needed to drive it, and the spec says exactly what it is given.
const selectionOf = (miners: ContainerMiner[] = []): PowerSelection => ({
  miners,
  ids: new Set(miners.map((miner) => miner.id)),
  onToggle: vi.fn(),
  onSelectAll: vi.fn(),
  onClear: vi.fn(),
  selectableCount: 4,
})

const adjustmentOf = (overrides: Partial<PowerAdjustment> = {}): PowerAdjustment => ({
  pct: 80,
  maxPct: 100,
  onSlide: vi.fn(),
  fieldText: '80',
  onFieldChange: vi.fn(),
  onFieldBlur: vi.fn(),
  name: '2 miners',
  sharedPct: 80,
  canApply: true,
  commandsOff: false,
  controlsUnsupported: false,
  sending: false,
  pending: undefined,
  onApply: vi.fn(),
  onConfirm: vi.fn(),
  onCancel: vi.fn(),
  ...overrides,
})

const renderPanel = (adjustment: PowerAdjustment, unitNoun?: string) =>
  render(
    <PowerAdjustmentPanel
      selection={selectionOf([makeMiner()])}
      adjustment={adjustment}
      unitNoun={unitNoun}
    />,
  )

describe('PowerAdjustmentPanel', () => {
  it('offers the working surface on a unit that has controls', () => {
    renderPanel(adjustmentOf())

    expect(screen.getByRole('slider', { name: 'Power percentage' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton')).toBeInTheDocument()
  })

  it('drops the whole working surface on a unit with no controls', () => {
    renderPanel(adjustmentOf({ controlsUnsupported: true }))

    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.getByText('Controls are not supported on this container.')).toBeInTheDocument()
  })

  it('keeps its heading, so the panel does not vanish from the layout unexplained', () => {
    renderPanel(adjustmentOf({ controlsUnsupported: true }))

    expect(screen.getByRole('heading', { name: 'Power Controls' })).toBeInTheDocument()
  })

  it('calls the unit what the deployment calls it', () => {
    renderPanel(adjustmentOf({ controlsUnsupported: true }), 'group')

    expect(screen.getByText('Controls are not supported on this group.')).toBeInTheDocument()
  })

  it('still shows the disabled surface when the site merely has commands off', () => {
    // Regression guard: commands-off is a setting that can come back on, so
    // its controls stay on screen. The two states must not converge.
    renderPanel(adjustmentOf({ canApply: false, commandsOff: true }))

    expect(screen.getByRole('slider', { name: 'Power percentage' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    expect(screen.getByText(COMMANDS_OFF_MESSAGE)).toBeInTheDocument()
  })

  describe('the ceiling the hook reports', () => {
    it('opens the slider and the field up to it', () => {
      // The panel takes the maximum from the adjustment rather than a prop of
      // its own, so a site allowing 200% cannot end up with a 100% slider.
      renderPanel(adjustmentOf({ maxPct: 200 }))

      expect(screen.getByRole('slider', { name: 'Power percentage' })).toHaveAttribute(
        'aria-valuemax',
        '200',
      )
      expect(screen.getByRole('spinbutton')).toHaveAttribute('max', '200')
    })

    it('scales the tick marks to it', () => {
      renderPanel(adjustmentOf({ maxPct: 200 }))

      expect(screen.getByText('150%')).toBeInTheDocument()
    })
  })

  describe('the selection, given a layout', () => {
    const a = createMiner({ id: 'a', position: '1-1-1' })
    const layout = layoutOf([a, createMiner({ id: 'b', position: '1-1-2' })])

    const renderWithLayout = (miners: ContainerMiner[]) =>
      render(
        <PowerAdjustmentPanel
          selection={selectionOf(miners)}
          adjustment={adjustmentOf()}
          layout={layout}
        />,
      )

    it('lists the picked sockets under the rack they sit in', () => {
      renderWithLayout([a])

      expect(screen.getByText('Rack 1')).toBeInTheDocument()
      expect(screen.getByText('Socket: 1-1-1')).toBeInTheDocument()
      // The one left unpicked is not in the list.
      expect(screen.queryByText('Socket: 1-1-2')).not.toBeInTheDocument()
    })

    it('counts the selection against the container it came from', () => {
      renderWithLayout([])

      expect(
        screen.getByRole('heading', { name: `Selected 0 sockets from ${layout.container.name}` }),
      ).toBeInTheDocument()
    })

    it('prompts rather than sitting empty while nothing is picked', () => {
      renderWithLayout([])

      expect(screen.getByText(/Pick sockets on the grid/)).toBeInTheDocument()
    })
  })

  it('leaves the breakdown out when it is given no layout', () => {
    // Without a layout the panel cannot say which rack a socket is in, and a
    // list of bare positions would be worse than none.
    renderPanel(adjustmentOf())

    expect(screen.queryByText(/^Selected /)).not.toBeInTheDocument()
  })
})
