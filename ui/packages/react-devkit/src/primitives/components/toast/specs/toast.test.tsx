import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Toast, Toaster } from '../index'

const renderToast = (props: Parameters<typeof Toast>[0]) =>
  render(
    <Toaster>
      <Toast open {...props} />
    </Toaster>,
  )

describe('Toast', () => {
  it('marks the variant, so its icon takes the variant colour', () => {
    renderToast({ title: 'Costs saved', variant: 'success' })

    const toast = screen.getByText('Costs saved').closest('.mdk_toast')
    expect(toast).toHaveClass('mdk_toast--success')
  })

  it.each(['success', 'error', 'warning', 'info'] as const)(
    'draws an icon for %s, not an emoji',
    (variant) => {
      renderToast({ title: variant, variant })

      const icon = screen
        .getByText(variant)
        .closest('.mdk_toast')!
        .querySelector('.mdk_toast__variant')!
      expect(icon.querySelector('svg')).not.toBeNull()
      expect(icon.textContent).toBe('')
    },
  )

  it('has a close button named for a screen reader, drawn with CloseIcon', () => {
    renderToast({ title: 'Costs saved' })

    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveClass('mdk_toast__close')
    expect(close.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('shows the icon it is given in place of the variant icon', () => {
    renderToast({ title: 'Custom', icon: <span data-testid="own-icon" /> })

    expect(screen.getByTestId('own-icon')).toBeInTheDocument()
  })
})
