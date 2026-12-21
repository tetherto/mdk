import { cn, MinersStatIcon, SimpleTooltip } from '@primitives'
import type { JSX, ReactNode } from 'react'
import { WEBAPP_SHORT_NAME } from '../../constants'
import { HEADER_STAT_TOOLTIPS } from './header-stat-tooltips'

const fmt = (value: number | undefined): string =>
  typeof value === 'number' ? value.toLocaleString('en-US') : '—'

export type HeaderMinersBoxProps = {
  /** Icon shown next to the "Miners" label. Caller-provided so the package stays icon-agnostic. */
  icon?: ReactNode
  /** Miners the site can hold (denominator of the `1,241 / 1,280` ratio), e.g. container capacity. */
  total?: number
  /** Miners online, including those with only minor errors (green, and the ratio's numerator). */
  online?: number
  /** Miners with major errors (orange). */
  error?: number
  /** Miners offline or asleep (red). */
  offline?: number
  /** Optional app-side meta line — total miners reporting to the app. */
  appTotal?: number
  /** Optional pool-side meta — total workers as reported by upstream pools. */
  poolTotal?: number
  /** Optional pool-side count of workers the pool sees as active (green). */
  poolOnline?: number
  /**
   * Optional pool-side count of workers the pool sees as inactive (red). When the pool
   * reports only its total and active counts, work it out with `poolInactiveOf`.
   */
  poolMismatch?: number
  /**
   * Whether to render the pool counts on the second row. Defaults to `true` only when one
   * of `poolTotal` / `poolOnline` / `poolMismatch` is passed, so a site with no upstream
   * pool shows no empty `Pool (—) — —`. Pass it explicitly to hold the counts' space while
   * they load, or to drop them despite having a pool. The row's `online / total` ratio is
   * app-side and always rendered.
   */
  showPool?: boolean
  /**
   * Label for the app-side row
   * @default WEBAPP_SHORT_NAME ("APP")
   */
  appLabel?: string
  /** Additional class names */
  className?: string
}

/**
 * Miner-count cell for the dashboard's header strip, laid out as a 3×2 grid so
 * both rows line up: the title, the app-side `APP (n)` label and its
 * `online / error / offline` counts on top; the `online / total` ratio and the
 * pool's `Pool (n)` label with its active / inactive counts below. Every count but
 * `APP (n)` explains itself on hover or keyboard focus. Numbers fall back to `—` when undefined, and the
 * pool counts are dropped entirely when the site has no pool (see `showPool`).
 *
 * @category dashboard
 * @kernelCapability site-overview
 * @domain mining-operations
 * @tier agent-ready
 */
export const HeaderMinersBox = ({
  icon,
  total,
  online,
  error,
  offline,
  appTotal,
  poolTotal,
  poolOnline,
  poolMismatch,
  appLabel = WEBAPP_SHORT_NAME,
  showPool,
  className,
}: HeaderMinersBoxProps): JSX.Element => {
  const renderPool =
    showPool ?? (poolTotal !== undefined || poolOnline !== undefined || poolMismatch !== undefined)

  return (
    <div className={cn('mdk-header-stat-box', 'mdk-header-stat-box--miners', className)}>
      <span className="mdk-header-stat-box__heading">
        <span className="mdk-header-stat-box__icon">{icon ?? <MinersStatIcon />}</span>
        <span className="mdk-header-stat-box__label">Miners</span>
      </span>
      <span className="mdk-header-stat-box__muted">
        {appLabel} ({fmt(appTotal)})
      </span>
      <span className="mdk-header-stat-box__counts">
        <SimpleTooltip content={HEADER_STAT_TOOLTIPS.online}>
          <span className="mdk-header-stat-box__success" tabIndex={0}>
            {fmt(online)}
          </span>
        </SimpleTooltip>
        <SimpleTooltip content={HEADER_STAT_TOOLTIPS.error}>
          <span className="mdk-header-stat-box__warning" tabIndex={0}>
            {fmt(error)}
          </span>
        </SimpleTooltip>
        <SimpleTooltip content={HEADER_STAT_TOOLTIPS.offline}>
          <span className="mdk-header-stat-box__danger" tabIndex={0}>
            {fmt(offline)}
          </span>
        </SimpleTooltip>
      </span>
      <SimpleTooltip content={HEADER_STAT_TOOLTIPS.ratio}>
        <span className="mdk-header-stat-box__ratio" tabIndex={0}>
          <span className="mdk-header-stat-box__ratio-value">{fmt(online)}</span>
          <span className="mdk-header-stat-box__ratio-total">/ {fmt(total)}</span>
        </span>
      </SimpleTooltip>
      {renderPool && (
        <>
          <SimpleTooltip content={HEADER_STAT_TOOLTIPS.poolMiners}>
            <span className="mdk-header-stat-box__muted" tabIndex={0}>
              Pool ({fmt(poolTotal)})
            </span>
          </SimpleTooltip>
          <span className="mdk-header-stat-box__counts mdk-header-stat-box__counts--spread">
            <SimpleTooltip content={HEADER_STAT_TOOLTIPS.poolOnline}>
              <span className="mdk-header-stat-box__success" tabIndex={0}>
                {fmt(poolOnline)}
              </span>
            </SimpleTooltip>
            <SimpleTooltip content={HEADER_STAT_TOOLTIPS.poolInactive}>
              <span className="mdk-header-stat-box__danger" tabIndex={0}>
                {fmt(poolMismatch)}
              </span>
            </SimpleTooltip>
          </span>
        </>
      )}
    </div>
  )
}

HeaderMinersBox.displayName = 'HeaderMinersBox'
