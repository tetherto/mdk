import { useMemo } from 'react'

import type { QueryView } from '../utils/query-view'

/**
 * `view` with its data passed through `map`, once per response: `map` runs again
 * only when the data or `map` itself changes, and the view returned keeps its
 * identity until then. Loading and error pass through as they are.
 *
 * Keep `map` stable (defined at module level, or wrapped in `useCallback`), or it
 * runs on every render.
 *
 * @example
 * ```ts
 * const toRows = (body: ConsumptionBody): ConsumptionRow[] => body.days.map(toRow)
 *
 * export const useConsumptionRows = (): QueryView<ConsumptionRow[]> =>
 *   useMappedView(useConsumption(), toRows)
 * ```
 *
 * @category data
 */
export const useMappedView = <T, U>(view: QueryView<T>, map: (data: T) => U): QueryView<U> => {
  const data = view.status === 'ready' ? view.data : undefined
  const message = view.status === 'error' ? view.message : undefined
  const ready = view.status === 'ready'

  return useMemo((): QueryView<U> => {
    if (message !== undefined) return { status: 'error', message }
    if (!ready) return { status: 'loading' }
    return { status: 'ready', data: map(data as T) }
  }, [ready, data, message, map])
}
