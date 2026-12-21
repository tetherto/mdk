import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { usePageFor } from '../use-page-for'

const render = (initial: string) =>
  renderHook(({ filter }: { filter: string }) => usePageFor(filter), {
    initialProps: { filter: initial },
  })

describe('usePageFor', () => {
  it('starts on page 1 and moves to the page set', () => {
    const { result } = render('all')
    expect(result.current[0]).toBe(1)
    act(() => result.current[1](3))
    expect(result.current[0]).toBe(3)
  })

  it('is back on page 1 in the same render the key changes', () => {
    const { result, rerender } = render('all')
    act(() => result.current[1](3))
    rerender({ filter: 'container-1' })
    expect(result.current[0]).toBe(1)
  })

  it('does not bring an old page back when the key returns', () => {
    const { result, rerender } = render('all')
    act(() => result.current[1](3))
    rerender({ filter: 'container-1' })
    act(() => result.current[1](2))
    rerender({ filter: 'all' })
    expect(result.current[0]).toBe(1)
  })

  it('does not bring an old page back when the key returns without paging in between', () => {
    const { result, rerender } = render('all')
    act(() => result.current[1](3))
    rerender({ filter: 'container-1' })
    rerender({ filter: 'all' })
    expect(result.current[0]).toBe(1)
  })

  it('keeps the setter while the key is the same', () => {
    const { result, rerender } = render('all')
    const first = result.current[1]
    rerender({ filter: 'all' })
    expect(result.current[1]).toBe(first)
  })
})
