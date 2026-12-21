import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Sidebar } from '../../sidebar'
import { AppHeader } from '../app-header'
import {
  SHELL_RESIZE_SETTLE_MS,
  SHELL_RESIZING_CLASS,
  useShellResizeGuard,
} from '../use-shell-resize-guard'

const resizing = (): boolean => document.documentElement.classList.contains(SHELL_RESIZING_CLASS)

const originalWidth = window.innerWidth

/** A resize to `width`, by default a new width each time, as a drag gives. */
let nextWidth = 1000
const resize = (width = ++nextWidth): void => {
  act(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    window.dispatchEvent(new Event('resize'))
  })
}

describe('useShellResizeGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.documentElement.classList.remove(SHELL_RESIZING_CLASS)
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
  })

  it('marks the root while the window resizes, and clears it once resizing settles', () => {
    renderHook(() => useShellResizeGuard())
    expect(resizing()).toBe(false)

    resize()
    expect(resizing()).toBe(true)

    // Each resize event restarts the wait: a drag keeps the class on.
    act(() => vi.advanceTimersByTime(SHELL_RESIZE_SETTLE_MS - 1))
    resize()
    act(() => vi.advanceTimersByTime(SHELL_RESIZE_SETTLE_MS - 1))
    expect(resizing()).toBe(true)

    act(() => vi.advanceTimersByTime(1))
    expect(resizing()).toBe(false)
  })

  it('ignores a resize that keeps the width, as a phone toolbar or keyboard gives', () => {
    renderHook(() => useShellResizeGuard())

    resize(window.innerWidth)
    expect(resizing()).toBe(false)

    resize(window.innerWidth + 1)
    expect(resizing()).toBe(true)
  })

  it('stops listening, and clears the class, when the last user unmounts', () => {
    const first = renderHook(() => useShellResizeGuard())
    const second = renderHook(() => useShellResizeGuard())

    resize()
    first.unmount()
    // One user left: the class and the listener stay.
    expect(resizing()).toBe(true)

    second.unmount()
    expect(resizing()).toBe(false)

    resize()
    expect(resizing()).toBe(false)
  })

  it('is on for a page with a Sidebar and an AppHeader', () => {
    const { unmount } = render(
      <>
        <AppHeader />
        <Sidebar items={[{ id: 'home', label: 'Home' }]} />
      </>,
    )

    resize()
    expect(resizing()).toBe(true)

    unmount()
    expect(resizing()).toBe(false)
  })
})
