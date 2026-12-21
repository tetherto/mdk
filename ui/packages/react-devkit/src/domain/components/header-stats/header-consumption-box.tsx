import { AlertTriangleIcon, cn, ConsumptionIcon, SimpleTooltip } from '@primitives'
import type { JSX, ReactNode } from 'react'
import type { HeaderConsumptionLevel } from './header-stat-values'

const fmt = (value: number | undefined, fractionDigits = 3): string =>
  typeof value === 'number'
    ? value.toLocaleString('en-US', {
        maximumFractionDigits: fractionDigits,
        minimumFractionDigits: fractionDigits,
      })
    : '—'

export type HeaderConsumptionBoxProps = {
  /** Icon shown next to the stat */
  icon?: ReactNode
  /** Current site-level power consumption, in megawatts. */
  valueMw?: number
  /**
   * Unit label — defaults to `MW`.
   * @default MW
   */
  unit?: string
  /**
   * The band the reading falls in. The title and value take the band's color
   * and flash in `critical`. Use `consumptionLevelOf` to work it out from the
   * site's power bands.
   * @default normal
   */
  level?: HeaderConsumptionLevel
  /**
   * A consumption alert. When set, a flashing red warning icon replaces the stat
   * icon and shows this text on hover or keyboard focus.
   */
  alert?: ReactNode
  /** Additional class names */
  className?: string
}

/**
 * Consumption cell for the dashboard's header strip: the title over the
 * `8.430 MW` reading. Colored by the reading's band (see `level`), and
 * flagged with a warning icon when there is a consumption alert.
 *
 * @category dashboard
 * @kernelCapability power-monitoring
 * @domain mining-operations
 * @tier agent-ready
 */
export const HeaderConsumptionBox = ({
  icon,
  valueMw,
  unit = 'MW',
  level = 'normal',
  alert,
  className,
}: HeaderConsumptionBoxProps): JSX.Element => {
  return (
    <div
      className={cn(
        'mdk-header-stat-box',
        'mdk-header-stat-box--consumption',
        `mdk-header-stat-box--level-${level}`,
        className,
      )}
      data-level={level}
    >
      <span className="mdk-header-stat-box__heading">
        {alert ? (
          <SimpleTooltip content={alert}>
            <span
              className="mdk-header-stat-box__icon mdk-header-stat-box__icon--alert"
              tabIndex={0}
            >
              <AlertTriangleIcon />
            </span>
          </SimpleTooltip>
        ) : (
          <span className="mdk-header-stat-box__icon">{icon ?? <ConsumptionIcon />}</span>
        )}
        <span className="mdk-header-stat-box__label">Consumption</span>
      </span>
      <span className="mdk-header-stat-box__reading">
        <span className="mdk-header-stat-box__value">{fmt(valueMw)}</span>
        <span className="mdk-header-stat-box__unit">{unit}</span>
      </span>
    </div>
  )
}

HeaderConsumptionBox.displayName = 'HeaderConsumptionBox'
