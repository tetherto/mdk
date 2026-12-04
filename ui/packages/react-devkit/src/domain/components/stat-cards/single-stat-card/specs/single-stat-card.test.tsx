import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SingleStatCard } from '../single-stat-card'

vi.mock('@primitives', async () => ({
  cn: vi.fn((...args) => args.filter(Boolean).join(' ')),
  formatValueUnit: vi.fn((value, unit) => `${value}${unit}`),
  hasContent: (await import('../../../../../primitives/utils/has-content')).hasContent,
}))

describe('SingleStatCard', () => {
  it('renders name and value', () => {
    render(<SingleStatCard name="Temperature" value={42} />)

    expect(screen.getByText('Temperature')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
  })

  it('renders with unit formatting', () => {
    render(<SingleStatCard name="Temp" value={42} unit="°C" />)

    expect(screen.getByText('42°C')).toBeInTheDocument()
  })

  it('renders subtitle', () => {
    render(<SingleStatCard name="Temp" subtitle="Inlet" value={42} unit="°C" />)

    expect(screen.getByText('Inlet')).toBeInTheDocument()
  })

  it('applies primary variant class', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} variant="primary" />)

    expect(container.querySelector('.mdk-single-stat-card--primary')).toBeInTheDocument()
  })

  it('applies secondary variant class', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} variant="secondary" />)

    expect(container.querySelector('.mdk-single-stat-card--secondary')).toBeInTheDocument()
  })

  it('lays out the flat variant like primary, without the text wrapper', () => {
    const { container } = render(
      <SingleStatCard name="Hash cost" caption="per PH/s/day" value={16.39} variant="flat" />,
    )

    const card = container.querySelector('.mdk-single-stat-card--flat')
    expect(card).toBeInTheDocument()
    expect(card?.querySelector('.mdk-single-stat-card__text')).toBeNull()
    expect(card?.querySelector('.mdk-single-stat-card__caption')).toHaveTextContent('per PH/s/day')
  })

  it('applies tertiary variant class', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} variant="tertiary" />)

    expect(container.querySelector('.mdk-single-stat-card--tertiary')).toBeInTheDocument()
  })

  it('applies row class', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} row />)

    expect(container.querySelector('.mdk-single-stat-card--row')).toBeInTheDocument()
  })

  it('applies flash class', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} flash />)

    expect(container.querySelector('.mdk-single-stat-card--flash')).toBeInTheDocument()
  })

  it('applies superflash class', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} superflash />)

    expect(container.querySelector('.mdk-single-stat-card--superflash')).toBeInTheDocument()
  })

  it('applies long value class for long values', () => {
    const { container } = render(<SingleStatCard name="Test" value="1234567" />)

    expect(container.querySelector('.mdk-single-stat-card--long-value')).toBeInTheDocument()
  })

  it('does not apply long value class for short values', () => {
    const { container } = render(<SingleStatCard name="Test" value="123" />)

    expect(container.querySelector('.mdk-single-stat-card--long-value')).not.toBeInTheDocument()
  })

  it('sets custom color as CSS variable', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} color="red" />)

    const card = container.querySelector('.mdk-single-stat-card')
    expect(card).toHaveStyle({ '--stat-color': 'red' })
  })

  it('leaves the color variable unset without a color, so the variant colour applies', () => {
    const { container } = render(<SingleStatCard name="Test" value={123} variant="secondary" />)

    const card = container.querySelector('.mdk-single-stat-card') as HTMLElement
    expect(card.style.getPropertyValue('--stat-color')).toBe('')
  })

  it('handles string values', () => {
    render(<SingleStatCard name="Status" value="Active" />)

    expect(screen.getByText('Active')).toBeInTheDocument()
  })

  it('handles numeric values', () => {
    render(<SingleStatCard name="Count" value={999} />)

    expect(screen.getByText('999')).toBeInTheDocument()
  })

  it('handles zero value', () => {
    render(<SingleStatCard name="Errors" value={0} />)

    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('handles undefined value', () => {
    render(<SingleStatCard name="Test" value={undefined} />)

    expect(screen.getByText('Test')).toBeInTheDocument()
  })

  describe('compact variant', () => {
    it('renders name and value as direct children, with no text wrapper', () => {
      const { container } = render(
        <SingleStatCard name="Uptime" value="99.8 %" variant="compact" />,
      )
      const card = container.firstElementChild as HTMLElement

      expect(card).toHaveClass('mdk-single-stat-card--compact')
      expect(container.querySelector('.mdk-single-stat-card__text')).not.toBeInTheDocument()
      expect(card.children[0]).toHaveTextContent('Uptime')
      expect(card.children[1]).toHaveTextContent('99.8 %')
    })
  })

  it('appends className to the root element', () => {
    const { container } = render(<SingleStatCard name="Hashrate" value={1} className="extra" />)

    expect(container.firstElementChild).toHaveClass('mdk-single-stat-card', 'extra')
  })

  it('renders a caption beside the name, a tag after the value and a detail line', () => {
    render(
      <SingleStatCard
        name="Hash cost"
        caption="per PH/s/day"
        value="16.39"
        tag="estimated"
        detail="From 12 payouts"
      />,
    )
    expect(screen.getByText('per PH/s/day')).toHaveClass('mdk-single-stat-card__caption')
    expect(screen.getByText('estimated')).toHaveClass('mdk-single-stat-card__tag')
    expect(screen.getByText('From 12 payouts')).toHaveClass('mdk-single-stat-card__detail')
  })

  it('treats a null or empty caption, tag or detail as not given', () => {
    const { container } = render(
      <SingleStatCard name="Hashrate" value="95" caption="" tag={null} detail={null} />,
    )
    expect(container.querySelector('.mdk-single-stat-card__tag')).toBeNull()
    expect(container.querySelector('.mdk-single-stat-card__detail')).toBeNull()
    expect(container.querySelector('.mdk-single-stat-card__caption')).toBeNull()
  })

  it('adds no caption, tag or detail markup unless given', () => {
    const { container } = render(<SingleStatCard name="Hashrate" value="95" />)
    expect(container.querySelector('.mdk-single-stat-card__value-row')).toBeNull()
    expect(container.querySelector('.mdk-single-stat-card__detail')).toBeNull()
    expect(container.querySelector('.mdk-single-stat-card__caption')).toBeNull()
  })
})
