import type { UseQueryResult } from '@tanstack/react-query'
import { describeRequestError, type DescribeRequestErrorOptions } from '@tetherto/mdk-ui-foundation'

/**
 * What a data hook hands a component: never raw query state. A component
 * switches on `status` and renders loading, the error line, or the data.
 *
 * @category data
 */
export type QueryView<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      data: T
      /**
       * True when `data` is known to be behind: the previous key's body while the
       * asked-for one loads (`keepPrevious`), or the last good body kept through a
       * failed read (`keepDataOnError`). A table or chart can dim itself on it.
       * Absent otherwise.
       */
      stale?: true
    }

/**
 * How {@link toQueryView} reads a query, on top of the error line's own options.
 *
 * @category data
 */
export type ToQueryViewOptions = DescribeRequestErrorOptions & {
  /**
   * Stay ready with the last good body when a later read of the same key fails,
   * so a failed background refresh does not replace live figures with an error.
   * The kept body is marked `stale` until a read succeeds again. The error shows
   * only when there is nothing to show.
   * @default false
   */
  keepDataOnError?: boolean
}

/**
 * A query's state as a {@link QueryView}. An error becomes one operator-facing
 * line ({@link describeRequestError} for `url`), even when an earlier body is
 * still cached, unless `keepDataOnError` asks to keep that body, which then
 * comes back ready and marked `stale`; placeholder data (`placeholderData`)
 * counts as ready and is marked `stale` too, so the last body stays on screen
 * while the next one loads.
 *
 * @example
 * ```ts
 * const query = useQuery({ queryKey: ['status', url], queryFn: () => fetchStatus(url) })
 * return toQueryView(query, url, { unreachableHint: 'Start the stack with `mdk run`.' })
 * ```
 *
 * @category data
 */
export const toQueryView = <T>(
  query: Pick<UseQueryResult<T>, 'data' | 'error' | 'isError' | 'isPending'> &
    Partial<Pick<UseQueryResult<T>, 'isPlaceholderData'>>,
  url: string,
  { keepDataOnError = false, ...describeOptions }: ToQueryViewOptions = {},
): QueryView<T> => {
  const keepsData = keepDataOnError && query.data !== undefined
  if (query.isError && !keepsData) {
    return { status: 'error', message: describeRequestError(query.error, url, describeOptions) }
  }
  if (query.isPending) return { status: 'loading' }
  if (query.isPlaceholderData || query.isError) {
    return { status: 'ready', data: query.data as T, stale: true }
  }
  return { status: 'ready', data: query.data as T }
}
