import { forwardRef, type ReactNode } from 'react'

import { cn } from '../../utils'

export type ControlGroupProps = {
  /** Names the controls, small and above them, e.g. "Period"; also the group's accessible name */
  label: string
  /** The controls, laid out in a row */
  children: ReactNode
  /** Additional class for the root element */
  className?: string
}

/**
 * One labelled set of controls in a toolbar: a small label over a row of controls (a select,
 * a toggle, a date picker). `PeriodControl` lays out its Period and Buckets with it, so a
 * page's own filters beside them read the same.
 *
 * @example
 * ```tsx
 * <ControlGroup label="Miner type">
 *   <Select value={model} onValueChange={setModel}>…</Select>
 * </ControlGroup>
 * ```
 *
 * @category forms
 * @domain generic
 * @tier advanced
 */
export const ControlGroup = forwardRef<HTMLDivElement, ControlGroupProps>(
  ({ label, children, className }, ref) => (
    <div ref={ref} className={cn('mdk-control-group', className)} role="group" aria-label={label}>
      <span className="mdk-control-group__label">{label}</span>
      <div className="mdk-control-group__row">{children}</div>
    </div>
  ),
)
ControlGroup.displayName = 'ControlGroup'
