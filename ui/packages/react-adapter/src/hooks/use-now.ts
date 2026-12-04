import { useEffect, useState } from 'react'

const MINUTE = 60_000

export type UseNowOptions = {
  /** How often the value moves on, in ms. @default 60_000 (a minute) */
  every?: number
  /**
   * How `Date.now()` is rounded to a multiple of `every`: `ceil` (the default) so a window
   * ending "now" takes in the current minute, `floor` for the last whole step, `none` for
   * the exact time.
   * @default 'ceil'
   */
  align?: 'ceil' | 'floor' | 'none'
}

const read = (every: number, align: NonNullable<UseNowOptions['align']>): number => {
  const now = Date.now()
  if (align === 'ceil') return Math.ceil(now / every) * every
  if (align === 'floor') return Math.floor(now / every) * every
  return now
}

/**
 * Now, as a number of ms, updated on each multiple of `every` (on the minute by default),
 * so a window that rolls with the clock re-renders once per step rather than every frame.
 *
 * @example
 * ```ts
 * const now = useNow() // rounded up to the minute, moves on each minute
 * const range = periodRange(period, timezone, now)
 * ```
 *
 * @category utility
 */
export const useNow = ({ every = MINUTE, align = 'ceil' }: UseNowOptions = {}): number => {
  const [now, setNow] = useState(() => read(every, align))

  useEffect(() => {
    setNow(read(every, align))
    let timer: ReturnType<typeof setTimeout>
    // Wake on the next multiple of `every`, then on each one after it, so the value moves
    // when the clock crosses a step instead of up to a step late
    const schedule = (): void => {
      const wait = every - (Date.now() % every)
      timer = setTimeout(() => {
        setNow(read(every, align))
        schedule()
      }, wait)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [every, align])

  return now
}
