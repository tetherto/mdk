import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import type { SearchParamsState } from '../use-period'
import { useSearchParamOption } from '../use-search-param-option'

const TABS = ['racks', 'miners'] as const

// A stand-in for react-router's useSearchParams(), recording each update's options.
const useFakeSearchParams = (
  initial: string,
  calls: Array<{ replace?: boolean }>,
): SearchParamsState => {
  const [params, setParams] = useState(() => new URLSearchParams(initial))
  return [
    params,
    (next, options) => {
      calls.push(options ?? {})
      setParams((prev) => next(prev))
    },
  ]
}

const render = (initial = '') => {
  const calls: Array<{ replace?: boolean }> = []
  const hook = renderHook(() => {
    const search = useFakeSearchParams(initial, calls)
    const [tab, setTab] = useSearchParamOption(search, {
      param: 'tab',
      options: TABS,
      defaultOption: 'racks',
    })
    return { tab, setTab, query: search[0].toString() }
  })
  return { ...hook, calls }
}

describe('useSearchParamOption', () => {
  it('reads the option the URL names', () => {
    expect(render('tab=miners').result.current.tab).toBe('miners')
  })

  it('gives the default when the URL names none, or one that is no option', () => {
    expect(render().result.current.tab).toBe('racks')
    expect(render('tab=sockets').result.current.tab).toBe('racks')
  })

  it('writes the choice, keeps the other params and replaces the history entry', () => {
    const { result, calls } = render('search=wm')
    act(() => result.current.setTab('miners'))
    expect(result.current.tab).toBe('miners')
    expect(result.current.query).toBe('search=wm&tab=miners')
    expect(calls).toEqual([{ replace: true }])
  })

  it('leaves the default out of the URL', () => {
    const { result } = render('tab=miners&search=wm')
    act(() => result.current.setTab('racks'))
    expect(result.current.query).toBe('search=wm')
  })

  it('ignores a value that is no option', () => {
    const { result, calls } = render('tab=miners')
    act(() => result.current.setTab('sockets'))
    expect(result.current.tab).toBe('miners')
    expect(calls).toEqual([])
  })
})
