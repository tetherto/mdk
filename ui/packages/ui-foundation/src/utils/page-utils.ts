/**
 * Reading every page of a paged route, for an export that needs all the rows
 * a filter matches and not only the page on screen.
 */

/** One page of a paged route: its rows, and how many rows there are in all. */
export type PageOf<Item> = {
  items: Item[]
  total: number
}

export type FetchAllPagesOptions = {
  /** Rows per page, as `fetchPage` asks for them: the total divided by it gives the page count. */
  pageSize: number
  /**
   * Pages asked for at a time, so a large site is not hit with every page at once.
   * @default 4
   */
  batchSize?: number
}

const DEFAULT_BATCH_SIZE = 4

// A size of 0 would never advance the loop, and a fraction would ask for pages
// that do not exist.
const assertWholeSize = (name: string, size: number): void => {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`fetchAllPages: ${name} must be a whole number of 1 or more, got ${size}`)
  }
}

/**
 * Every row of a paged route, in page order. The first page tells the total;
 * the other pages then load `batchSize` at a time, each batch in parallel and
 * the batches one after another. `fetchPage` takes a 1-based page number. A
 * page that fails rejects the whole read, and a `pageSize` or `batchSize` that
 * is not a whole number of 1 or more rejects with a `RangeError` before any page
 * is asked for. `pageSize` must be the size the route really serves: a first
 * page that comes back shorter while more rows remain (a route that caps the
 * size, say) rejects too, since counting pages by the asked-for size would
 * leave rows out without a word.
 *
 * @example
 * ```ts
 * const miners = await fetchAllPages(
 *   (page) => mdkFetchParsed(minersUrl({ page, pageSize: 200 }), (body) => MinersPage.parse(body)),
 *   { pageSize: 200 },
 * )
 * ```
 *
 * @category utils
 */
export const fetchAllPages = async <Item>(
  fetchPage: (page: number) => Promise<PageOf<Item>>,
  { pageSize, batchSize = DEFAULT_BATCH_SIZE }: FetchAllPagesOptions,
): Promise<Item[]> => {
  assertWholeSize('pageSize', pageSize)
  assertWholeSize('batchSize', batchSize)

  const first = await fetchPage(1)
  // What page 1 must hold for the page count below to reach every row. Capped
  // at the total, so a route with fewer rows than the pageSize is not faulted
  // for a short page that is in fact the whole answer.
  const owed = Math.min(first.total, pageSize)
  if (first.items.length < owed) {
    throw new Error(
      `fetchAllPages: the first page has ${first.items.length} of ${first.total} rows, fewer than the ${owed} it must hold; the route serves smaller pages than asked for, so pass the size it serves`,
    )
  }
  const pageCount = Math.ceil(first.total / pageSize)
  const items = [...first.items]

  for (let from = 2; from <= pageCount; from += batchSize) {
    const pages = Array.from(
      { length: Math.min(batchSize, pageCount - from + 1) },
      (_, i) => from + i,
    )
    const batch = await Promise.all(pages.map((page) => fetchPage(page)))
    for (const page of batch) items.push(...page.items)
  }
  return items
}
