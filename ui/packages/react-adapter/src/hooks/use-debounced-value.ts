import { useEffect, useState } from 'react'

/**
 * `value` once it has stopped changing for `delayMs`: the first render gives
 * it as it is, and each change after that arrives `delayMs` after the last one.
 * For a search box that should ask the backend when the operator pauses, not
 * on every key.
 *
 * @example
 * ```ts
 * const [search, setSearch] = useState('')
 * const debounced = useDebouncedValue(search, 300)
 * const miners = useMiners({ search: debounced })
 * ```
 *
 * @category utility
 */
export const useDebouncedValue = <Value>(value: Value, delayMs: number): Value => {
  // Both wrapped in a function: React would call a `value` that is itself a
  // function, as an initializer here and as an updater below.
  const [debounced, setDebounced] = useState(() => value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(() => value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}
