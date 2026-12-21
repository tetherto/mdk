import { cn, EfficiencyIcon } from '@primitives'
import type { JSX, ReactNode } from 'react'

const fmt = (value: number | undefined, fractionDigits = 2): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('en-US', {
        maximumFractionDigits: fractionDigits,
        minimumFractionDigits: fractionDigits,
      })
    : '—'

export type HeaderEfficiencyBoxProps = {
  /** Icon shown next to the stat */
  icon?: ReactNode
  /** Efficiency in watts per TH/s. Leave it unset when there is no hashrate to divide by. */
  valueWthS?: number
  /**
   * Unit label — defaults to `W/TH/s`.
   * @default W/TH/s
   */
  unit?: string
  /** Additional class names */
  className?: string
}

/**
 * Efficiency cell for the dashboard's header strip: the title over the
 * W/TH/s reading derived from `power_w / hashrate_th`. A missing or
 * non-finite value shows `—`.
 *
 * @category dashboard
 * @kernelCapability efficiency-monitoring
 * @domain mining-operations
 * @tier agent-ready
 */
export const HeaderEfficiencyBox = ({
  icon,
  valueWthS,
  unit = 'W/TH/s',
  className,
}: HeaderEfficiencyBoxProps): JSX.Element => (
  <div className={cn('mdk-header-stat-box', 'mdk-header-stat-box--efficiency', className)}>
    <span className="mdk-header-stat-box__heading">
      <span className="mdk-header-stat-box__icon">{icon ?? <EfficiencyIcon />}</span>
      <span className="mdk-header-stat-box__label">Efficiency</span>
    </span>
    <span className="mdk-header-stat-box__reading">
      <span className="mdk-header-stat-box__value">{fmt(valueWthS)}</span>
      <span className="mdk-header-stat-box__unit">{unit}</span>
    </span>
  </div>
)

HeaderEfficiencyBox.displayName = 'HeaderEfficiencyBox'
