import { cn, CoreAlert, formatNumber, Indicator, SimpleTooltip, Spinner } from '@primitives'
import type { JSX } from 'react'
import {
  MINERS_ACTIVITY_ITEMS,
  MINERS_ACTIVITY_LABELS,
  MINERS_ACTIVITY_TOOLTIPS,
  MinersActivityIndicatorColors,
} from './miners-activity-chart.const'
import './miners-activity-chart.scss'

type MinersActivityData = {
  /** Total miner count; not rendered, since each tile reads its own status key (`offline`, `error`, `sleep`, `low`, `normal`, `high`, then `disconnected`, or `maintenance` with `withMaintenance`) and shows 0 when absent */
  total?: number
  [key: string]: number | undefined
}

type MinerActivityChartErrorProp = {
  /** Error payload; `message` becomes the error alert description when `isError` is set, else a generic retry hint */
  data?: { message?: string }
  [key: string]: unknown | null
}

/** Visual style for the per-status items. */
export type MinersActivityVariant = 'indicators' | 'tiles'

type MinersActivityChartProps = {
  /**
   * One count per status key (`offline`, `error`, `sleep`, `low`, `normal`, `high`, then `disconnected`, or `maintenance` with `withMaintenance`); a single snapshot, not a time series
   * @default {}
   */
  data: MinersActivityData
  /**
   * Use tall variant
   * @default false
   */
  large: boolean
  /**
   * Show loading state
   * @default false
   */
  isLoading: boolean
  /**
   * Show error state
   * @default false
   */
  isError: boolean
  /**
   * Error details to display
   * @default null
   */
  error: MinerActivityChartErrorProp | null
  /**
   * Show the status label above each count
   * @default true
   */
  showLabel: boolean
  /**
   * When `isError` is also set, render zero counts instead of the error alert
   * @default false
   */
  isDemoMode: boolean
  /**
   * `indicators` (default) renders colored dots; `tiles` renders tinted status tiles.
   * @default 'indicators'
   */
  variant: MinersActivityVariant
  /**
   * Show miners in maintenance in place of empty sockets (`disconnected`), for a view with no
   * socket data, such as miners grouped by mining unit
   * @default false
   */
  withMaintenance: boolean
}

/**
 * Per-status miner counts (online / offline / faulted / power-mode). Renders as
 * colored indicator dots (`indicators`) or tinted status tiles (`tiles`).
 *
 * @category widgets
 * @domain device-management
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const MinersActivityChart = ({
  data = {},
  large = false,
  isLoading = false,
  isError = false,
  error = null,
  showLabel = true,
  isDemoMode = false,
  variant = 'indicators',
  withMaintenance = false,
}: Partial<MinersActivityChartProps>) => {
  const itemsRoot = MINERS_ACTIVITY_ITEMS.EXTENDED
  const items = withMaintenance ? itemsRoot.WITH_MAINTENANCE : itemsRoot.WOUT_MAINTENANCE

  const displayData = isError && isDemoMode ? {} : data

  if (isError && !isDemoMode) {
    return (
      <CoreAlert
        type="error"
        title="Failed to load miner activity data"
        description={error?.data?.message || 'Please try refreshing the page'}
        showIcon
      />
    )
  }

  if (isLoading) {
    return (
      <Spinner
        type="circle"
        className={cn(
          'mdk-miners-activity-chart__spinner',
          large && 'mdk-miners-activity-chart__spinner--large',
        )}
      />
    )
  }

  const withTooltip = (value: string, node: JSX.Element): JSX.Element => {
    const tooltip = MINERS_ACTIVITY_TOOLTIPS[value as keyof typeof MINERS_ACTIVITY_TOOLTIPS]
    if (!tooltip) return node
    return (
      <SimpleTooltip key={value} content={tooltip} side="top">
        {node}
      </SimpleTooltip>
    )
  }

  const label = (value: string): string =>
    MINERS_ACTIVITY_LABELS[value as keyof typeof MINERS_ACTIVITY_LABELS] || value
  const count = (value: string): string =>
    formatNumber((displayData[value] as number | undefined) || 0)

  return (
    <div
      className={cn(
        'mdk-miners-activity-chart__root',
        variant === 'tiles' && 'mdk-miners-activity-chart__root--tiles',
      )}
    >
      {items.map((value) => {
        if (variant === 'tiles') {
          // The status modifier carries the tile's colour and tint (miners-activity-chart.scss);
          // a status with no rule of its own stays grey.
          const tile = (
            <div
              key={value}
              className={cn(
                'mdk-miners-activity-chart__tile',
                `mdk-miners-activity-chart__tile--${value}`,
                large && 'mdk-miners-activity-chart__tile--large',
              )}
            >
              {showLabel && (
                <span className="mdk-miners-activity-chart__tile-label">{label(value)}</span>
              )}
              <span className="mdk-miners-activity-chart__tile-value">{count(value)}</span>
            </div>
          )
          return withTooltip(value, tile)
        }

        const indicatorColor =
          MinersActivityIndicatorColors[value as keyof typeof MinersActivityIndicatorColors]
        const itemNode = (
          <Indicator
            key={value}
            color={indicatorColor}
            size={large ? 'lg' : 'sm'}
            vertical
            className={cn(
              'mdk-miners-activity-chart__item',
              large && 'mdk-miners-activity-chart__item--large',
            )}
          >
            {showLabel && (
              <span
                className={cn(
                  'mdk-miners-activity-chart__label',
                  large && 'mdk-miners-activity-chart__label--large',
                )}
              >
                {label(value)}
              </span>
            )}
            <span>{count(value)}</span>
          </Indicator>
        )
        return withTooltip(value, itemNode)
      })}
    </div>
  )
}
