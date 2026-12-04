import { forwardRef, type MouseEventHandler, useState } from 'react'
import { cn } from '../../utils'
import { CheckMarkIcon } from '../icons/check-mark-icon'
import { CloseIcon } from '../icons/close-icon'
import { ErrorCircleIcon } from '../icons/error-circle-icon'
import { InfoCircleIcon } from '../icons/info-circle-icon'
import { WarningTriangleIcon } from '../icons/warning-triangle-icon'

const icons: Record<AlertType, React.ReactNode> = {
  success: <CheckMarkIcon />,
  info: <InfoCircleIcon />,
  warning: <WarningTriangleIcon />,
  accent: <InfoCircleIcon />,
  error: <ErrorCircleIcon />,
}

export type AlertType = 'success' | 'info' | 'warning' | 'error' | 'accent'

export type AlertProps = {
  /**
   * Controls the color scheme and default icon. `accent` is the brand orange, for a banner
   * that draws the eye without meaning success, a warning or an error (a live data feed, say)
   * @default 'info'
   */
  type?: AlertType
  /**
   * ARIA role for the wrapper, which decides whether screen readers announce it.
   * `'alert'` is an assertive live region — it interrupts whatever the reader is saying.
   * Right for a message that appears in response to something the user just did, wrong for
   * a banner that is simply part of the page: that one is re-announced on every mount, so it
   * interrupts on every navigation. `'status'` announces politely; `'none'` renders no live
   * region at all (the attribute is omitted).
   * @default 'alert'
   */
  role?: 'alert' | 'status' | 'none'
  /** Main message */
  title?: React.ReactNode
  /** Secondary/detail content shown below the title */
  description?: React.ReactNode
  /**
   * Renders the type icon (or the `icon` override) before the content
   * @default false
   */
  showIcon?: boolean
  /** Custom icon (used when showIcon is true) */
  icon?: React.ReactNode
  /**
   * Icon width and height in px. Without it the icon is 16px, or 20px when there is a
   * `description`
   */
  iconSize?: number
  /**
   * Shows an ✕ button; clicking it hides the alert
   * @default false
   */
  closable?: boolean
  /** Called when close button is clicked */
  onClose?: React.MouseEventHandler<HTMLButtonElement>
  /**
   * Display as full-width banner (no border radius, no margin)
   * @default false
   */
  banner?: boolean
  /** Action element rendered to the right */
  action?: React.ReactNode
  /** Custom className */
  className?: string
  /** Custom styles */
  style?: React.CSSProperties
}

/**
 * Inline alert banner with type-based icon, optional description, dismissible
 * close button, and trailing action slot.
 *
 * Announced assertively by default, which suits a message that appears in
 * response to something the user just did. A banner that is simply part of the
 * page should pass `role` to say so — see the prop's docs.
 *
 * @category feedback
 *
 * @example
 * ```tsx
 * <Alert type="warning" title="Connection lost" showIcon closable />
 * ```
 * @domain generic
 * @tier agent-ready
 */
const Alert = forwardRef<HTMLDivElement, AlertProps>(
  (
    {
      type = 'info',
      role = 'alert',
      title,
      description,
      showIcon = false,
      icon,
      iconSize,
      closable = false,
      onClose,
      banner = false,
      action,
      className,
      style,
      ...props
    },
    ref,
  ) => {
    const [closed, setClosed] = useState(false)

    const handleClose: MouseEventHandler<HTMLButtonElement> = (e) => {
      setClosed(true)
      onClose?.(e)
    }

    if (closed) return null

    return (
      <div
        ref={ref}
        role={role === 'none' ? undefined : role}
        aria-live={role === 'none' ? undefined : role === 'status' ? 'polite' : 'assertive'}
        className={cn(
          'mdk-alert',
          `mdk-alert--${type}`,
          banner && 'mdk-alert--banner',
          description && 'mdk-alert--with-description',
          className,
        )}
        // oxlint-disable-next-line react/forbid-dom-props -- forwards the consumer's style prop
        style={style}
        {...props}
      >
        {showIcon && (
          <span
            className="mdk-alert__icon"
            // oxlint-disable-next-line react/forbid-dom-props -- iconSize is a runtime prop
            style={
              iconSize === undefined
                ? undefined
                : ({ '--mdk-alert-icon-size': `${iconSize}px` } as React.CSSProperties)
            }
          >
            {icon ?? icons[type]}
          </span>
        )}

        <div className="mdk-alert__content">
          {title && <div className="mdk-alert__title">{title}</div>}
          {description && <div className="mdk-alert__description">{description}</div>}
        </div>

        {action && <div className="mdk-alert__action">{action}</div>}

        {closable && (
          <button
            type="button"
            className="mdk-alert__close"
            onClick={handleClose}
            aria-label="close"
          >
            <CloseIcon />
          </button>
        )}
      </div>
    )
  },
)

Alert.displayName = 'Alert'

export { Alert }
