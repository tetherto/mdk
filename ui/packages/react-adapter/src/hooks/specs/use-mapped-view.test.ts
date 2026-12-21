import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { QueryView } from '@/utils/query-view'
import { useMappedView } from '../use-mapped-view'

const double = (values: number[]): number[] => values.map((v) => v * 2)

describe('useMappedView', () => {
  it('maps ready data', () => {
    const { result } = renderHook(() =>
      useMappedView<number[], number[]>({ status: 'ready', data: [1, 2] }, double),
    )
    expect(result.current).toEqual({ status: 'ready', data: [2, 4] })
  })

  it('passes the stale mark through', () => {
    const { result } = renderHook(() =>
      useMappedView<number[], number[]>({ status: 'ready', data: [1, 2], stale: true }, double),
    )
    expect(result.current).toEqual({ status: 'ready', data: [2, 4], stale: true })
  })

  it('passes loading and error through without calling map', () => {
    const map = vi.fn(double)
    const { result, rerender } = renderHook(
      ({ view }: { view: QueryView<number[]> }) => useMappedView(view, map),
      { initialProps: { view: { status: 'loading' } } },
    )
    expect(result.current).toEqual({ status: 'loading' })

    rerender({ view: { status: 'error', message: 'Gateway unreachable' } })
    expect(result.current).toEqual({ status: 'error', message: 'Gateway unreachable' })
    expect(map).not.toHaveBeenCalled()
  })

  it('maps once per response and keeps the view while the data is the same', () => {
    const map = vi.fn(double)
    const data = [1, 2]
    const { result, rerender } = renderHook(
      ({ view }: { view: QueryView<number[]> }) => useMappedView(view, map),
      { initialProps: { view: { status: 'ready', data } } },
    )
    const first = result.current

    // A new view object around the same body, as a parent re-render makes
    rerender({ view: { status: 'ready', data } })
    expect(result.current).toBe(first)
    expect(map).toHaveBeenCalledTimes(1)

    rerender({ view: { status: 'ready', data: [3] } })
    expect(result.current).toEqual({ status: 'ready', data: [6] })
    expect(map).toHaveBeenCalledTimes(2)
  })

  it('maps again when map changes', () => {
    const data = [1, 2]
    const { result, rerender } = renderHook(
      ({ map }: { map: (values: number[]) => number[] }) =>
        useMappedView<number[], number[]>({ status: 'ready', data }, map),
      { initialProps: { map: double } },
    )
    rerender({ map: (values) => values.map((v) => v + 1) })
    expect(result.current).toEqual({ status: 'ready', data: [2, 3] })
  })

  it('does not map again when only the stale mark changes', () => {
    const map = vi.fn(double)
    const data = [1, 2]
    const { result, rerender } = renderHook(
      ({ view }: { view: QueryView<number[]> }) => useMappedView(view, map),
      { initialProps: { view: { status: 'ready', data } as QueryView<number[]> } },
    )
    const mapped = result.current.status === 'ready' ? result.current.data : undefined

    rerender({ view: { status: 'ready', data, stale: true } })
    expect(result.current).toEqual({ status: 'ready', data: [2, 4], stale: true })
    expect(result.current.status === 'ready' ? result.current.data : undefined).toBe(mapped)

    rerender({ view: { status: 'ready', data } })
    expect(result.current).toEqual({ status: 'ready', data: [2, 4] })
    expect(map).toHaveBeenCalledTimes(1)
  })
})
