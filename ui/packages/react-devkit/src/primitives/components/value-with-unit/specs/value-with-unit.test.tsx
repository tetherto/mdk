import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ValueWithUnit } from '..'

describe('ValueWithUnit', () => {
  it('shows the value and its unit', () => {
    render(<ValueWithUnit value="21.44" unit="W/TH/s" />)

    expect(screen.getByText('21.44')).toHaveClass('mdk-value-with-unit__value')
    expect(screen.getByText('W/TH/s')).toHaveClass('mdk-value-with-unit__unit')
  })

  it('leaves the unit out when there is none', () => {
    const { container } = render(<ValueWithUnit value="12" />)

    expect(container.querySelector('.mdk-value-with-unit__unit')).toBeNull()
  })

  it('adds a custom className to the root', () => {
    const { container } = render(<ValueWithUnit value="12" unit="kW" className="mine" />)

    expect(container.firstElementChild).toHaveClass('mdk-value-with-unit', 'mine')
  })
})
