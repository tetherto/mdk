import { useEffect } from 'react'

/**
 * On the root element while a shell (the app header or the sidebar) is
 * mounted. Under it the global styles hide every scrollbar thumb whose element
 * is not scrolling, as MiningOS does. A page without the shell never gets it,
 * so its scrollbars stay visible rather than hidden with nothing to show them.
 */
export const SCROLLBAR_AUTO_HIDE_CLASS = 'mdk-scrollbar-auto-hide'

/**
 * On an element from its first scroll until a moment after its last one: the
 * global styles show that element's scrollbar thumb only then. Hidden, the
 * bar keeps its width, so nothing beside it moves.
 */
export const SCROLLING_CLASS = 'mdk-scrolling'

/** How long a scrollbar stays visible after the last scroll, as in MiningOS. */
export const SCROLLBAR_HIDE_DELAY_MS = 1000

// One listener however many sidebars and headers are mounted; the last one
// to unmount removes it and clears the classes.
let mountedShells = 0
const hideTimers = new Map<Element, ReturnType<typeof setTimeout>>()

const flag = (element: Element): void => {
  element.classList.add(SCROLLING_CLASS)
  clearTimeout(hideTimers.get(element))
  hideTimers.set(
    element,
    setTimeout(() => {
      element.classList.remove(SCROLLING_CLASS)
      hideTimers.delete(element)
    }, SCROLLBAR_HIDE_DELAY_MS),
  )
}

// Heard in the capture phase: scroll events do not bubble, so this is the
// only way to hear an inner scroller (a page's main pane, a table). Only the
// element that scrolls is flagged, so scrolling one area does not show
// another's scrollbar.
const onScroll = (event: Event): void => {
  if (event.target instanceof Element) {
    flag(event.target)
    return
  }
  // The page itself fires on the document. Chrome styles the page's
  // scrollbar from the body, other browsers from the root, so flag both.
  flag(document.documentElement)
  flag(document.body)
}

const clear = (): void => {
  hideTimers.forEach((timer, element) => {
    clearTimeout(timer)
    element.classList.remove(SCROLLING_CLASS)
  })
  hideTimers.clear()
  document.documentElement.classList.remove(SCROLLBAR_AUTO_HIDE_CLASS)
}

/** Shows each scrollbar's thumb only while its element scrolls. */
export const useScrollbarWhileScrolling = (): void => {
  useEffect(() => {
    if (mountedShells++ === 0) {
      document.documentElement.classList.add(SCROLLBAR_AUTO_HIDE_CLASS)
      document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    }
    return () => {
      if (--mountedShells > 0) return
      document.removeEventListener('scroll', onScroll, { capture: true })
      clear()
    }
  }, [])
}
