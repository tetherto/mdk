import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ConsumptionBreakdown, ShareBar } from '..'

const slices = [
  { id: 'pm-01', name: 'PM-01', sharePct: 60, color: '#f7931a' },
  { id: 'rest', name: 'Not metered', sharePct: 40 },
]

const rows = [
  { id: 'total', source: 'Site meter (total)', powerKw: 1000, sharePct: 100, isTotal: true },
  { id: 'pm-01', source: 'PM-01 · Container 1', powerKw: 600, sharePct: 60, color: '#f7931a' },
  { id: 'rest', source: 'Not metered', powerKw: 400, sharePct: 40 },
]

describe('ShareBar', () => {
  it('draws one segment per part, sized by its share, with its name and share inside', () => {
    render(<ShareBar segments={slices} label="Shares" />)

    const bar = screen.getByRole('img', { name: /^Shares/ })
    const segments = bar.querySelectorAll<HTMLElement>('.mdk-share-bar__segment')
    expect(segments.length).toBe(2)
    expect(segments[0]!.style.flexGrow).toBe('60')
    expect(segments[0]).toHaveTextContent('PM-01')
    expect(segments[0]).toHaveTextContent('60.00%')
    expect(segments[0]).toHaveAttribute('title', 'PM-01: 60.00%')
  })

  it('passes a colour to its segment and leaves the default to the stylesheet', () => {
    render(<ShareBar segments={slices} label="Shares" />)

    const segments = screen
      .getByRole('img', { name: /^Shares/ })
      .querySelectorAll<HTMLElement>('.mdk-share-bar__segment')
    expect(segments[0]!.style.getPropertyValue('--mdk-share-bar-color')).toBe('#f7931a')
    expect(segments[1]!.style.getPropertyValue('--mdk-share-bar-color')).toBe('')
  })

  it('shows the share to the decimals asked for', () => {
    render(<ShareBar segments={slices} label="Shares" fractionDigits={0} />)

    expect(screen.getByRole('img', { name: /^Shares/ })).toHaveTextContent('60%')
  })
})

describe('ShareBar for a screen reader', () => {
  it('names each part and its share', () => {
    render(<ShareBar segments={slices} label="Shares" />)

    expect(
      screen.getByRole('img', { name: 'Shares: PM-01 60.00%, Not metered 40.00%' }),
    ).toBeInTheDocument()
  })

  it('is an empty track when no part has a share', () => {
    render(
      <ShareBar
        segments={[
          { id: 'pm-01', name: 'PM-01', sharePct: 0 },
          { id: 'pm-02', name: 'PM-02', sharePct: 0 },
        ]}
        label="Shares"
      />,
    )

    const bar = screen.getByRole('img', { name: 'Shares: no data' })
    expect(bar).toHaveClass('mdk-share-bar--empty')
    expect(bar.querySelectorAll('.mdk-share-bar__segment').length).toBe(0)
  })

  it('leaves out a part with no share', () => {
    render(
      <ShareBar
        segments={[...slices, { id: 'pm-09', name: 'PM-09', sharePct: 0 }]}
        label="Shares"
      />,
    )

    expect(screen.getByRole('img', { name: /^Shares/ }).textContent).not.toContain('PM-09')
  })
})

describe('ConsumptionBreakdown', () => {
  it('lists each source with its consumption and share to two decimals', () => {
    render(<ConsumptionBreakdown slices={slices} rows={rows} />)

    const row = screen.getByText('PM-01 · Container 1').closest('tr')!
    expect(within(row).getByText('600.00')).toBeInTheDocument()
    expect(within(row).getByText('60.00%')).toBeInTheDocument()
    expect(screen.getByText('Consumption (kW)')).toBeInTheDocument()
    expect(screen.getByText('% of total')).toBeInTheDocument()
  })

  it('keeps the rows in the order given', () => {
    const { container } = render(<ConsumptionBreakdown slices={slices} rows={rows} />)

    const sources = Array.from(
      container.querySelectorAll('tbody tr td:first-child'),
      (cell) => cell.textContent,
    )
    expect(sources).toEqual(['Site meter (total)', 'PM-01 · Container 1', 'Not metered'])
  })

  it('shows a dash where a row has no reading', () => {
    render(
      <ConsumptionBreakdown
        slices={slices}
        rows={[{ id: 'total', source: 'Site meter (total)', isTotal: true }]}
      />,
    )

    const row = screen.getByText('Site meter (total)').closest('tr')!
    expect(within(row).getAllByText('-').length).toBe(2)
  })

  it('marks the total row and colours a row swatch', () => {
    const { container } = render(<ConsumptionBreakdown slices={slices} rows={rows} />)

    expect(screen.getByText('Site meter (total)')).toHaveClass(
      'mdk-consumption-breakdown__source--total',
    )
    const swatches = container.querySelectorAll<HTMLElement>('.mdk-consumption-breakdown__swatch')
    expect(swatches[1]!.style.getPropertyValue('--mdk-consumption-breakdown-color')).toBe('#f7931a')
    expect(swatches[0]!.style.getPropertyValue('--mdk-consumption-breakdown-color')).toBe('')
  })

  it('draws the bar from the slices', () => {
    render(<ConsumptionBreakdown slices={slices} rows={rows} />)

    expect(
      screen
        .getByRole('img', { name: /^Share of consumption per source/ })
        .querySelectorAll('.mdk-share-bar__segment').length,
    ).toBe(2)
  })
})
