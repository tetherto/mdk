import { useLayoutEffect, useRef } from 'react'

type HorizontalBox = { getBoundingClientRect: () => { left: number; right: number } }

/** What the scroll needs of a tab strip; an `HTMLElement` is one. */
export type TabStrip = HorizontalBox & {
  scrollLeft: number
  querySelector: (selector: string) => HorizontalBox | null
}

/**
 * Scrolls a tab strip just enough to show its active tab in full, and nothing
 * when it already shows.
 *
 * Structurally typed rather than taking an `HTMLElement`: it reads two edges
 * and writes one number, so a test can hand it a plain object and a consumer
 * can hand it whatever its own strip is.
 *
 * @category navigation
 * @domain mining-operations
 * @tier advanced
 */
export const scrollActiveTabIntoView = (list: TabStrip): void => {
  const active = list.querySelector('[data-state="active"]')
  if (!active) return

  const strip = list.getBoundingClientRect()
  const tab = active.getBoundingClientRect()

  if (tab.left < strip.left) {
    list.scrollLeft -= strip.left - tab.left
  } else if (tab.right > strip.right) {
    list.scrollLeft += tab.right - strip.right
  }
}

/**
 * Keeps the active tab inside its strip's visible width.
 *
 * On a phone a container's tabs are one row that scrolls sideways, and a tab
 * opened straight from a link (`…/heatmap`) would otherwise sit past the
 * strip's right edge with nothing to say it is there. Where the strip does not
 * scroll this changes nothing.
 *
 * `activeTab` is never read: it is there to rerun the effect when the tab
 * changes. The active tab is found by its `data-state="active"`, which is what
 * the strip already marks it with. `ready` reruns it once the strip is on
 * screen, for a page that shows a spinner first.
 *
 * @category navigation
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const useActiveTabInView = (activeTab: string, ready = true) => {
  const listRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || !ready) return

    scrollActiveTabIntoView(list)
  }, [activeTab, ready])

  return listRef
}
