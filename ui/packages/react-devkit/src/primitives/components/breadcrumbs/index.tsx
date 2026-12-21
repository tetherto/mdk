import { forwardRef, type ReactElement, type ReactNode } from 'react'
import { cn } from '../../utils'

export type BreadcrumbItem = {
  /** Text shown for the crumb */
  label: string
  /** Renders the crumb as a link; takes precedence over `onClick` */
  href?: string
  /** Renders the crumb as a button when `href` is absent; with neither, the crumb is plain text */
  onClick?: VoidFunction
}

export type BreadcrumbsProps = {
  /** Ordered trail; the last item is rendered as current */
  items: BreadcrumbItem[]
  /**
   * Show a leading "Back" button
   * @default false
   */
  showBack?: boolean
  /**
   * Label for the back button
   * @default "Back"
   */
  backLabel?: string
  /** Root class names */
  className?: string
  /** Class names applied to each item */
  itemClassName?: string
  /** Class names applied to the back button */
  backClassName?: string
  /** Callback fired when the back button is clicked */
  onBackClick?: VoidFunction
  /**
   * Custom separator between items
   * @default "/"
   */
  separator?: ReactNode
}

const renderBreadcrumbItem = (
  item: BreadcrumbItem,
  isLast: boolean,
  itemClassName?: string,
): ReactElement => {
  const ariaCurrent = isLast ? 'page' : undefined

  // Use anchor if `href` is provided
  if (item.href) {
    return (
      <a
        href={item.href}
        className={cn('mdk-breadcrumbs__link', itemClassName)}
        aria-current={ariaCurrent}
      >
        {item.label}
      </a>
    )
  }

  // Button with onClick
  if (item.onClick) {
    return (
      <button
        onClick={item.onClick}
        className={cn('mdk-breadcrumbs__link', 'mdk-breadcrumbs__link--button', itemClassName)}
        type="button"
        aria-current={ariaCurrent}
      >
        {item.label}
      </button>
    )
  }

  // Plain text
  return (
    <span
      className={cn('mdk-breadcrumbs__link', 'mdk-breadcrumbs__link--current', itemClassName)}
      aria-current="page"
    >
      {item.label}
    </span>
  )
}

/**
 * Hierarchical navigation trail that renders the path of pages leading to the
 * current view. Each item can be a link (`href` or `onClick`) or plain text;
 * the last item is rendered as the current page. Pass `showBack` to prepend a
 * "back" affordance for mobile/touch layouts. The separator between items is
 * customizable via `separator` (defaults to `/`).
 *
 * @category navigation
 * @domain generic
 * @tier agent-ready
 */
export const Breadcrumbs = forwardRef<HTMLElement, BreadcrumbsProps>(
  (
    {
      items,
      separator = '/',
      showBack = false,
      backLabel = 'Back',
      onBackClick,
      className,
      itemClassName,
      backClassName,
    },
    ref,
  ) => {
    return (
      <nav ref={ref} className={cn('mdk-breadcrumbs', className)} aria-label="Breadcrumb">
        {showBack && (
          <button
            onClick={onBackClick}
            className={cn('mdk-breadcrumbs__back', backClassName)}
            type="button"
          >
            <svg
              className="mdk-breadcrumbs__back-icon"
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>{backLabel}</span>
          </button>
        )}

        <ol className="mdk-breadcrumbs__list">
          {items.map((item, index) => {
            const isLast = index === items.length - 1

            return (
              <li key={index} className="mdk-breadcrumbs__item">
                {renderBreadcrumbItem(item, isLast, itemClassName)}

                {!isLast && (
                  <span className="mdk-breadcrumbs__separator" aria-hidden="true">
                    {separator}
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      </nav>
    )
  },
)
Breadcrumbs.displayName = 'Breadcrumbs'
