import { useCallback, useState } from 'react'

/**
 * A 1-based page that starts over at 1 whenever `key` changes, e.g. when the
 * filter it pages through does. The page is derived from the key instead of
 * being reset in an effect, so the page and its filter never disagree, not
 * even for one render.
 *
 * @example
 * ```ts
 * const [page, setPage] = usePageFor(`${search}|${containerId}`)
 * <Pagination current={page} total={total} onChange={setPage} />
 * ```
 *
 * @category utility
 */
export const usePageFor = (key: string): [page: number, setPage: (page: number) => void] => {
  const [paged, setPaged] = useState({ key, page: 1 })
  // Forget the old key's page as the key changes, during render, so coming back
  // to that key later starts at 1 too and does not find the page it was left on.
  if (paged.key !== key) setPaged({ key, page: 1 })
  const page = paged.key === key ? paged.page : 1
  const setPage = useCallback((next: number) => setPaged({ key, page: next }), [key])
  return [page, setPage]
}
