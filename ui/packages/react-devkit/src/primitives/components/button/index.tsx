import { Slot } from '@radix-ui/react-slot'
import {
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  cloneElement,
  forwardRef,
  type ForwardedRef,
  isValidElement,
  type JSX,
  type ReactElement,
  type ReactNode,
  type RefAttributes,
  type SyntheticEvent,
} from 'react'
import type { ButtonIconPosition, ButtonVariant, ComponentSize } from '../../types'
import { cn } from '../../utils'
import { Spinner } from '../spinner'

/**
 * Props for {@link Button}. Extends all native `<button>` attributes.
 */
export type ButtonProps = Partial<
  {
    /**
     * Show a spinner instead of the content and disable the button.
     * @default false
     */
    loading: boolean
    /**
     * Make the button stretch to fill its container.
     * @default false
     */
    fullWidth: boolean
    /** Icon node rendered alongside `children`. */
    icon: ReactNode
    /**
     * Visual variant (e.g. `primary`, `secondary`, `ghost`).
     * @default "secondary"
     */
    variant: ButtonVariant
    /** Class names applied to the inner content wrapper. */
    contentClassName: string
    /**
     * Icon placement relative to children.
     * @default "left"
     */
    iconPosition: ButtonIconPosition
    /** Size token (`sm`, `md`, `lg`). */
    size: ComponentSize
    /**
     * Render the one child element (e.g. a router `Link` or an `<a>`) as the
     * button, with the button's classes and content, instead of a `<button>`:
     * a button that opens a page then is a real link, so middle-click and
     * "open in new tab" work. `ref` and handlers are then typed for the link.
     * `type` doesn't apply; `disabled` or `loading` marks it `aria-disabled`,
     * takes it out of the tab order, and blocks its clicks (Enter included);
     * `loading` shows the content (a link has no spinner state).
     * @default false
     */
    asChild: boolean
    // Key native props re-declared so they surface in the generated docs (types
    // reuse React's via indexed access — cannot drift).
    /**
     * Disable the button
     * @default false
     */
    disabled: ButtonHTMLAttributes<HTMLButtonElement>['disabled']
    /**
     * Native button type
     * @default "button"
     */
    type: ButtonHTMLAttributes<HTMLButtonElement>['type']
  } & ButtonHTMLAttributes<HTMLButtonElement>
>

/**
 * Props for {@link Button} with `asChild`: the button's own props, plus the child link's attributes rather than a
 * `<button>`'s, so `ref` is an `HTMLAnchorElement` and handlers receive anchor events.
 */
type ButtonAsChildProps = Omit<
  ButtonProps,
  keyof ButtonHTMLAttributes<HTMLButtonElement> | 'asChild'
> &
  AnchorHTMLAttributes<HTMLAnchorElement> & {
    asChild: true
    disabled?: boolean
  }

type ButtonComponent = {
  (props: ButtonAsChildProps & RefAttributes<HTMLAnchorElement>): JSX.Element
  (props: ButtonProps & RefAttributes<HTMLButtonElement>): JSX.Element
  displayName?: string
}

// An inactive link must not open: `pointer-events: none` stops the mouse, but not Enter on a link that already has
// focus. Enter fires a click on a link, so blocking clicks covers both. It runs in the capture phase because Slot
// calls the child's own onClick (a router Link navigates there) before any handler set on the Slot.
const blockActivation = (event: SyntheticEvent): void => {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Primary action button. Supports loading state with spinner, icon placement,
 * variants, sizes, and full-width layout. Forwards refs and all native button
 * attributes.
 *
 * @category actions
 * @domain generic
 * @tier agent-ready
 *
 * @example
 * ```tsx
 * <Button variant="primary" onClick={handleSave}>Save</Button>
 * <Button variant="secondary" icon={<TrashIcon />}>Delete</Button>
 * <Button loading>Submitting…</Button>
 * <Button asChild variant="secondary"><Link to="../costs">Set Monthly Cost</Link></Button>
 * ```
 */
const Button = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  (
    {
      icon,
      disabled,
      children,
      className,
      fullWidth,
      size,
      type = 'button',
      loading = false,
      contentClassName,
      variant = 'secondary',
      iconPosition = 'left',
      asChild = false,
      ...props
    },
    ref,
  ) => {
    const leftIcon = icon && iconPosition === 'left'
    const rightIcon = icon && iconPosition === 'right'

    const buttonClasses = cn(
      'mdk-button',
      `mdk-button--variant-${variant}`,
      size && `mdk-button--size-${size}`,
      fullWidth && 'mdk-button--full-width',
      loading && 'mdk-button--loading',
      className,
    )

    const contentClasses = cn(
      'mdk-button__content',
      `mdk-button__content--${variant}`,
      contentClassName,
    )

    const content = (inner: ReactNode) => (
      <span className={contentClasses}>
        {leftIcon && <span className="mdk-button__icon">{icon}</span>}
        {inner && <span className="mdk-button__children">{inner}</span>}
        {rightIcon && <span className="mdk-button__icon">{icon}</span>}
      </span>
    )

    if (asChild && isValidElement(children)) {
      const child = children as ReactElement<{ children?: ReactNode }>
      const inactive = disabled || loading
      return (
        <Slot
          ref={ref}
          data-variant={variant}
          className={buttonClasses}
          aria-disabled={inactive || undefined}
          aria-busy={loading || undefined}
          tabIndex={inactive ? -1 : undefined}
          {...(props as Record<string, unknown>)}
          onClickCapture={inactive ? blockActivation : props.onClickCapture}
        >
          {cloneElement(child, undefined, content(child.props.children))}
        </Slot>
      )
    }

    return (
      <button
        ref={ref as ForwardedRef<HTMLButtonElement>}
        type={type}
        data-variant={variant}
        className={buttonClasses}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading ? (
          <span className="mdk-button__loading" aria-hidden="true">
            <Spinner size="sm" type="circle" />
          </span>
        ) : (
          content(children)
        )}
      </button>
    )
  },
) as ButtonComponent

Button.displayName = 'Button'

export { Button }
