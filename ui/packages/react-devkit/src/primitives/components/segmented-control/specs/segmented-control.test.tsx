import { fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import { BitcoinUnitToggle, SegmentedControl } from '../index'

describe('SegmentedControl', () => {
  it('marks the selected option and reports the picked one', () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        options={[
          { value: 'site', label: 'Site' },
          { value: 'unit', label: 'Per unit' },
        ]}
        value="site"
        onChange={onChange}
      />,
    )

    expect(screen.getByRole('button', { name: 'Site' })).toHaveClass(
      'mdk_currency_toggler__button--active',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Per unit' }))
    expect(onChange).toHaveBeenCalledWith('unit')
  })

  it('takes plain values as options, each its own label', () => {
    render(<SegmentedControl options={['USD', 'BTC']} value="USD" onChange={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'BTC' })).toHaveTextContent('BTC')
  })

  it("types onChange as the options' union", () => {
    const onChange = (v: 'a' | 'b') => v
    render(<SegmentedControl options={['a', 'b'] as const} value="a" onChange={onChange} />)
    expectTypeOf(onChange).parameter(0).toEqualTypeOf<'a' | 'b'>()
  })

  it('does not report a disabled option', () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        options={['a', { value: 'b', disabled: true }]}
        value="a"
        onChange={onChange}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'b' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('names its buttons with itemAriaLabel, and forwards its ref and class', () => {
    const ref = createRef<HTMLDivElement>()
    render(
      <SegmentedControl
        ref={ref}
        className="extra"
        options={[{ value: 'site', label: 'Site' }]}
        value="site"
        onChange={vi.fn()}
        itemAriaLabel={(label) => `Show ${label}`}
        fullWidth
      />,
    )

    expect(screen.getByRole('button', { name: 'Show Site' })).toBeInTheDocument()
    expect(ref.current).toHaveClass(
      'mdk-segmented-control',
      'extra',
      'mdk_currency_toggler--full-width',
      'mdk_currency_toggler--wrap',
    )
  })

  it('keeps one fixed-height line with wrap={false}', () => {
    const ref = createRef<HTMLDivElement>()
    render(
      <SegmentedControl ref={ref} options={['a', 'b']} value="a" onChange={vi.fn()} wrap={false} />,
    )

    expect(ref.current).not.toHaveClass('mdk_currency_toggler--wrap')
  })
})

describe('BitcoinUnitToggle', () => {
  it('offers BTC and Sats and reports the unit', () => {
    const onChange = vi.fn()
    render(<BitcoinUnitToggle value="BTC" onChange={onChange} />)

    expect(screen.getByRole('button', { name: 'BTC' })).toHaveClass(
      'mdk_currency_toggler__button--active',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Sats' }))
    expect(onChange).toHaveBeenCalledWith('sats')
  })

  it('names the toggle in a ControlGroup when it has a label', () => {
    render(<BitcoinUnitToggle label="Bitcoin Unit" value="BTC" onChange={vi.fn()} />)

    expect(screen.getByRole('group', { name: 'Bitcoin Unit' })).toContainElement(
      screen.getByRole('button', { name: 'BTC' }),
    )
  })
})
