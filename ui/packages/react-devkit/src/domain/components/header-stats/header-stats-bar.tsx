import { cn, HeaderStatDividerIcon } from '@primitives'
import { Children, Fragment, type JSX, type ReactNode } from 'react'
import './header-stats-bar.scss'
import { useOverflowEdges } from './use-overflow-edges'

/** What the strip is called to assistive tech, and when it takes a tab stop. */
const DEFAULT_LABEL = 'Site statistics'

export type HeaderStatsBarProps = {
  /** Stat boxes to render in order, left-to-right. */
  children: ReactNode
  /** Optional class hook. */
  className?: string
  /**
   * The strip's name for assistive tech, and the label of the tab stop it
   * takes while it scrolls.
   * @default 'Site statistics'
   */
  label?: string
}

/**
 * Horizontal flex strip that hosts the dashboard's stat boxes
 * (HeaderMinersBox, HeaderHashrateBox, HeaderConsumptionBox,
 * HeaderEfficiencyBox). Lives inside `<AppHeader>` as the middle slot.
 *
 * Slot-based: the caller decides which boxes to render and in which
 * order. The bar interleaves an angled chevron divider between
 * adjacent children.
 *
 * The boxes carry tabular figures and do not truncate, so a strip wider
 * than the header slot scrolls sideways rather than overlapping them. A
 * site dashboard's four boxes want around 1150px of window; below that
 * the last of them sits off the edge, and on a phone three of the four
 * do. The scrollbar is hidden, which left nothing to say the rest was
 * there: `data-overflow` fades whichever edge still has content behind
 * it, and while it scrolls the strip takes a tab stop of its own, so
 * keyboard users can scroll it, as only some of the boxes' figures are focusable.
 *
 * @category dashboard
 * @kernelCapability site-overview
 * @domain mining-operations
 * @tier agent-ready
 */
export const HeaderStatsBar = ({
  children,
  className,
  label = DEFAULT_LABEL,
}: HeaderStatsBarProps): JSX.Element => {
  const items = Children.toArray(children).filter(Boolean)
  const [ref, edges] = useOverflowEdges<HTMLDivElement>(items.length)

  return (
    <div
      ref={ref}
      className={cn('mdk-header-stats-bar', className)}
      data-overflow={edges}
      role="group"
      aria-label={label}
      tabIndex={edges === 'none' ? undefined : 0}
    >
      {Children.map(items, (child) => (
        <Fragment>
          <HeaderStatDividerIcon aria-hidden="true" className="mdk-header-stats-bar__divider" />
          {child}
        </Fragment>
      ))}
    </div>
  )
}

HeaderStatsBar.displayName = 'HeaderStatsBar'
