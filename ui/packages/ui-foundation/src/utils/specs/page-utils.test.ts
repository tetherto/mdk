import { describe, expect, it, vi } from 'vitest'

import { fetchAllPages, type PageOf } from '../page-utils'

const pagedSource = (total: number, pageSize: number) =>
  vi.fn(async (page: number): Promise<PageOf<number>> => {
    const first = (page - 1) * pageSize
    const length = Math.max(Math.min(pageSize, total - first), 0)
    return { items: Array.from({ length }, (_, i) => first + i), total }
  })

describe('fetchAllPages', () => {
  it('reads every page and keeps the rows in page order', async () => {
    const fetchPage = pagedSource(25, 10)
    expect(await fetchAllPages(fetchPage, { pageSize: 10 })).toEqual(
      Array.from({ length: 25 }, (_, i) => i),
    )
    expect(fetchPage.mock.calls.map(([page]) => page)).toEqual([1, 2, 3])
  })

  it('asks for the first page only when it holds every row', async () => {
    const fetchPage = pagedSource(4, 10)
    expect(await fetchAllPages(fetchPage, { pageSize: 10 })).toEqual([0, 1, 2, 3])
    expect(fetchPage).toHaveBeenCalledOnce()
  })

  it('rejects when the route serves smaller pages than asked for, before reading on', async () => {
    const fetchPage = pagedSource(25, 5)
    await expect(fetchAllPages(fetchPage, { pageSize: 10 })).rejects.toThrow(
      'the first page has 5 of 25 rows, fewer than the 10 it must hold',
    )
    expect(fetchPage).toHaveBeenCalledOnce()
  })

  it('rejects a capped first page even when the total is within one pageSize', async () => {
    // The route caps pages at 10 while the caller asked for 100, so the whole
    // answer looks like one page: the count below would be 1 and the 15 rows
    // after the first page would be dropped without a word.
    const fetchPage = pagedSource(25, 10)
    await expect(fetchAllPages(fetchPage, { pageSize: 100 })).rejects.toThrow(
      'the first page has 10 of 25 rows, fewer than the 25 it must hold',
    )
    expect(fetchPage).toHaveBeenCalledOnce()
  })

  it('accepts a short first page that is genuinely the whole answer', async () => {
    const fetchPage = pagedSource(4, 10)
    expect(await fetchAllPages(fetchPage, { pageSize: 100 })).toEqual([0, 1, 2, 3])
    expect(fetchPage).toHaveBeenCalledOnce()
  })

  it('answers no rows for an empty route', async () => {
    expect(await fetchAllPages(pagedSource(0, 10), { pageSize: 10 })).toEqual([])
  })

  it('loads the other pages a batch at a time', async () => {
    let inFlight = 0
    let mostInFlight = 0
    const fetchPage = vi.fn(async (page: number): Promise<PageOf<number>> => {
      inFlight += 1
      mostInFlight = Math.max(mostInFlight, inFlight)
      await Promise.resolve()
      inFlight -= 1
      return { items: [page], total: 6 }
    })

    const items = await fetchAllPages(fetchPage, { pageSize: 1, batchSize: 2 })

    expect(items).toEqual([1, 2, 3, 4, 5, 6])
    expect(mostInFlight).toBe(2)
  })

  it('rejects when a page fails', async () => {
    const fetchPage = vi.fn(async (page: number): Promise<PageOf<number>> => {
      if (page === 2) throw new Error('page 2 failed')
      return { items: [page], total: 3 }
    })
    await expect(fetchAllPages(fetchPage, { pageSize: 1 })).rejects.toThrow('page 2 failed')
  })

  it.each([
    ['batchSize', { pageSize: 10, batchSize: 0 }],
    ['batchSize', { pageSize: 10, batchSize: 1.5 }],
    ['batchSize', { pageSize: 10, batchSize: Number.POSITIVE_INFINITY }],
    ['pageSize', { pageSize: 0 }],
    ['pageSize', { pageSize: -10 }],
    ['pageSize', { pageSize: 2.5 }],
    ['pageSize', { pageSize: Number.NaN }],
  ])('rejects a %s that is not a whole number of 1 or more: %o', async (name, options) => {
    const fetchPage = pagedSource(25, 10)
    await expect(fetchAllPages(fetchPage, options)).rejects.toThrow(RangeError)
    await expect(fetchAllPages(fetchPage, options)).rejects.toThrow(name)
    expect(fetchPage).not.toHaveBeenCalled()
  })
})
