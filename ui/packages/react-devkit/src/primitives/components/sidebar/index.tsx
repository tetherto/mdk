import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from '@radix-ui/react-icons'
import { cn } from '../../utils'
import type { SidebarProps } from './types'
import { MenuItemInternal } from './menu-item'
import { useSidebarExpandedState } from './use-sidebar-state'
import {
  usePhoneMenu,
  usePhoneMenuParts,
  useRegisterPhoneMenuId,
  useRegisterPhoneMenuPart,
} from '../app-header/use-phone-menu'
import { useScrollbarWhileScrolling } from '../app-header/use-scrollbar-while-scrolling'
import { useShellResizeGuard } from '../app-header/use-shell-resize-guard'

export type {
  SidebarCallbacks,
  SidebarMenuItem,
  SidebarMenuItemBase,
  SidebarMenuItemOptions,
  SidebarOptions,
  SidebarProps,
} from './types'

export { sidebarActiveId } from './active-id'

export {
  clearSidebarState,
  useSidebarExpandedState,
  useSidebarSectionState,
} from './use-sidebar-state'

/**
 * Application sidebar with collapsible state, persistent expansion (via
 * `localStorage`), optional overlay mode, and item-click + active-item
 * highlighting. On phones and tablets (1024px wide or less), with an
 * `AppHeader` on the page, it becomes the menu the header's button opens,
 * unless `overlay` is given.
 *
 * @category navigation
 * @domain generic
 * @tier agent-ready
 *
 * @example
 * ```tsx
 * <Sidebar
 *   items={navItems}
 *   activeId={currentRoute}
 *   onItemClick={({ id }) => router.push(id)}
 * />
 * ```
 */
const Sidebar = ({
  items,
  onClose: onCloseProp,
  expanded,
  activeId,
  className,
  onItemClick: onItemClickProp,
  visible: visibleProp = true,
  overlay: overlayProp,
  onExpandedChange,
  defaultExpanded = false,
  header,
}: SidebarProps): React.ReactNode => {
  const [overlayId, setOverlayId] = useState<string | null>(null)

  // Left to itself (no `overlay`), the sidebar is the page's phone menu: on
  // phones and tablets, with an AppHeader on the page to open it, it is the
  // menu the header's button opens, and a pick from it closes it.
  const phoneMenu = usePhoneMenu()
  const { headers, buttons } = usePhoneMenuParts()
  const shared = overlayProp === undefined
  useRegisterPhoneMenuPart('sidebars', shared)
  useShellResizeGuard()
  useScrollbarWhileScrolling()
  const sharedOverlay = shared && phoneMenu.isPhone && headers > 0
  const overlay = shared ? sharedOverlay : overlayProp
  const visible = sharedOverlay ? visibleProp && phoneMenu.open : visibleProp
  // With an AppHeader's menu button on the page to open it, a phone overlay is
  // that header's full-width menu; otherwise (on its own, or opened by the
  // app's own button) it stays a drawer with its own close arrow.
  const phoneMenuLook = overlay && phoneMenu.isPhone && buttons > 0
  const closeMenu = phoneMenu.close

  const onClose = useCallback((): void => {
    if (sharedOverlay) closeMenu()
    onCloseProp?.()
  }, [sharedOverlay, closeMenu, onCloseProp])

  const onItemClick = sharedOverlay
    ? (item: Parameters<NonNullable<typeof onItemClickProp>>[0]): void => {
        onItemClickProp?.(item)
        closeMenu()
      }
    : onItemClickProp

  const [persistedExpanded, setPersistedExpanded] = useSidebarExpandedState(defaultExpanded)
  const [internalExpanded, setInternalExpanded] = useState(persistedExpanded)

  const showBackdrop = overlay && visible

  // The header's button names the menu it opens (`aria-controls`).
  const menuNavId = useId()
  useRegisterPhoneMenuId(phoneMenuLook ? menuNavId : undefined)

  // As the header's menu opens, focus moves to its first item.
  const navRef = useRef<HTMLElement>(null)
  const menuShown = phoneMenuLook && visible
  const wasMenuShown = useRef(menuShown)
  useEffect(() => {
    if (menuShown && !wasMenuShown.current) {
      navRef.current
        ?.querySelector<HTMLElement>('.mdk-sidebar__item')
        ?.focus({ preventScroll: true })
    }
    wasMenuShown.current = menuShown
  }, [menuShown])

  // The open menu covers the page, so Tab stays in the header and the menu:
  // tabbing past the last item comes back to the header's menu button, and
  // back past the header to the last item. Only a Tab that leaves the header
  // or the menu is redirected, so a dropdown or dialog opened from the header
  // keeps its focus.
  useEffect(() => {
    if (!menuShown) return

    let tabbing: 'forward' | 'back' | null = null
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      tabbing = e.shiftKey ? 'back' : 'forward'
      setTimeout(() => {
        tabbing = null
      })
    }
    const handleFocusIn = (e: FocusEvent): void => {
      const nav = navRef.current
      const target = e.target as Node
      const from = e.relatedTarget as Node | null
      if (!tabbing || !nav || !from || nav.contains(target)) return
      const header = document.querySelector('.mdk-app-header')
      if (header?.contains(target)) return
      if (!nav.contains(from) && !header?.contains(from)) return
      const items = nav.querySelectorAll<HTMLElement>('.mdk-sidebar__item')
      const next =
        tabbing === 'back'
          ? items[items.length - 1]
          : (header?.querySelector<HTMLElement>('.mdk-app-header__menu') ?? items[0])
      next?.focus({ preventScroll: true })
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('focusin', handleFocusIn)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('focusin', handleFocusIn)
    }
  }, [menuShown])
  const isControlled = expanded !== undefined
  const isExpanded = overlay || (isControlled ? expanded : internalExpanded)

  const handleToggle = useCallback((): void => {
    if (overlay) {
      onClose?.()
      return
    }

    const newExpanded = !isExpanded
    if (!isControlled) {
      setInternalExpanded(newExpanded)
      setPersistedExpanded(newExpanded)
    }
    onExpandedChange?.(newExpanded)
  }, [overlay, onClose, isExpanded, isControlled, onExpandedChange, setPersistedExpanded])

  useEffect(() => {
    if (!showBackdrop) return

    const handleEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // Escape in a dialog opened over the header's menu closes the dialog only.
      const focused = document.activeElement
      const inDialog =
        phoneMenuLook &&
        focused !== null &&
        focused !== document.body &&
        !navRef.current?.contains(focused) &&
        !focused.closest('.mdk-app-header')
      if (!inDialog) onClose?.()
    }

    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [showBackdrop, onClose, phoneMenuLook])

  return (
    <>
      {showBackdrop && (
        <div
          className={cn(
            'mdk-sidebar__backdrop',
            phoneMenuLook && 'mdk-sidebar__backdrop--phone-menu',
          )}
          onClick={onClose}
        />
      )}

      <nav
        ref={navRef}
        id={phoneMenuLook ? menuNavId : undefined}
        className={cn(
          'mdk-sidebar',
          isExpanded && 'mdk-sidebar--expanded',
          !visible && 'mdk-sidebar--hidden',
          overlay && 'mdk-sidebar--overlay',
          showBackdrop && 'mdk-sidebar--overlay-visible',
          phoneMenuLook && 'mdk-sidebar--phone-menu',
          header && 'mdk-sidebar--with-header',
          className,
        )}
        // A closed overlay is off-screen: keep its items out of the Tab order.
        inert={overlay && !visible ? true : undefined}
      >
        {header && <div className="mdk-sidebar__header">{header}</div>}

        <button
          type="button"
          className="mdk-sidebar__toggle"
          onClick={handleToggle}
          aria-label={
            overlay ? 'Close sidebar' : isExpanded ? 'Collapse sidebar' : 'Expand sidebar'
          }
        >
          {isExpanded ? <ChevronLeftIcon /> : <ChevronRightIcon />}
        </button>

        <div className="mdk-sidebar__menu">
          {items.map((item) => (
            <MenuItemInternal
              key={item.id}
              item={item}
              activeId={activeId}
              isExpanded={isExpanded}
              onItemClick={onItemClick}
              overlayId={overlayId}
              onOverlayChange={setOverlayId}
            />
          ))}
        </div>
      </nav>
    </>
  )
}

Sidebar.displayName = 'Sidebar'

export { Sidebar }
