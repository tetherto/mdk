import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Sidebar } from '../../sidebar'
import { AppHeader } from '../app-header'
import {
  SCROLLBAR_AUTO_HIDE_CLASS,
  SCROLLBAR_HIDE_DELAY_MS,
  SCROLLING_CLASS,
  useScrollbarWhileScrolling,
} from '../use-scrollbar-while-scrolling'

const root = document.documentElement
const autoHide = (): boolean => root.classList.contains(SCROLLBAR_AUTO_HIDE_CLASS)
const scrolling = (element: Element): boolean => element.classList.contains(SCROLLING_CLASS)

const scroll = (target: EventTarget): void => {
  act(() => {
    target.dispatchEvent(new Event('scroll'))
  })
}

const pane = (): HTMLDivElement => {
  const element = document.createElement('div')
  document.body.appendChild(element)
  return element
}

describe('useScrollbarWhileScrolling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('hides thumbs while a shell is mounted, and stops when it unmounts', () => {
    const { unmount } = renderHook(() => useScrollbarWhileScrolling())
    expect(autoHide()).toBe(true)

    unmount()
    expect(autoHide()).toBe(false)
  })

  it('flags only the element that scrolls, until a moment after its last scroll', () => {
    renderHook(() => useScrollbarWhileScrolling())
    const main = pane()
    const other = pane()

    scroll(main)
    expect(scrolling(main)).toBe(true)
    expect(scrolling(other)).toBe(false)
    expect(scrolling(root)).toBe(false)

    // Each scroll restarts the wait.
    act(() => vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS - 1))
    scroll(main)
    act(() => vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS - 1))
    expect(scrolling(main)).toBe(true)

    act(() => vi.advanceTimersByTime(1))
    expect(scrolling(main)).toBe(false)
  })

  it('flags the root and the body when the page itself scrolls', () => {
    renderHook(() => useScrollbarWhileScrolling())

    scroll(document)
    expect(scrolling(root)).toBe(true)
    expect(scrolling(document.body)).toBe(true)

    act(() => vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS))
    expect(scrolling(root)).toBe(false)
    expect(scrolling(document.body)).toBe(false)
  })

  it('shares one listener between the header and the sidebar, and clears on the last unmount', () => {
    const header = render(<AppHeader />)
    const sidebar = render(<Sidebar items={[]} />)
    const main = pane()

    scroll(main)
    expect(scrolling(main)).toBe(true)

    header.unmount()
    expect(autoHide()).toBe(true)
    expect(scrolling(main)).toBe(true)

    sidebar.unmount()
    expect(autoHide()).toBe(false)
    expect(scrolling(main)).toBe(false)

    scroll(main)
    expect(scrolling(main)).toBe(false)
  })
})
