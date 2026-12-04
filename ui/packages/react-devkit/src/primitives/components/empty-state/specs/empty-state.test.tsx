import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EmptyState } from '../index'

describe('EmptyState', () => {
  it('renders the description in a block layout by default', () => {
    const { container } = render(<EmptyState description="No miners found" />)

    expect(screen.getByText('No miners found')).toBeInTheDocument()
    expect(container.firstChild).toHaveClass('mdk-empty-state', 'mdk-empty-state--md')
    expect(container.firstChild).not.toHaveClass('mdk-empty-state--inline')
    expect(container.querySelector('.mdk-empty-state__action')).toBeNull()
  })

  it.each([false, '', null])('leaves out an action of %j, as a conditional one gives', (action) => {
    const { container } = render(<EmptyState description="No pool wired" action={action} />)

    expect(container.querySelector('.mdk-empty-state__action')).toBeNull()
  })

  it('shows an action under the description', () => {
    const { container } = render(
      <EmptyState description="No pool wired" action={<a href="#pool">Wire your pool</a>} />,
    )

    const action = container.querySelector('.mdk-empty-state__action')
    expect(action).toContainElement(screen.getByRole('link', { name: 'Wire your pool' }))
    expect(action?.previousElementSibling).toHaveClass('mdk-empty-state__description')
  })

  it('draws a small built-in icon in the inline layout', () => {
    const { container } = render(
      <EmptyState description="No pool wired" image="simple" layout="inline" size="lg" />,
    )

    expect(container.firstChild).toHaveClass('mdk-empty-state--inline')
    const icon = container.querySelector('.mdk-empty-state__image svg')
    expect(icon).toHaveAttribute('width', '14')
    expect(icon).toHaveAttribute('height', '14')
  })

  it('keeps a custom image as given', () => {
    render(<EmptyState description="Nothing" image={<span data-testid="custom" />} />)

    expect(screen.getByTestId('custom')).toBeInTheDocument()
  })
})
