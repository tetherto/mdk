import { fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Button } from '../index'

describe('Button', () => {
  it('renders children', () => {
    render(<Button>Click me</Button>)
    expect(screen.getByText('Click me')).toBeInTheDocument()
  })

  it('applies variant classes', () => {
    const { container, rerender } = render(<Button variant="primary">Primary</Button>)
    expect(container.firstChild).toHaveClass('mdk-button--variant-primary')

    rerender(<Button variant="secondary">Secondary</Button>)
    expect(container.firstChild).toHaveClass('mdk-button--variant-secondary')

    rerender(<Button variant="danger">Danger</Button>)
    expect(container.firstChild).toHaveClass('mdk-button--variant-danger')

    rerender(<Button variant="tertiary">Tertiary</Button>)
    expect(container.firstChild).toHaveClass('mdk-button--variant-tertiary')

    rerender(<Button variant="link">Link</Button>)
    expect(container.firstChild).toHaveClass('mdk-button--variant-link')
  })

  it('defaults to secondary variant', () => {
    const { container } = render(<Button>Default</Button>)
    expect(container.firstChild).toHaveClass('mdk-button--variant-secondary')
  })

  it('shows loading state', () => {
    const { container } = render(<Button loading>Loading</Button>)
    expect(container.querySelector('.mdk-button__loading')).toBeInTheDocument()
    expect(container.firstChild).toHaveClass('mdk-button--loading')
    expect(screen.getByRole('button')).toBeDisabled()
    expect(screen.getByRole('button')).toHaveAttribute('aria-busy')
  })

  it('disables when disabled prop is true', () => {
    render(<Button disabled>Disabled</Button>)
    expect(screen.getByRole('button')).toBeDisabled()
  })

  it('renders icon left or right', () => {
    const { container } = render(
      <Button icon={<span>icon</span>} iconPosition="left">
        Text
      </Button>,
    )
    expect(container.querySelector('.mdk-button__icon')).toBeInTheDocument()
    expect(container.querySelector('.mdk-button__content')?.firstElementChild).toHaveClass(
      'mdk-button__icon',
    )

    const { container: c2 } = render(
      <Button icon={<span>icon</span>} iconPosition="right">
        Text
      </Button>,
    )
    expect(c2.querySelector('.mdk-button__content')?.lastElementChild).toHaveClass(
      'mdk-button__icon',
    )
  })

  it('defaults to type="button"', () => {
    render(<Button>Click</Button>)
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button')
  })

  it('handles click', () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Click</Button>)
    screen.getByRole('button').click()
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('does not fire click when disabled', () => {
    const onClick = vi.fn()
    render(
      <Button disabled onClick={onClick}>
        Disabled
      </Button>,
    )
    screen.getByRole('button').click()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('merges className', () => {
    const { container } = render(<Button className="custom">Click</Button>)
    expect(container.firstChild).toHaveClass('mdk-button', 'custom')
  })

  it('forwards ref', () => {
    const ref = vi.fn()
    render(<Button ref={ref}>Click</Button>)
    expect(ref).toHaveBeenCalled()
  })

  it('passes through props', () => {
    render(
      <Button data-testid="btn" aria-label="Label">
        Click
      </Button>,
    )
    expect(screen.getByTestId('btn')).toHaveAttribute('aria-label', 'Label')
  })

  describe('asChild', () => {
    it('renders the child link with the button classes and content', () => {
      render(
        <Button asChild variant="primary" icon={<svg data-testid="icon" />}>
          <a href="/costs">Set Monthly Cost</a>
        </Button>,
      )
      const link = screen.getByRole('link', { name: 'Set Monthly Cost' })
      expect(link).toHaveAttribute('href', '/costs')
      expect(link).toHaveClass('mdk-button', 'mdk-button--variant-primary')
      expect(link.querySelector('.mdk-button__children')).toHaveTextContent('Set Monthly Cost')
      expect(screen.getByTestId('icon')).toBeInTheDocument()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    it('marks a disabled link aria-disabled and out of the tab order', () => {
      render(
        <Button asChild disabled>
          <a href="/costs">Costs</a>
        </Button>,
      )
      const link = screen.getByRole('link', { name: 'Costs' })
      expect(link).toHaveAttribute('aria-disabled', 'true')
      expect(link).toHaveAttribute('tabindex', '-1')
    })

    it('does not open a focused link once it is disabled or loading', () => {
      const onClick = vi.fn()
      const { rerender } = render(
        <Button asChild>
          <a href="/costs" onClick={onClick}>
            Costs
          </a>
        </Button>,
      )
      const link = screen.getByRole('link', { name: 'Costs' })
      link.focus()
      expect(fireEvent.click(link)).toBe(true)
      expect(onClick).toHaveBeenCalledTimes(1)

      for (const inactive of [{ disabled: true }, { loading: true }]) {
        rerender(
          <Button asChild {...inactive}>
            <a href="/costs" onClick={onClick}>
              Costs
            </a>
          </Button>,
        )
        expect(link).toHaveFocus()
        // Enter on a focused link fires a click: it is cancelled and never reaches the link's own handler.
        expect(fireEvent.click(link)).toBe(false)
      }
      expect(onClick).toHaveBeenCalledTimes(1)
    })

    it('types and forwards the ref and events as the link', () => {
      const ref = createRef<HTMLAnchorElement>()
      const hrefs: string[] = []
      render(
        <Button asChild ref={ref} onClick={(event) => hrefs.push(event.currentTarget.href)}>
          <a href="/costs">Costs</a>
        </Button>,
      )
      expect(ref.current).toBeInstanceOf(HTMLAnchorElement)
      // `currentTarget.href` only compiles because the handler is typed for an anchor.
      fireEvent.click(ref.current as HTMLAnchorElement)
      expect(hrefs).toEqual([expect.stringMatching(/\/costs$/)])

      const buttonRef = createRef<HTMLButtonElement>()
      // @ts-expect-error without asChild the ref is a <button>'s
      render(<Button ref={createRef<HTMLAnchorElement>()}>Save</Button>)
      render(<Button ref={buttonRef}>Save</Button>)
      expect(buttonRef.current).toBeInstanceOf(HTMLButtonElement)
    })
  })
})
