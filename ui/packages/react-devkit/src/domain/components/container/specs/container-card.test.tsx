import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ContainerCard } from '../container-card'
import { makeCard } from './fixtures'

describe('ContainerCard rack heading', () => {
  it('heads the rack column "Rack" by default', () => {
    render(<ContainerCard card={makeCard()} href="#/c/1" />)

    expect(screen.getByRole('columnheader', { name: 'Rack' })).toBeInTheDocument()
  })

  it('forwards rackHeader, for a unit whose subdivisions are not racks', () => {
    // `RackTable` has always taken this; the card simply dropped it, so there
    // was no way to relabel the column through the card.
    render(<ContainerCard card={makeCard()} href="#/c/1" rackHeader="Group" />)

    expect(screen.getByRole('columnheader', { name: 'Group' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Rack' })).not.toBeInTheDocument()
  })
})

describe('ContainerCard', () => {
  it('shows the container in display units', () => {
    render(<ContainerCard card={makeCard()} />)

    expect(screen.getByText('Container 1')).toBeInTheDocument()
    expect(screen.getByText('Whatsminer M56S')).toBeInTheDocument()
    expect(screen.getByText('1,248 kW')).toBeInTheDocument()
    expect(screen.getByText('31.90 W/TH/s')).toBeInTheDocument()
    expect(screen.getByText('39.12 PH/s')).toBeInTheDocument()
  })

  it('links the title, so the detail page is reachable without a mouse', () => {
    render(<ContainerCard card={makeCard()} href="#/containers/container-1" />)

    expect(screen.getByRole('link', { name: 'Container 1' })).toHaveAttribute(
      'href',
      '#/containers/container-1',
    )
  })

  it('renders the title through titleAs, for a router that owns its own links', () => {
    render(
      <ContainerCard
        card={makeCard()}
        titleAs={({ className, children }) => (
          <a className={className} href="/routed" data-testid="routed">
            {children}
          </a>
        )}
      />,
    )

    expect(screen.getByTestId('routed')).toHaveAttribute('href', '/routed')
  })

  it('opens on a click of the card surface', async () => {
    const onOpen = vi.fn()
    render(<ContainerCard card={makeCard()} onOpen={onOpen} />)

    await userEvent.click(screen.getByText('Whatsminer M56S'))

    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('does not open on a click of a control inside it', async () => {
    const onOpen = vi.fn()
    render(
      <ContainerCard
        card={makeCard()}
        onOpen={onOpen}
        controls={<button type="button">Set power mode</button>}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Set power mode' }))

    expect(onOpen).not.toHaveBeenCalled()
  })

  it('does not open on a click of a field inside the controls slot', async () => {
    const onOpen = vi.fn()
    render(
      <ContainerCard
        card={makeCard()}
        onOpen={onOpen}
        controls={
          <label>
            Power %
            <input type="number" defaultValue={80} />
          </label>
        }
      />,
    )

    // `controls` is an open slot, so this has to hold for any widget a consumer
    // puts there — navigating away mid-edit is the worst failure the card has.
    await userEvent.click(screen.getByRole('spinbutton'))
    await userEvent.click(screen.getByText('Power %'))

    expect(onOpen).not.toHaveBeenCalled()
  })

  it('does not open on a click of the title link, which navigates on its own', async () => {
    const onOpen = vi.fn()
    render(<ContainerCard card={makeCard()} href="#/x" onOpen={onOpen} />)

    await userEvent.click(screen.getByRole('link', { name: 'Container 1' }))

    expect(onOpen).not.toHaveBeenCalled()
  })

  it('lists the racks and the miner status counts', () => {
    render(<ContainerCard card={makeCard()} />)

    expect(screen.getByText('Rack 1')).toBeInTheDocument()
    expect(screen.getByText('Rack 2')).toBeInTheDocument()
    // A rack with no hashrate shows the fallback, not a misleading 0.00 W/TH/s.
    expect(screen.getAllByText('-').length).toBeGreaterThan(0)
  })
})
