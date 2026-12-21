import * as ToastPrimitives from '@radix-ui/react-toast'

import type { NotificationVariant } from '../../types'
import { cn } from '../../utils'
import { CloseIcon } from '../icons/close-icon'
import { ErrorCircleIcon } from '../icons/error-circle-icon'
import { InfoCircleIcon } from '../icons/info-circle-icon'
import { SuccessCircleIcon } from '../icons/success-circle-icon'
import { WarningTriangleIcon } from '../icons/warning-triangle-icon'
import { type ComponentPropsWithoutRef, forwardRef, type JSX, type ReactNode } from 'react'

// Coloured by the variant in styles.scss, through `currentColor`.
const TOAST_ICON_MAP: Record<ToastVariant, JSX.Element> = {
  success: <SuccessCircleIcon />,
  error: <ErrorCircleIcon />,
  warning: <WarningTriangleIcon />,
  info: <InfoCircleIcon />,
}

type ToastRootProps = ComponentPropsWithoutRef<typeof ToastPrimitives.Root>
type ToastProviderProps = ComponentPropsWithoutRef<typeof ToastPrimitives.Provider>
type ToastViewportProps = ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>

type ToastVariant = NotificationVariant
type ToastPosition =
  'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center' | 'bottom-center'

const TOAST_POSITIONS: ToastPosition[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]

type ToastProps = ToastRootProps & {
  // Key controlled-state props re-declared from the Radix root so they surface in
  // the generated docs (types reuse Radix's via indexed access — cannot drift).
  /** Controlled open state */
  open?: ToastRootProps['open']
  /** Open-state change handler */
  onOpenChange?: ToastRootProps['onOpenChange']
  /** Auto-dismiss after N ms */
  duration?: ToastRootProps['duration']
  /** Title shown at the top of the toast */
  title: string
  /** Body text */
  description?: string
  /**
   * Determines the icon and accent
   * @default "info"
   */
  variant?: ToastVariant
  /** Override the default variant icon */
  icon?: JSX.Element
}

/**
 * Single transient notification rendered inside the `<Toaster>` viewport.
 * Use `variant` to convey intent (`success`, `info`, `warning`,
 * `error`); `title` is required and `description` adds a body line. Most
 * apps trigger toasts imperatively with the `useNotification` hook (from
 * `@tetherto/mdk-react-devkit`) rather than mounting `<Toast>` directly.
 *
 * @category feedback
 * @domain generic
 * @tier agent-ready
 */
export const Toast = forwardRef<HTMLLIElement, ToastProps>(
  ({ title, description, variant = 'info', icon, className, ...props }, ref) => {
    const iconContent = icon ?? TOAST_ICON_MAP[variant]

    return (
      <ToastPrimitives.Root
        ref={ref}
        className={cn('mdk_toast', `mdk_toast--${variant}`, className)}
        {...props}
      >
        <div className="mdk_toast__header">
          <div className="mdk_toast__variant">{iconContent}</div>
          <div className="mdk_toast__header-content">
            <ToastPrimitives.Title className="mdk_toast__title">{title}</ToastPrimitives.Title>
            <ToastPrimitives.Close className="mdk_toast__close" aria-label="Close">
              <CloseIcon />
            </ToastPrimitives.Close>
          </div>
        </div>

        {description && (
          <div className="mdk_toast__body">
            <ToastPrimitives.Description className="mdk_toast__description">
              {description}
            </ToastPrimitives.Description>
          </div>
        )}
      </ToastPrimitives.Root>
    )
  },
)

Toast.displayName = 'Toast'

/**
 * Headless provider that hosts the toast state machine — wrap your app with this plus a `<Toaster>` viewport.
 *
 * @category feedback
 * @domain generic
 * @tier internal
 */
export const ToastProvider = (props: ToastProviderProps): JSX.Element => (
  <ToastPrimitives.Provider {...props} />
)

ToastProvider.displayName = 'ToastProvider'

type ToastViewportPropsExtended = ToastViewportProps & {
  position?: ToastPosition
}

/**
 * ToastViewport - Container for rendering toasts
 *
 * @example
 * ```tsx
 * <ToastProvider>
 *   <Toast title="Hello" />
 *   <ToastViewport position="bottom-right" />
 * </ToastProvider>
 * ```
 * @category feedback
 * @domain generic
 * @tier internal
 */
export const ToastViewport = ({
  className,
  position = 'top-left',
  ...props
}: ToastViewportPropsExtended): JSX.Element => (
  <ToastPrimitives.Viewport
    className={cn('mdk_toast__viewport', `mdk_toast__viewport--${position}`, className)}
    {...props}
  />
)

ToastViewport.displayName = 'ToastViewport'

/**
 * Toaster - A convenience wrapper that includes Provider and Viewport
 *
 * @example
 * ```tsx
 * <Toaster position="bottom-right">
 *   <Toast title="Success" description="Your changes were saved." variant="success" />
 * </Toaster>
 * ```
 */
type ToasterProps = ToastProviderProps & {
  /** The `<Toast>` elements to render */
  children: ReactNode
  /**
   * Where the viewport is anchored
   * @default "top-left"
   */
  position?: ToastPosition
}

/**
 * Provider + viewport that hosts the `<Toast>` elements you render as its
 * children. `useNotification` mounts its own `<Toaster>`, so you need this
 * only when you render `<Toast>` yourself. Visual stacking is controlled by CSS
 * tokens; `position` defaults to top-left.
 *
 * @category feedback
 * @domain generic
 * @tier agent-ready
 */
export const Toaster = ({
  children,
  position = 'top-left',
  ...props
}: ToasterProps): JSX.Element => (
  <ToastPrimitives.Provider {...props}>
    {children}
    <ToastPrimitives.Viewport
      className={cn('mdk_toast__viewport', `mdk_toast__viewport--${position}`)}
    />
  </ToastPrimitives.Provider>
)

Toaster.displayName = 'Toaster'

export { TOAST_POSITIONS }
export type { ToastPosition, ToastVariant }
