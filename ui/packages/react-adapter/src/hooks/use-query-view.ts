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
  /** Read the route again every this many ms. Off when omitted or `false`. */
  refetchInterval?: number | false
  /**
   * Keep the last body on screen, as ready and marked `stale`, while the next key (another
   * period, say) loads, instead of falling back to loading.
   * @default false
   */
  keepPrevious?: boolean
  /**
   * Stay ready with the last good body when a later read of the same key fails, so a failed
   * background refresh does not replace live figures with an error line. The kept body is
   * marked `stale` until a read succeeds again.
   * @default false
   */
  keepDataOnError?: boolean
  /**
   * How long a body counts as fresh, in ms: a mount or a window focus within it does not read
   * the route again. `Infinity` keeps a cached body fresh for as long as the cache holds it; it
   * does not stop `refetchInterval` or an explicit refresh, and a body no component has used for
   * the client's `gcTime` is dropped and read again. The query client's default when omitted.
   */
  staleTime?: number
  /**
   * Retries of a failed read: a count, `false` for none, or a predicate that sees the failure
   * count and the error, e.g. to give up at once on a 404. The query client's default when
   * omitted.
   */
  retry?: boolean | number | ((failureCount: number, error: Error) => boolean)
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
  keepDataOnError = false,
  staleTime,
  retry,
  unreachableHint,
  enabled = true,
}: UseQueryViewOptions<T>): QueryView<T> => {
  const fetcher = getFetcher(useQueryClient()) ?? mdkFetch
  const query = useQuery({
    queryKey: queryKey ?? [url],
    queryFn: () => mdkFetchParsed(url, parse, undefined, fetcher),
    refetchInterval,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    // Left out when not given, so the query client's defaults apply.
    ...(staleTime === undefined ? {} : { staleTime }),
    ...(retry === undefined ? {} : { retry }),
    enabled,
  })
  return toQueryView(query, url, { unreachableHint, keepDataOnError })
}
