import { useEffect } from 'react'

/**
 * On the root element while the window is being resized, and for a moment
 * after. The sidebar and the header's bottom line drop their transitions
 * under it, so a resize that crosses the phone breakpoint (or only changes
 * the sidebar's width) snaps the shell into its new layout instead of
 * sliding the sidebar out and the line across.
 *
 * Collapsing or expanding the sidebar, and opening the phone menu, still
 * animate: those happen while no resize is in progress.
 */
export const SHELL_RESIZING_CLASS = 'mdk-shell-resizing'

/**
 * How long after the last resize event the transitions come back: as long as
 * the sidebar's own transition ($shell-sidebar-transition). A single jump
 * (maximising, rotating, docking devtools) fires one event, and React has
 * this long to re-render the shell into its new layout before anything
 * animates again.
 */
export const SHELL_RESIZE_SETTLE_MS = 300

// One listener however many sidebars and headers are mounted; the last one
// to unmount removes it and clears the class.
let mountedShells = 0
let settleTimer: ReturnType<typeof setTimeout> | undefined
// The shell's layout follows the width only. On phones the window's height
// changes on its own (the address bar collapsing, the keyboard opening), and
// those resizes must not take the phone menu's slide-in away.
let lastWidth = 0

const settle = (): void => {
  clearTimeout(settleTimer)
  settleTimer = undefined
  document.documentElement.classList.remove(SHELL_RESIZING_CLASS)
}

// Resize events run before the browser re-evaluates media queries for the
// same frame, so the class is on the root before the breakpoint's styles,
// or the phone-menu state that follows them, change anything.
const onResize = (): void => {
  if (window.innerWidth === lastWidth) return
  lastWidth = window.innerWidth
  document.documentElement.classList.add(SHELL_RESIZING_CLASS)
  clearTimeout(settleTimer)
  settleTimer = setTimeout(settle, SHELL_RESIZE_SETTLE_MS)
}

/** Keeps `SHELL_RESIZING_CLASS` on the root element while the window's width changes. */
export const useShellResizeGuard = (): void => {
  useEffect(() => {
    if (mountedShells++ === 0) {
      lastWidth = window.innerWidth
      window.addEventListener('resize', onResize)
    }
    return () => {
      if (--mountedShells > 0) return
      window.removeEventListener('resize', onResize)
      settle()
    }
  }, [])
}
