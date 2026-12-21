import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useLayoutEffect, type ReactNode } from 'react'

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Sidebar } from '../../sidebar'
import { AppHeader } from '../app-header'
import {
  getMenuState,
  resetPhoneMenu,
  SHELL_PHONE_MEDIA_QUERY,
  usePhoneMenu,
  usePhoneViewport,
} from '../use-phone-menu'

const originalMatchMedia = window.matchMedia

/** A window whose width can change: `setPhone` fires the media query's change event. */
const mockViewport = (phone: boolean) => {
  let matches = phone
  const listeners = new Set<() => void>()
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return query === SHELL_PHONE_MEDIA_QUERY && matches
    },
    media: query,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  })) as unknown as typeof window.matchMedia
  return {
    setPhone: (next: boolean) => {
      matches = next
      act(() => listeners.forEach((fn) => fn()))
    },
  }
}

afterEach(() => {
  // The menu is shared by the whole page: close it for the next test.
  resetPhoneMenu()
  window.matchMedia = originalMatchMedia
})

describe('SHELL_PHONE_MEDIA_QUERY', () => {
  it('matches the SCSS phone breakpoint, so JS and CSS switch layout together', () => {
    const mixins = readFileSync(
      resolve(process.cwd(), 'src/primitives/styles/_mixins.scss'),
      'utf8',
    )
    const breakpoint = /\$shell-phone-breakpoint:\s*([^;]+);/.exec(mixins)?.[1]
    expect(SHELL_PHONE_MEDIA_QUERY).toBe(`(max-width: ${breakpoint})`)
  })
})

describe('usePhoneViewport', () => {
  it('follows the phone media query as the window changes', () => {
    const viewport = mockViewport(false)
    const { result } = renderHook(() => usePhoneViewport())
    expect(result.current).toBe(false)

    viewport.setPhone(true)
    expect(result.current).toBe(true)
  })

  it('is false where media queries cannot be read', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia
    const { result } = renderHook(() => usePhoneViewport())
    expect(result.current).toBe(false)
  })
})

describe('usePhoneMenu', () => {
  it('opens, closes and toggles on a phone', () => {
    mockViewport(true)
    const { result } = renderHook(() => usePhoneMenu())
    expect(result.current).toMatchObject({ isPhone: true, open: false })

    act(() => result.current.onToggle())
    expect(result.current.open).toBe(true)

    act(() => result.current.close())
    expect(result.current.open).toBe(false)
  })

  it('is never open outside the phone layout', () => {
    mockViewport(false)
    const { result } = renderHook(() => usePhoneMenu())
    act(() => result.current.onToggle())
    expect(result.current).toMatchObject({ isPhone: false, open: false })
  })

  it('closes when the window leaves the phone layout, and stays closed on the way back', () => {
    const viewport = mockViewport(true)
    const { result } = renderHook(() => usePhoneMenu())
    act(() => result.current.onToggle())
    expect(result.current.open).toBe(true)

    viewport.setPhone(false)
    viewport.setPhone(true)
    expect(result.current.open).toBe(false)
  })
})

describe('AppHeader menu', () => {
  it('renders no menu button without `menu`', () => {
    render(<AppHeader />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders an "Open menu" button while closed, and calls onToggle', () => {
    const onToggle = vi.fn()
    render(<AppHeader menu={{ open: false, onToggle }} />)

    const button = screen.getByRole('button', { name: 'Open menu' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveClass('mdk-app-header__menu')

    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('renders a "Close menu" button while open', () => {
    render(<AppHeader menu={{ open: true, onToggle: vi.fn() }} />)
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })
})

describe('AppHeader and Sidebar together', () => {
  const items = [
    { id: '/miners', label: 'Miners' },
    { id: '/pools', label: 'Pools' },
  ]

  it('on a phone, the header opens the sidebar as a menu, and a pick closes it', () => {
    mockViewport(true)
    const onItemClick = vi.fn()
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} onItemClick={onItemClick} />
      </>,
    )
    const sidebar = container.querySelector('.mdk-sidebar')
    expect(sidebar).toHaveClass('mdk-sidebar--overlay', 'mdk-sidebar--hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(sidebar).toHaveClass('mdk-sidebar--overlay-visible')
    expect(screen.getByRole('button', { name: 'Close menu' })).toBeInTheDocument()

    fireEvent.click(screen.getByText('Pools'))
    expect(onItemClick).toHaveBeenCalledWith(expect.objectContaining({ id: '/pools' }))
    expect(sidebar).toHaveClass('mdk-sidebar--hidden')
  })

  it('on a wide screen, shows no menu button and keeps the sidebar in the page', () => {
    mockViewport(false)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} />
      </>,
    )
    expect(screen.queryByRole('button', { name: 'Open menu' })).not.toBeInTheDocument()
    expect(container.querySelector('.mdk-sidebar')).not.toHaveClass('mdk-sidebar--overlay')
  })

  it('keeps a sidebar with no AppHeader to open it in the page, even on a phone', () => {
    mockViewport(true)
    const { container } = render(<Sidebar items={items} />)
    expect(container.querySelector('.mdk-sidebar')).not.toHaveClass('mdk-sidebar--overlay')
  })

  it('shows no menu button on a header with no sidebar to open', () => {
    mockViewport(true)
    render(<AppHeader />)
    expect(screen.queryByRole('button', { name: 'Open menu' })).not.toBeInTheDocument()
  })

  it('keeps a paired sidebar given `visible={false}` hidden when the menu opens', () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} visible={false} />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(container.querySelector('.mdk-sidebar')).toHaveClass('mdk-sidebar--hidden')
  })

  it('keeps a closed menu out of the Tab order', () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} />
      </>,
    )
    const sidebar = container.querySelector('.mdk-sidebar')
    expect(sidebar).toHaveAttribute('inert')

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(sidebar).not.toHaveAttribute('inert')
  })

  it('gives the full-width menu look only to an overlay with an AppHeader to open it', () => {
    mockViewport(true)
    const { container, rerender } = render(<Sidebar items={items} overlay visible />)
    expect(container.querySelector('.mdk-sidebar')).not.toHaveClass('mdk-sidebar--phone-menu')
    expect(container.querySelector('.mdk-sidebar__backdrop')).not.toHaveClass(
      'mdk-sidebar__backdrop--phone-menu',
    )

    // A header showing no menu button (the app opens the sidebar itself).
    rerender(
      <>
        <AppHeader />
        <Sidebar items={items} overlay visible />
      </>,
    )
    expect(container.querySelector('.mdk-sidebar')).not.toHaveClass('mdk-sidebar--phone-menu')

    rerender(
      <>
        <AppHeader menu={{ open: true, onToggle: () => {} }} />
        <Sidebar items={items} overlay visible />
      </>,
    )
    expect(container.querySelector('.mdk-sidebar')).toHaveClass('mdk-sidebar--phone-menu')
  })

  it('closes the menu when the header and sidebar go, so it does not come back open', () => {
    mockViewport(true)
    const page = (
      <>
        <AppHeader />
        <Sidebar items={items} />
      </>
    )
    const first = render(page)
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    first.unmount()

    const { container } = render(page)
    expect(container.querySelector('.mdk-sidebar')).toHaveClass('mdk-sidebar--hidden')
    expect(screen.getByRole('button', { name: 'Open menu' })).toBeInTheDocument()
  })

  it('moves focus into the menu as it opens, and back to the button as it closes', () => {
    mockViewport(true)
    render(
      <>
        <AppHeader />
        <Sidebar items={items} />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(document.activeElement).toHaveTextContent('Miners')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open menu' }))
  })

  it('pairs before the first paint, so a phone never shows the rail for a frame', () => {
    mockViewport(true)
    // A parent's layout effect runs after its children's and before the
    // browser paints: the header and sidebar must already be counted by then.
    let countedBeforePaint: { headers: number; sidebars: number } | undefined
    const BeforePaint = ({ children }: { children: ReactNode }) => {
      useLayoutEffect(() => {
        const { headers, sidebars } = getMenuState()
        countedBeforePaint = { headers, sidebars }
      }, [])
      return children
    }
    render(
      <BeforePaint>
        <AppHeader />
        <Sidebar items={items} />
      </BeforePaint>,
    )
    expect(countedBeforePaint).toEqual({ headers: 1, sidebars: 1 })
  })

  it('points the menu button at the menu it opens (`aria-controls`)', () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} />
      </>,
    )
    const id = container.querySelector('.mdk-sidebar')?.id
    expect(id).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-controls', id)
  })

  it("takes the header's second row, which the open menu covers, out of the Tab order", () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader>
          <button type="button">Stats</button>
        </AppHeader>
        <Sidebar items={items} />
      </>,
    )
    const main = container.querySelector('.mdk-app-header__main')
    expect(main).not.toHaveAttribute('inert')

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(main).toHaveAttribute('inert')
  })

  it('keeps Tab in the header and the open menu, but leaves other focus alone', async () => {
    mockViewport(true)
    render(
      <>
        <AppHeader />
        <Sidebar items={items} />
        <button type="button">Behind the menu</button>
        <button type="button">In a dialog</button>
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const behind = screen.getByRole('button', { name: 'Behind the menu' })
    const dialog = screen.getByRole('button', { name: 'In a dialog' })

    // Tab past the last item comes back to the header's button.
    act(() => screen.getByText('Pools').closest<HTMLElement>('.mdk-sidebar__item')?.focus())
    fireEvent.keyDown(document, { key: 'Tab' })
    act(() => behind.focus())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close menu' }))

    // Shift+Tab back past the header goes to the last item.
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    act(() => behind.focus())
    expect(document.activeElement).toHaveTextContent('Pools')

    // Tab inside something opened over the menu, such as a dialog, is its own.
    // (A dialog opens on a later tick than the Tab above.)
    await act(() => new Promise((done) => setTimeout(done)))
    act(() => dialog.focus())
    fireEvent.keyDown(document, { key: 'Tab' })
    act(() => behind.focus())
    expect(document.activeElement).toBe(behind)
  })

  it('closes the menu on Escape and on a tap outside it', () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} />
      </>,
    )
    const sidebar = container.querySelector('.mdk-sidebar')

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(sidebar).toHaveClass('mdk-sidebar--hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.click(container.querySelector('.mdk-sidebar__backdrop') as Element)
    expect(sidebar).toHaveClass('mdk-sidebar--hidden')
  })

  it('leaves the menu open when Escape closes a dialog opened over it', () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} />
        <div role="dialog">
          <button type="button">Dialog button</button>
        </div>
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    act(() => screen.getByRole('button', { name: 'Dialog button' }).focus())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(container.querySelector('.mdk-sidebar')).toHaveClass('mdk-sidebar--overlay-visible')
  })

  it('leaves a sidebar given `overlay` to the app', () => {
    mockViewport(true)
    const { container } = render(
      <>
        <AppHeader />
        <Sidebar items={items} overlay={false} />
      </>,
    )
    expect(container.querySelector('.mdk-sidebar')).not.toHaveClass('mdk-sidebar--overlay')
    expect(screen.queryByRole('button', { name: 'Open menu' })).not.toBeInTheDocument()
  })
})
