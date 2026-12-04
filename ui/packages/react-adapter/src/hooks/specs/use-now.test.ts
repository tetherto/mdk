import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useNow } from '../use-now'

const MINUTE = 60_000
// 12:30:15 UTC
const START = Date.UTC(2026, 10, 27, 12, 30, 15)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useNow', () => {
  it('rounds up to the minute by default', () => {
    const { result } = renderHook(() => useNow())
    expect(result.current).toBe(Date.UTC(2026, 10, 27, 12, 31))
  })

  it('rounds down or not at all when asked', () => {
    expect(renderHook(() => useNow({ align: 'floor' })).result.current).toBe(
      Date.UTC(2026, 10, 27, 12, 30),
    )
    expect(renderHook(() => useNow({ align: 'none' })).result.current).toBe(START)
  })

  it('moves on when the clock crosses each step, not a full step after mount', () => {
    const { result } = renderHook(() => useNow({ align: 'floor' }))

    act(() => {
      vi.advanceTimersByTime(44_000)
    })
    expect(result.current).toBe(Date.UTC(2026, 10, 27, 12, 30))

    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(result.current).toBe(Date.UTC(2026, 10, 27, 12, 31))

    act(() => {
      vi.advanceTimersByTime(MINUTE)
    })
    expect(result.current).toBe(Date.UTC(2026, 10, 27, 12, 32))
  })

  it('steps by `every`', () => {
    const { result } = renderHook(() => useNow({ every: 5_000, align: 'floor' }))
    expect(result.current).toBe(Date.UTC(2026, 10, 27, 12, 30, 15))
    act(() => {
      vi.advanceTimersByTime(5_000)
    })
    expect(result.current).toBe(Date.UTC(2026, 10, 27, 12, 30, 20))
  })

  it('stops its timer on unmount', () => {
    const { unmount } = renderHook(() => useNow())
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
