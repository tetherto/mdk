import { useQueryClient } from '@tanstack/react-query'
import {
  type DescribeRequestErrorOptions,
  describeRequestError,
  getFetcher,
  mdkFetch,
  mdkFetchParsed,
} from '@tetherto/mdk-ui-foundation'
import { useCallback, useRef, useState } from 'react'

export type UseRefreshActionOptions<T> = {
  /** The route that produces a fresh body, e.g. `apiUrl('/miners') + '?refresh=true'` */
  url: string
  /** Checks the fresh body against the app's contract and returns it typed, as for `useQueryView` */
  parse: (body: unknown) => T
  /**
   * The query the fresh body replaces, so whatever reads it shows the new data at once:
   * the key that query's `useQueryView` was given
   */
  queryKey: readonly unknown[]
  /**
   * Reload every other query under this key prefix once the fresh body is in, e.g. the app's
   * shared first key element, when the refresh also changes what the other routes report.
   * Omitted, nothing else is reloaded
   */
  invalidate?: readonly unknown[]
  /** Request options, e.g. `{ method: 'POST' }` for a route that samples on POST */
  init?: RequestInit
  /** Appended to the error line when the Gateway or the app's runtime does not answer */
  unreachableHint?: DescribeRequestErrorOptions['unreachableHint']
}

export type RefreshAction = {
  /**
   * Start a refresh. Safe to call from a click handler: errors land in `error`, not a rejection.
   * A second call while one is in flight supersedes it: only the newest one's body is kept
   */
  refresh: () => void
  /** A refresh is in flight */
  refreshing: boolean
  /** Why the last refresh failed, as one operator-facing line; `null` once one succeeds */
  error: string | null
}

/**
 * A Refresh button's action: read a route that produces fresh data (a new sample of the site,
 * say), put the body into the query that shows it, then reload the queries that depend on it.
 * Reads through the query client's fetcher, as `useQueryView` does.
 *
 * @example
 * ```ts
 * const { refresh, refreshing, error } = useRefreshAction({
 *   url: `${apiUrl('/miners')}?refresh=true`,
 *   parse: MinersSnapshotSchema.parse,
 *   queryKey: ['reporting', apiUrl('/miners')],
 *   invalidate: ['reporting'],
 * })
 * ```
 *
 * @category data
 */
export const useRefreshAction = <T>(options: UseRefreshActionOptions<T>): RefreshAction => {
  const client = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Read when a refresh starts, so inline options (a new `parse` or `queryKey` each render)
  // keep `refresh` the same function
  const latest = useRef(options)
  latest.current = options
  // Each refresh is numbered; only the newest one may write the cache or the state, so a slower
  // earlier response that lands last cannot put older data back, nor end `refreshing` early
  const newest = useRef(0)

  const refresh = useCallback(() => {
    const { url, parse, queryKey, invalidate, init, unreachableHint } = latest.current
    const fetcher = getFetcher(client) ?? mdkFetch
    const call = ++newest.current
    const isNewest = (): boolean => call === newest.current
    setRefreshing(true)
    setError(null)
    void (async () => {
      try {
        const body = await mdkFetchParsed(url, parse, init, fetcher)
        if (!isNewest()) return
        client.setQueryData(queryKey, body)
        if (invalidate !== undefined) {
          // The refreshed query was just filled with the fresh body: reload the others only.
          // It is found in the cache, so it matches however the client hashes keys (a custom
          // `queryKeyHashFn`, or an object element in the key)
          const refreshed = client.getQueryCache().find({ queryKey, exact: true })
          await client.invalidateQueries({
            queryKey: invalidate,
            predicate: (q) => q !== refreshed,
          })
        }
      } catch (err) {
        if (isNewest()) setError(describeRequestError(err, url, { unreachableHint }))
      } finally {
        if (isNewest()) setRefreshing(false)
      }
    })()
  }, [client])

  return { refresh, refreshing, error }
}
