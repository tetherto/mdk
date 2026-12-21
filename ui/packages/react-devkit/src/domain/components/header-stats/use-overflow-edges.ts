import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'

/** Which side of a sideways scroller still has content past the edge. */
export type OverflowEdges = 'none' | 'start' | 'end' | 'both'

/** Layout widths are fractional: within a pixel of an end counts as at it. */
const EDGE_EPSILON = 1

type Scroller = Pick<HTMLElement, 'clientWidth' | 'scrollLeft' | 'scrollWidth'>

/**
 * Where `el`'s content runs past its box. Exported for the test: measuring is
 * the part worth asserting, and no happy-dom element scrolls.
 */
export const overflowEdgesOf = (el: Scroller): OverflowEdges => {
  const hidden = el.scrollWidth - el.clientWidth
  if (hidden <= EDGE_EPSILON) return 'none'
  // `scrollLeft` counts away from the start, negative in a right-to-left
  // layout; the distance from each end is what matters, not the sign.
  const fromStart = Math.abs(el.scrollLeft)
  if (fromStart <= EDGE_EPSILON) return 'end'
  if (hidden - fromStart <= EDGE_EPSILON) return 'start'
  return 'both'
}

/**
 * Tracks which edges of a sideways scroller have more content behind them, so
 * a component can say so — a strip whose scrollbar is hidden otherwise looks
 * like a strip that is simply cut off.
 *
 * Re-measures on scroll and whenever the element or any of its children is
 * resized: the strip overflows because the window narrowed, but also because
 * a figure inside it grew a digit.
 *
 * @param childCount how many children the caller renders, so a strip that
 * gains or loses one is observed again.
 */
export const useOverflowEdges = <T extends HTMLElement>(
  childCount: number,
): [RefObject<T | null>, OverflowEdges] => {
  const ref = useRef<T>(null)
  const [edges, setEdges] = useState<OverflowEdges>('none')

  const measure = useCallback(() => {
    const el = ref.current
    if (el !== null) setEdges(overflowEdgesOf(el))
  }, [])

  useEffect(() => {
    const el = ref.current
    if (el === null) return
    measure()

    el.addEventListener('scroll', measure, { passive: true })
    // Not every browser this ships to has ResizeObserver; a strip that only
    // re-measures on scroll is still better than one that never does.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined
    observer?.observe(el)
    for (const child of el.children) observer?.observe(child)

    return () => {
      el.removeEventListener('scroll', measure)
      observer?.disconnect()
    }
  }, [measure, childCount])

  return [ref, edges]
}
