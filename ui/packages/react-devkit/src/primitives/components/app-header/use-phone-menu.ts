import _isFunction from 'lodash/isFunction'
import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from 'react'

/**
 * The shell's phone layout: at or below 1024px (`$shell-phone-breakpoint`),
 * phones and tablets, where the desktop header has no room for its stats,
 * AppHeader puts its stats on a row of their own, and the sidebar becomes a
 * menu opened from the header.
 */
export const SHELL_PHONE_MEDIA_QUERY = '(max-width: 1024px)'

const phoneQuery = (): MediaQueryList | undefined =>
  typeof window === 'undefined' || !_isFunction(window.matchMedia)
    ? undefined
    : (window.matchMedia(SHELL_PHONE_MEDIA_QUERY) ?? undefined)

const subscribe = (onChange: () => void): (() => void) => {
  const query = phoneQuery()
  if (!_isFunction(query?.addEventListener)) return () => {}
  query.addEventListener('change', onChange)

  return () => query.removeEventListener('change', onChange)
}

/**
 * Whether the window is phone-sized right now. False wherever media queries
 * cannot be read: a server render, or a test whose `matchMedia` is a stub.
 */
export const isPhoneViewport = (): boolean => phoneQuery()?.matches === true

const isPhoneOnServer = (): boolean => false

/**
 * Whether the window is in the shell's phone layout (1024px wide or less), kept
 * current as it resizes or rotates.
 */
export const usePhoneViewport = (): boolean =>
  useSyncExternalStore(subscribe, isPhoneViewport, isPhoneOnServer)

/*
 * One phone menu per page, shared by every AppHeader and Sidebar on it, so the
 * two work together without the app passing anything between them. `headers`
 * and `sidebars` count the mounted ones that take part, and `buttons` the
 * headers showing the menu button, so a sidebar knows a header opens it.
 *
 * It lives here, not in `@tetherto/mdk-ui-foundation` with the app's stores, on
 * purpose: it is one UI flag private to these two components, which no app
 * reads or writes except through `usePhoneMenu()`, not app or data state.
 */
type MenuState = {
  open: boolean
  headers: number
  sidebars: number
  buttons: number
  /** The menu element's id, for the header button's `aria-controls`. */
  menuId: string | undefined
}

let menuState: MenuState = { open: false, headers: 0, sidebars: 0, buttons: 0, menuId: undefined }
const menuListeners = new Set<() => void>()

const setMenuState = (next: Partial<MenuState>): void => {
  menuState = { ...menuState, ...next }
  menuListeners.forEach((listener) => listener())
}

const subscribeMenu = (listener: () => void): (() => void) => {
  menuListeners.add(listener)

  return () => {
    menuListeners.delete(listener)
  }
}

/** The shared menu's state right now, outside React (and for tests). */
export const getMenuState = (): MenuState => menuState

/** Closes the shared menu: for tests, which share it across the whole run. */
export const resetPhoneMenu = (): void => setMenuState({ open: false })

/** The shared menu's state, with how many headers, sidebars and buttons take part. */
export const usePhoneMenuParts = (): MenuState =>
  useSyncExternalStore(subscribeMenu, getMenuState, getMenuState)

/** Counts a mounted AppHeader or Sidebar in the shared menu while `active`. */
export const useRegisterPhoneMenuPart = (
  part: 'headers' | 'sidebars' | 'buttons',
  active: boolean,
): void => {
  // Before the first paint, so a phone never shows the desktop rail, or a
  // header without its button, for a frame while the two find each other.
  useLayoutEffect(() => {
    if (!active) return

    setMenuState({ [part]: menuState[part] + 1 })

    // When the last header or sidebar goes (a sign-out, say), the menu closes
    // with it, so it does not come back open with the next one.
    return () => {
      const left = menuState[part] - 1
      setMenuState({ [part]: left, open: left > 0 && menuState.open })
    }
  }, [part, active])
}

/** Names the menu's element while it is the header's menu, for `aria-controls`. */
export const useRegisterPhoneMenuId = (id: string | undefined): void => {
  useLayoutEffect(() => {
    if (!id) return

    setMenuState({ menuId: id })

    return () => {
      if (menuState.menuId === id) setMenuState({ menuId: undefined })
    }
  }, [id])
}

export type PhoneMenu = {
  /** The window is in the phone layout, so the sidebar is a menu. */
  isPhone: boolean
  /** The menu is open. Always false outside the phone layout. */
  open: boolean
  /** Opens a closed menu, closes an open one: AppHeader's menu button. */
  onToggle: VoidFunction
  /** Closes the menu: a pick from it, Escape, or a tap outside. */
  close: VoidFunction
}

/**
 * The phone menu that AppHeader and Sidebar share. Call it to drive the menu
 * yourself or to react when it opens and closes.
 *
 * On phones and tablets, with both on the page, the header shows the menu
 * button and the sidebar becomes the menu it opens. To drive them yourself,
 * pass it to `AppHeader`'s `menu`, and to the `Sidebar` as
 * `overlay={isPhone}`, `visible={!isPhone || open}`, `onClose={close}`.
 * Leaving the phone layout closes the menu, so it does not reopen by itself on
 * the way back.
 *
 * @category navigation
 * @domain generic
 * @tier agent-ready
 */
export const usePhoneMenu = (): PhoneMenu => {
  const isPhone = usePhoneViewport()
  const { open } = usePhoneMenuParts()

  useEffect(() => {
    if (!isPhone && menuState.open) setMenuState({ open: false })
  }, [isPhone])

  const onToggle = useCallback(
    () => setMenuState({ open: isPhoneViewport() ? !menuState.open : false }),
    [],
  )
  const close = useCallback(() => {
    if (menuState.open) setMenuState({ open: false })
  }, [])

  return { isPhone, open: isPhone && open, onToggle, close }
}
