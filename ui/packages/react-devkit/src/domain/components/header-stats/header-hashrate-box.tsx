import { cn, HashrateStatIcon, SimpleTooltip, UNITS } from '@primitives'
import type { JSX, ReactNode } from 'react'
import { WEBAPP_SHORT_NAME } from '../../constants'
import { HEADER_STAT_TOOLTIPS } from './header-stat-tooltips'

const fmt = (value: number | undefined, fractionDigits = 3): string =>
  typeof value === 'number'
    ? value.toLocaleString('en-US', {
        maximumFractionDigits: fractionDigits,
        minimumFractionDigits: fractionDigits,
      })
    : '—'

export type HeaderHashrateBoxProps = {
  /** Icon shown next to the stat */
  icon?: ReactNode
  /** App-side aggregate hashrate, in `unit` (PH/s unless set). */
  appPhs?: number
  /** Pool-side aggregate hashrate, in `poolUnit` (`unit` unless set). */
  poolPhs?: number
  /**
   * Whether to render the pool row. Defaults to `true` only when `poolPhs` is passed, so a
   * site with no upstream pool shows no empty `Pool —` row. Pass it explicitly to hold the
   * row's space while the pool number loads, or to drop the row despite having one.
   */
  showPool?: boolean
  /**
   * Unit of the app-side value. Use `scaleHashrate` to pick the unit that
   * reads best for a PH/s figure.
   * @default PH/s
   */
  unit?: string
  /**
   * Unit of the pool-side value, when it reads best in a different unit from
   * the app-side one (e.g. `103.000 TH/s` beside `354.106 PH/s`).
   * @default unit
   */
  poolUnit?: string
  /**
   * Decimal places shown for both values — defaults to `3`.
   * @default 3
   */
  fractionDigits?: number
  /**
   * Label for the app-side row
   * @default WEBAPP_SHORT_NAME ("APP")
   */
  appLabel?: string
  /** Additional class names */
  className?: string
}

/**
 * Hashrate cell for the dashboard's header strip: the title on the left, and
 * on the right the app-side and pool-side aggregate hashrate in a column, so
 * the two figures line up. Values fall back to `—` when undefined; the pool
 * row is dropped entirely when the site has no pool (see `showPool`).
 *
 * @category dashboard
 * @kernelCapability hashrate-monitoring
 * @domain mining-operations
 * @tier agent-ready
 */
export const HeaderHashrateBox = ({
  icon,
  appPhs,
  poolPhs,
  unit = UNITS.HASHRATE_PH_S,
  poolUnit = unit,
  fractionDigits = 3,
  appLabel = WEBAPP_SHORT_NAME,
  showPool,
  className,
}: HeaderHashrateBoxProps): JSX.Element => {
  const renderPool = showPool ?? poolPhs !== undefined

  return (
    <div className={cn('mdk-header-stat-box', 'mdk-header-stat-box--hashrate', className)}>
      <span className="mdk-header-stat-box__heading">
        <span className="mdk-header-stat-box__icon">{icon ?? <HashrateStatIcon />}</span>
        <span className="mdk-header-stat-box__label">Hashrate</span>
      </span>
      <span className="mdk-header-stat-box__readings">
        <span className="mdk-header-stat-box__muted">{appLabel}</span>
        <span className="mdk-header-stat-box__value">{fmt(appPhs, fractionDigits)}</span>
        <span className="mdk-header-stat-box__unit">{unit}</span>
        {renderPool && (
          <>
            <SimpleTooltip content={HEADER_STAT_TOOLTIPS.poolHashrate}>
              <span className="mdk-header-stat-box__muted" tabIndex={0}>
                Pool
              </span>
            </SimpleTooltip>
            <span className="mdk-header-stat-box__value">{fmt(poolPhs, fractionDigits)}</span>
            <span className="mdk-header-stat-box__unit">{poolUnit}</span>
          </>
        )}
      </span>
    </div>
  )
}

HeaderHashrateBox.displayName = 'HeaderHashrateBox'
