import { useMemo } from 'react'

import type { QueryView } from '../utils/query-view'

/**
 * `view` with its data passed through `map`, once per response: `map` runs again
 * only when the data or `map` itself changes, and the view returned keeps its
 * identity until then. Loading, error and the `stale` mark pass through as they are.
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
  const stale = view.status === 'ready' && view.stale === true

  // Mapped apart from the view, so the `stale` mark coming or going does not run `map` again.
  const mapped = useMemo(() => (ready ? map(data as T) : undefined), [ready, data, map])

  return useMemo((): QueryView<U> => {
    if (message !== undefined) return { status: 'error', message }
    if (!ready) return { status: 'loading' }
    if (stale) return { status: 'ready', data: mapped as U, stale }
    return { status: 'ready', data: mapped as U }
  }, [ready, stale, mapped, message])
}
