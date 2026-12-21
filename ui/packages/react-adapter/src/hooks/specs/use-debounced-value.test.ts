import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDebouncedValue } from '../use-debounced-value'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

const render = (initial: string, delayMs = 300) =>
  renderHook(({ value }: { value: string }) => useDebouncedValue(value, delayMs), {
    initialProps: { value: initial },
  })

describe('useDebouncedValue', () => {
  it('gives the first value at once', () => {
    expect(render('wm').result.current).toBe('wm')
  })

  it('holds a change until the delay has passed', () => {
    const { result, rerender } = render('wm')
    rerender({ value: 'wm1' })
    act(() => vi.advanceTimersByTime(299))
    expect(result.current).toBe('wm')
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe('wm1')
  })

  it('counts the delay from the last change, skipping the values in between', () => {
    const { result, rerender } = render('w')
    rerender({ value: 'wm' })
    act(() => vi.advanceTimersByTime(200))
    rerender({ value: 'wm1' })
    act(() => vi.advanceTimersByTime(200))
    expect(result.current).toBe('w')
    act(() => vi.advanceTimersByTime(100))
    expect(result.current).toBe('wm1')
  })

  it('gives a function value back as it is, without calling it', () => {
    const first = vi.fn(() => 'first')
    const second = vi.fn(() => 'second')
    const { result, rerender } = renderHook(
      ({ value }: { value: () => string }) => useDebouncedValue(value, 300),
      { initialProps: { value: first } },
    )
    expect(result.current).toBe(first)

    rerender({ value: second })
    act(() => vi.advanceTimersByTime(300))
    expect(result.current).toBe(second)
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()
  })
})
