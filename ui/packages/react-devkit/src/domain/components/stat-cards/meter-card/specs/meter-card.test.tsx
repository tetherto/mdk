import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { MeterCard } from '../meter-card'

const headline = { label: 'Efficiency', value: '21.44', unit: 'W/TH/s' }

describe('MeterCard', () => {
  it('shows the name, the caption and the headline figure with its unit', () => {
    render(<MeterCard name="PM-01" caption="Container 1" headline={headline} />)

    expect(screen.getByText('PM-01')).toBeInTheDocument()
    expect(screen.getByText('Container 1')).toBeInTheDocument()
    expect(screen.getByText('Efficiency')).toBeInTheDocument()
    expect(screen.getByText('21.44')).toBeInTheDocument()
    expect(screen.getByText('W/TH/s')).toBeInTheDocument()
  })

  it('lists each metric as a label and its value', () => {
    render(
      <MeterCard
        name="PM-01"
        headline={headline}
        metrics={[
          { label: 'Power', value: '812 kW' },
          { label: 'Miners', value: '240' },
        ]}
      />,
    )

    expect(screen.getByText('Power').nextElementSibling).toHaveTextContent('812 kW')
    expect(screen.getByText('Miners').nextElementSibling).toHaveTextContent('240')
  })

  it('leaves out the caption and the metrics when there are none', () => {
    const { container } = render(<MeterCard name="PM-01" headline={headline} />)

    expect(container.querySelector('.mdk-meter-card__caption')).toBeNull()
    expect(container.querySelector('.mdk-meter-card__metrics')).toBeNull()
  })

  it('passes the colour to the swatch as a custom property', () => {
    const { container } = render(<MeterCard name="PM-01" headline={headline} color="#3afff2" />)

    expect(
      (container.firstElementChild as HTMLElement).style.getPropertyValue('--mdk-meter-card-color'),
    ).toBe('#3afff2')
  })

  it('sets no colour of its own by default, and takes a className', () => {
    const { container } = render(<MeterCard name="PM-01" headline={headline} className="mine" />)
    const root = container.firstElementChild as HTMLElement

    expect(root.style.getPropertyValue('--mdk-meter-card-color')).toBe('')
    expect(root).toHaveClass('mdk-meter-card', 'mine')
  })
})
