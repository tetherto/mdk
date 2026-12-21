import { useCallback } from 'react'

import type { SearchParamsState } from './use-period'

export type UseSearchParamOptionArgs<Option extends string> = {
  /** The query parameter that keeps the choice, e.g. `tab`. */
  param: string
  /** Every value the parameter may take. */
  options: readonly Option[]
  /** The choice when the URL names none, or one that is not in `options`. It is left out of the URL. */
  defaultOption: Option
}

/**
 * One choice out of a fixed set, kept in the URL (`?tab=miners`) so a reload or
 * a shared link opens it again: the open tab, a view mode, a sort. Choosing
 * replaces the history entry instead of adding one, so Back leaves the page
 * rather than stepping through its tabs, and the other parameters are kept.
 *
 * The setter takes any string, so it can be handed to a `Tabs` or `Select`
 * `onValueChange`, and ignores one that is not an option. It keeps its
 * identity for as long as `options` does, so declare the options once outside
 * the component: an array written inline is a new one on every render.
 *
 * @example
 * ```tsx
 * const TABS = ['racks', 'miners'] as const
 *
 * const ContainerTabs = () => {
 *   const [tab, setTab] = useSearchParamOption(useSearchParams(), {
 *     param: 'tab',
 *     options: TABS,
 *     defaultOption: 'racks',
 *   })
 *   return <Tabs value={tab} onValueChange={setTab}>...</Tabs>
 * }
 * ```
 *
 * @category utility
 */
export const useSearchParamOption = <Option extends string>(
  [params, setParams]: SearchParamsState,
  { param, options, defaultOption }: UseSearchParamOptionArgs<Option>,
): [option: Option, setOption: (next: string) => void] => {
  const value = params.get(param)
  const option = options.find((candidate) => candidate === value) ?? defaultOption

  const setOption = useCallback(
    (next: string) => {
      if (!options.some((candidate) => candidate === next)) return
      setParams(
        (current) => {
          const updated = new URLSearchParams(current)
          if (next === defaultOption) updated.delete(param)
          else updated.set(param, next)
          return updated
        },
        { replace: true },
      )
    },
    [setParams, options, defaultOption, param],
  )

  return [option, setOption]
}
