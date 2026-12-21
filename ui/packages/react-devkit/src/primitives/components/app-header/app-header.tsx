import { useEffect, useRef, type JSX, type ReactNode } from 'react'
import { cn } from '../../utils'
import { usePhoneMenu, usePhoneMenuParts, useRegisterPhoneMenuPart } from './use-phone-menu'
import { useScrollbarWhileScrolling } from './use-scrollbar-while-scrolling'
import { useShellResizeGuard } from './use-shell-resize-guard'
import './app-header.scss'

export type AppHeaderProps = {
  /** Left-most slot — typically the app's brand lockup / logo. */
  logo?: ReactNode
  /** Left-edge content — e.g. a sidebar collapse toggle or brand wordmark. */
  start?: ReactNode
  /** Middle slot — e.g. the dashboard stats strip or page title. */
  children?: ReactNode
  /** Right-edge action cluster — e.g. alarms bell, profile menu, or sign-out. */
  actions?: ReactNode
  /** Optional class hook for the outer `<header>` element. */
  className?: string
  /**
   * Render the header sticky to the top of its scroll container
   * @default true
   */
  sticky?: boolean
  /**
   * The phone menu's button. On phones and tablets (1024px wide or less) the
   * header leads with a menu button that shows a cross while the menu is open;
   * wider, it shows nothing. Left out, the header shows the button by itself
   * whenever a `Sidebar` is on the page, and the sidebar is the menu it opens;
   * pass `usePhoneMenu()`, or your own state, to drive it yourself.
   */
  menu?: AppHeaderMenu
}

/** The phone menu's state, as `AppHeader`'s menu button needs it. */
export type AppHeaderMenu = {
  /** The menu is open: the button shows a cross. */
  open: boolean
  /** Called when the button is pressed. */
  onToggle: () => void
}

/* The menu icons: three lines to open, a cross to close, both in the
 * same 1.25px stroke so the swap doesn't jump. */
const BurgerGlyph = (): JSX.Element => (
  <svg width="18" height="20" viewBox="0 0 18 20" fill="none" aria-hidden="true">
    <path
      d="M1.25 3.75H16.25M1.25 10H16.25M1.25 16.25H16.25"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
    />
  </svg>
)

const CloseGlyph = (): JSX.Element => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path
      d="M2.5 2.5L18.5 18.5M2.5 18.5L18.5 2.5"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/**
 * Generic top-bar shell with three slots: `start`, `children` (middle), and
 * `actions` (end), and on phones a menu button for the sidebar (`menu`). Renders a sticky dark surface; consumers compose any
 * content into the slots. The sidebar collapse toggle, brand logo, stats
 * strip, and action buttons are all caller-provided — this component owns
 * no domain.
 *
 * @category navigation
 * @domain generic
 * @tier agent-ready
 *
 * @example
 * ```tsx
 * <AppHeader
 *   start={<button onClick={toggleSidebar}>≡</button>}
 *   actions={<><AlarmsBellButton /> <ProfileMenu /></>}
 * >
 *   <HeaderStatsBar>…</HeaderStatsBar>
 * </AppHeader>
 * ```
 */
export const AppHeader = ({
  logo,
  start,
  children,
  actions,
  className,
  sticky = true,
  menu: menuProp,
}: AppHeaderProps): JSX.Element => {
  const sharedMenu = usePhoneMenu()
  const { sidebars, menuId } = usePhoneMenuParts()
  useRegisterPhoneMenuPart('headers', true)
  useShellResizeGuard()
  useScrollbarWhileScrolling()
  const menu = menuProp ?? (sharedMenu.isPhone && sidebars > 0 ? sharedMenu : undefined)
  // Tells the sidebar a header opens it, so it takes the menu's look and focus.
  useRegisterPhoneMenuPart('buttons', menu !== undefined)

  // When the menu closes with focus inside it (a pick, Escape, a tap outside),
  // focus comes back to the button that opened it rather than being lost.
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const menuOpen = menu?.open === true
  const wasMenuOpen = useRef(menuOpen)
  useEffect(() => {
    const closed = wasMenuOpen.current && !menuOpen
    wasMenuOpen.current = menuOpen
    if (!closed) return
    const focused = document.activeElement
    if (!focused || focused === document.body || focused.closest('.mdk-sidebar')) {
      menuButtonRef.current?.focus({ preventScroll: true })
    }
  }, [menuOpen])

  return (
    <header
      className={cn(
        'mdk-app-header',
        sticky && 'mdk-app-header--sticky',
        logo ? 'mdk-app-header--with-logo' : null,
        className,
      )}
    >
      {menu ? (
        <button
          ref={menuButtonRef}
          type="button"
          className="mdk-app-header__menu"
          aria-label={menu.open ? 'Close menu' : 'Open menu'}
          aria-expanded={menu.open}
          aria-controls={menuId}
          onClick={menu.onToggle}
        >
          {menu.open ? <CloseGlyph /> : <BurgerGlyph />}
        </button>
      ) : null}
      {logo ? <div className="mdk-app-header__logo">{logo}</div> : null}
      {start ? <div className="mdk-app-header__start">{start}</div> : null}
      {/* On phones this slot is a second row, which the open menu covers. */}
      <div className="mdk-app-header__main" inert={menuOpen || undefined}>
        {children}
      </div>
      {actions ? <div className="mdk-app-header__actions">{actions}</div> : null}
    </header>
  )
}

AppHeader.displayName = 'AppHeader'
