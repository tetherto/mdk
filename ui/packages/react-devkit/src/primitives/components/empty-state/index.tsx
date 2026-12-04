import { ArchiveIcon, CircleIcon } from '@radix-ui/react-icons'

import { cn, hasContent } from '../../utils'

import type { ComponentSize } from '../../types'
import { forwardRef, type ReactNode } from 'react'

export type EmptyStateSize = ComponentSize
export type EmptyStateImage = 'default' | 'simple' | ReactNode

const ICON_SIZE: Record<EmptyStateSize, string> = {
  sm: '32',
  md: '48',
  lg: '64',
}

/** The built-in icons' size beside an inline message */
const INLINE_ICON_SIZE = '14'

export type EmptyStateLayout = 'block' | 'inline'

export type EmptyStateProps = {
  /**
   * Description text or ReactNode displayed below the image
   */
  description: ReactNode
  /**
   * Image to display. Use "default" for the standard illustration,
   * "simple" for a minimal icon, or pass a custom ReactNode.
   * @default "default"
   */
  image?: EmptyStateImage
  /**
   * Size variant controlling spacing and icon dimensions
   * @default "md"
   */
  size?: EmptyStateSize
  /**
   * What to do about it, e.g. a link to where a source is set up: shown under the
   * description
   */
  action?: ReactNode
  /**
   * `block` centres the image over the description, to fill a panel or chart; `inline`
   * puts a small image beside the description and the action under them, aligned left,
   * for a tile or a line of text
   * @default "block"
   */
  layout?: EmptyStateLayout
  /**
   * Additional CSS class name
   */
  className?: string
}

/**
 * Empty state component for displaying placeholder content when no data is available.
 *
 * @example
 * ```tsx
 * <EmptyState description="No data available" />
 * <EmptyState description="No miners found" image="simple" size="sm" />
 * <EmptyState description={<span>Custom <strong>content</strong></span>} />
 * <EmptyState description="No pool wired" image={<PlugIcon />} action={<a href="#pool">Wire your pool</a>} />
 * <EmptyState description="No pool wired" image="simple" layout="inline" />
 * ```
 * @category feedback
 * @domain generic
 * @tier agent-ready
 */
const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(
  (
    { description, image = 'default', size = 'md', action, layout = 'block', className, ...props },
    ref,
  ) => {
    const iconDimension = layout === 'inline' ? INLINE_ICON_SIZE : ICON_SIZE[size]

    const renderImage = (): ReactNode => {
      if (image === 'default') {
        return <ArchiveIcon width={iconDimension} height={iconDimension} aria-hidden="true" />
      }
      if (image === 'simple') {
        return <CircleIcon width={iconDimension} height={iconDimension} aria-hidden="true" />
      }
      return image
    }

    return (
      <div
        ref={ref}
        className={cn(
          'mdk-empty-state',
          `mdk-empty-state--${size}`,
          layout === 'inline' && 'mdk-empty-state--inline',
          className,
        )}
        {...props}
      >
        <div className="mdk-empty-state__image">{renderImage()}</div>
        <div className="mdk-empty-state__description">{description}</div>
        {hasContent(action) && <div className="mdk-empty-state__action">{action}</div>}
      </div>
    )
  },
)
EmptyState.displayName = 'EmptyState'

export { EmptyState }
