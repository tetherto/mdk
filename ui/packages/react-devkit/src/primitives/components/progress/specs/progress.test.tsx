import { render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Progress } from '../index'

const fill = () => document.querySelector<HTMLElement>('.mdk-progress__indicator')

describe('Progress', () => {
  it('fills the track to value / max', () => {
    render(<Progress value={60} aria-label="Update" />)

    const bar = screen.getByRole('progressbar', { name: 'Update' })
    expect(bar).toHaveClass('mdk-progress')
    expect(bar).toHaveAttribute('aria-valuenow', '60')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
    expect(fill()?.style.transform).toBe('translateX(-40%)')
  })

  it('reads value against its own max', () => {
    render(<Progress value={10} max={40} />)

    expect(fill()?.style.transform).toBe('translateX(-75%)')
  })

  it('keeps the fill inside the track', () => {
    const { rerender } = render(<Progress value={150} />)
    expect(fill()?.style.transform).toBe('translateX(-0%)')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')

    rerender(<Progress value={-5} />)
    expect(fill()?.style.transform).toBe('translateX(-100%)')
  })

  it('is indeterminate without a value, the stylesheet moving the fill', () => {
    render(<Progress />)

    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAttribute('data-state', 'indeterminate')
    expect(bar).not.toHaveAttribute('aria-valuenow')
    expect(fill()).not.toHaveAttribute('style')
  })

  it('is indeterminate, as Radix reports it, for a value or max it cannot draw', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rerender } = render(<Progress value={0 / 0} />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('data-state', 'indeterminate')
    expect(fill()).not.toHaveAttribute('style')

    rerender(<Progress value={3} max={0} />)
    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAttribute('data-state', 'indeterminate')
    expect(bar).not.toHaveAttribute('aria-valuenow')
    expect(fill()).not.toHaveAttribute('style')
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('takes a thin size, a class, and forwards its ref', () => {
    const ref = createRef<HTMLDivElement>()
    render(<Progress ref={ref} value={5} size="thin" className="extra" />)

    expect(ref.current).toBe(screen.getByRole('progressbar'))
    expect(ref.current).toHaveClass('mdk-progress--thin', 'extra')
  })

  it('still offers the unstyled Radix parts', () => {
    render(
      <Progress.Root value={20} aria-label="Custom">
        <Progress.Indicator data-testid="custom-fill" />
      </Progress.Root>,
    )

    expect(screen.getByRole('progressbar', { name: 'Custom' })).not.toHaveClass('mdk-progress')
    expect(screen.getByTestId('custom-fill')).toBeInTheDocument()
  })
})
