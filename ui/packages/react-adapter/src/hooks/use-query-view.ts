import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type DescribeRequestErrorOptions,
  getFetcher,
  mdkFetch,
  mdkFetchParsed,
} from '@tetherto/mdk-ui-foundation'

import { type QueryView, toQueryView } from '../utils/query-view'

export type UseQueryViewOptions<T> = {
  /** The route to read, as the app's `apiUrl()` gives it */
  url: string
  /**
   * Checks the body against the app's contract and returns it typed, e.g. a schema's
   * `parse`. A body it rejects becomes the error line "<url> answered with a body that
   * does not match the contract."
   */
  parse: (body: unknown) => T
  /**
   * Query key. One shared first element lets a single `invalidateQueries` refresh every
   * route of an app.
   *
   * `parse` is not part of the key. Two hooks that read the same key with different `parse`
   * functions share one cache entry: the second gets the body the first one parsed, and its own
   * `parse` never runs. Give each shape its own key. For the same reason a new `parse` (an
   * inline one, say) does not read the route again.
   * @default [url]
   */
  queryKey?: readonly unknown[]
  /** Read the route again every this many ms. Off when omitted. */
  refetchInterval?: number
  /**
   * Keep the last body on screen, as ready, while the next key (another period, say) loads,
   * instead of falling back to loading.
   * @default false
   */
  keepPrevious?: boolean
  /** Appended to the error line when the Gateway or the app's runtime does not answer */
  unreachableHint?: DescribeRequestErrorOptions['unreachableHint']
  /** @default true */
  enabled?: boolean
}

/**
 * One route's parsed body as a {@link QueryView}: `useQuery` over `mdkFetchParsed`, then
 * `toQueryView`. A component switches on its `status` and never sees raw query state.
 *
 * Reads through the query client's fetcher (`getFetcher`), so the transport `MdkProvider` was
 * given, such as one that renews an expired session, applies here too.
 *
 * @example
 * ```ts
 * const useStatus = (): QueryView<Status> => {
 *   const { apiUrl } = useMdkApp()
 *   return useQueryView({
 *     url: apiUrl('/status'),
 *     parse: StatusSchema.parse,
 *     refetchInterval: 60_000,
 *     unreachableHint: 'Start the stack with `mdk run`.',
 *   })
 * }
 * ```
 *
 * @category data
 */
export const useQueryView = <T>({
  url,
  parse,
  queryKey,
  refetchInterval,
  keepPrevious = false,
  unreachableHint,
  enabled = true,
}: UseQueryViewOptions<T>): QueryView<T> => {
  const fetcher = getFetcher(useQueryClient()) ?? mdkFetch
  const query = useQuery({
    queryKey: queryKey ?? [url],
    queryFn: () => mdkFetchParsed(url, parse, undefined, fetcher),
    refetchInterval,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    enabled,
  })
  return toQueryView(query, url, { unreachableHint })
}
