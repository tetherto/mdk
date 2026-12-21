import type { JSX } from 'react'

import { cn } from '../../utils'

export type ValueWithUnitProps = {
  /** The figure, already formatted */
  value: string
  /** The unit shown small and dimmed after the figure */
  unit?: string
  /** Custom className for the root element; set `color` on it to color the figure */
  className?: string
}

/**
 * A headline figure: the value large and bold with its unit small and dimmed beside it, on one
 * line. The value takes the text color of its parent.
 *
 * @example
 * ```tsx
 * <ValueWithUnit value="21.44" unit="W/TH/s" />
 * ```
 * @category display
 * @domain generic
 * @tier advanced
 */
export const ValueWithUnit = ({ value, unit, className }: ValueWithUnitProps): JSX.Element => (
  <span className={cn('mdk-value-with-unit', className)}>
    <span className="mdk-value-with-unit__value">{value}</span>
    {unit ? <span className="mdk-value-with-unit__unit">{unit}</span> : null}
  </span>
)
