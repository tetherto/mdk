import { cn, NotificationBellIcon, SimpleTooltip } from '@primitives'
import type { JSX, MouseEvent } from 'react'
import './header-actions.scss'

/** Severity buckets surfaced by the bell's grid, highest → lowest. */
export type AlarmSeverity = 'critical' | 'high' | 'medium' | 'warning'

export type AlarmsBellButtonCounts = {
  /** Critical alarm count (red, top left). Blinks while above 0. */
  critical?: number
  /** High alarm count (orange, top right). */
  high?: number
  /** Medium alarm count (amber, bottom left). */
  medium?: number
  /** Warning count (yellow, bottom right). */
  warning?: number
}

export type AlarmsBellButtonProps = {
  /**
   * Severity-bucketed alarm counts for the 2×2 grid. Give any of them and all
   * four cells show, a missing one as `0`; give none and the grid is dropped,
   * unless `loading` is set.
   * @default {}
   */
  counts?: AlarmsBellButtonCounts
  /** Counts are being fetched: every cell shows `-` instead of a stale number. */
  loading?: boolean
  /** Click handler — typically opens an alerts panel or routes to /alerts. */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  /**
   * Click handler for an individual severity count. When provided, each cell
   * becomes its own button so an operator can jump straight to the alerts
   * page filtered by that severity (e.g. `/alerts?severity=critical`). When
   * omitted, the counts render as plain (non-interactive) text.
   */
  onSeverityClick?: (severity: AlarmSeverity, event: MouseEvent<HTMLButtonElement>) => void
  /**
   * Accessible label. Defaults to "Active alarms".
   * @default "Active alarms"
   */
  label?: string
  /** Additional class names */
  className?: string
}

/** Grid order, row by row: critical, high / medium, warning. */
const SEVERITY_ORDER: AlarmSeverity[] = ['critical', 'high', 'medium', 'warning']

const cellText = (value: number | undefined, loading: boolean): string => {
  if (loading) return '-'
  return (value ?? 0).toLocaleString('en-US')
}

/**
 * Top-bar bell button with a 2×2 severity grid on its left:
 * critical and high on top, medium and warning below, each on a tint of its
 * color. Counts are caller-provided so the button stays domain-agnostic;
 * derive them from whatever alerts route your app serves. The critical count
 * blinks while it is above 0.
 *
 * `onClick` fires for the bell itself; pass `onSeverityClick` to make each
 * count its own button (severity-filtered deep-link). The two are independent
 * — clicking a severity does not also fire `onClick`.
 *
 * @category dashboard
 * @kernelCapability alerting
 * @domain mining-operations
 * @tier agent-ready
 */
export const AlarmsBellButton = ({
  counts = {},
  loading = false,
  onClick,
  onSeverityClick,
  label = 'Active alarms',
  className,
}: AlarmsBellButtonProps): JSX.Element => {
  const showGrid = loading || SEVERITY_ORDER.some((severity) => counts[severity] !== undefined)

  return (
    <div className={cn('mdk-alarms-bell-button-group', className)}>
      {showGrid ? (
        <span
          className="mdk-alarms-bell-button__badge"
          aria-hidden={onSeverityClick ? undefined : true}
        >
          {SEVERITY_ORDER.map((severity) => {
            const value = counts[severity]
            const rowClassName = cn(
              'mdk-alarms-bell-button__badge-row',
              `mdk-alarms-bell-button__badge-row--${severity}`,
              severity === 'critical' &&
                !loading &&
                (value ?? 0) > 0 &&
                'mdk-alarms-bell-button__badge-row--blink',
              onSeverityClick && 'mdk-alarms-bell-button__badge-row--interactive',
            )
            const text = cellText(value, loading)
            return (
              <SimpleTooltip key={severity} content={loading ? severity : `${severity}: ${text}`}>
                {onSeverityClick ? (
                  <button
                    type="button"
                    aria-label={`${severity} alarms`}
                    className={rowClassName}
                    onClick={(event) => {
                      event.stopPropagation()
                      onSeverityClick(severity, event)
                    }}
                  >
                    {text}
                  </button>
                ) : (
                  <span className={rowClassName}>{text}</span>
                )}
              </SimpleTooltip>
            )
          })}
        </span>
      ) : null}
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className={cn('mdk-header-action-button', 'mdk-alarms-bell-button')}
      >
        <span className="mdk-header-action-button__icon">
          <NotificationBellIcon />
        </span>
      </button>
    </div>
  )
}

AlarmsBellButton.displayName = 'AlarmsBellButton'
