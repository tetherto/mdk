import {
  type ComponentPropsWithoutRef,
  type CSSProperties,
  forwardRef,
  type ReactNode,
} from 'react'
import { cn } from '../../utils'

const TAG_VARIANTS = ['dark', 'red', 'green', 'amber', 'blue'] as const

/** One of the tag's own colour variants */
export type TagVariant = (typeof TAG_VARIANTS)[number]

const isVariant = (color: string): color is TagVariant =>
  (TAG_VARIANTS as readonly string[]).includes(color)

export type TagProps = {
  /**
   * A colour variant, filled with white text; or any CSS colour (`#72f59e`,
   * `var(--mdk-color-primary)`), which tints the tag: text in that colour on a faint fill of it,
   * inside a light border of it
   * @default 'dark'
   */
  // `string & {}` keeps the variant names in autocomplete beside any colour
  color?: TagVariant | (string & {})
  /**
   * Custom className for the root element
   */
  className?: string
  /**
   * Children content
   */
  children?: ReactNode
} & ComponentPropsWithoutRef<'span'>

/**
 * Tag component - display labels, categories, or status
 *
 * @example
 * ```tsx
 * <Tag color="green">Success</Tag>
 * <Tag color="red">Error</Tag>
 * <Tag color="#72f59e">1,204</Tag>
 * ```
 * @category display
 * @domain generic
 * @tier agent-ready
 */
const Tag = forwardRef<HTMLSpanElement, TagProps>(
  ({ className, color = 'dark', style, children, ...props }, ref) => {
    if (isVariant(color)) {
      return (
        <span
          ref={ref}
          className={cn('mdk-tag', `mdk-tag--${color}`, className)}
          // oxlint-disable-next-line react/forbid-dom-props -- forwards the consumer's style prop
          style={style}
          {...props}
        >
          {children}
        </span>
      )
    }
    const tint = { ...style, '--mdk-tag-color': color } as CSSProperties
    return (
      <span
        ref={ref}
        className={cn('mdk-tag', 'mdk-tag--tinted', className)}
        // oxlint-disable-next-line react/forbid-dom-props -- the tint is a runtime colour
        style={tint}
        {...props}
      >
        {children}
      </span>
    )
  },
)

Tag.displayName = 'Tag'

export { Tag }
