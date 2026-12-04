import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { layoutMetricsOf } from '../../../utils/container-layout'
import { createMiner } from '../../../utils/specs/container-fixtures'
import { MetricGrid, NO_SOCKET_SELECTED, PanelHint, PanelSection, SidePanel } from '../side-panel'

describe('SidePanel', () => {
  it('is named after the container, so it is findable whatever is selected', () => {
    render(
      <SidePanel title="Container 1" subtitle={NO_SOCKET_SELECTED}>
        <p>body</p>
      </SidePanel>,
    )

    expect(screen.getByRole('complementary', { name: 'Container 1' })).toBeInTheDocument()
    expect(screen.getByText(NO_SOCKET_SELECTED)).toBeInTheDocument()
  })
})

describe('PanelSection', () => {
  it('labels each block, so a screen reader can skip between them', () => {
    render(
      <PanelSection title="Miner Metrics">
        <p>rows</p>
      </PanelSection>,
    )

    expect(screen.getByRole('region', { name: 'Miner Metrics' })).toBeInTheDocument()
  })
})

describe('MetricGrid', () => {
  it('lists each reading under its label', () => {
    render(<MetricGrid rows={layoutMetricsOf(createMiner({ hashrateThs: 101.84 }))} />)

    expect(screen.getByText('Hash Rate')).toBeInTheDocument()
    expect(screen.getByText('101.84 TH/s')).toBeInTheDocument()
  })

  it("carries a status row's socket state, so the panel and the grid agree", () => {
    // The colour itself is the stylesheet's; what matters here is that the
    // state travels with the row rather than being re-derived in the panel.
    render(<MetricGrid rows={layoutMetricsOf(createMiner({ status: 'error', hashrateThs: 0 }))} />)

    expect(screen.getByText('Error')).toHaveAttribute('data-state', 'error')
  })

  it('leaves a row without a state unmarked', () => {
    render(<MetricGrid rows={[{ label: 'IP', value: '10.1.1.21' }]} />)

    expect(screen.getByText('10.1.1.21')).not.toHaveAttribute('data-state')
  })
})

describe('PanelHint', () => {
  it('says what a section is waiting for instead of sitting empty', () => {
    render(<PanelHint>Select a socket to see its miner.</PanelHint>)

    expect(screen.getByText('Select a socket to see its miner.')).toBeInTheDocument()
  })
})
