import { cn } from '@primitives'
import type { CSSProperties, JSX } from 'react'

import { formatFixed } from '../../utils/device-utils'

export type ShareBarSegment = {
  /** Stable key for the segment */
  id: string
  /** Name shown inside the segment and in its hover title */
  name: string
  /** The segment's share of the whole, 0 to 100; segments are sized in proportion to it */
  sharePct: number
  /**
   * Any CSS color: the segment's top edge and label, and its tint
   * @default a neutral gray
   */
  color?: string
}

export type ShareBarProps = {
  /** The parts of the whole, in the order to draw them */
  segments: ShareBarSegment[]
  /** Accessible name for the bar as a whole; each part's name and share is read out after it */
  label: string
  /**
   * Decimals of the share shown in each segment
   * @default 2
   */
  fractionDigits?: number
  /** Custom className for the root element */
  className?: string
}

const DEFAULT_FRACTION_DIGITS = 2

/** A part's share as shown and read out, e.g. "62.50%". */
const formatShare = (sharePct: number, fractionDigits: number): string =>
  `${formatFixed(sharePct, fractionDigits)}%`

/**
 * One horizontal bar split into parts of a whole: each segment is as wide as its share, tinted in
 * its color, with its name and share inside. A segment too narrow for its label cuts it off, and
 * shows it whole on hover. With no share above zero there is nothing to split, so the bar is drawn
 * as an empty track.
 *
 * It sits beside `ConsumptionBreakdown`, its one user so far, and formats shares with the domain's
 * number helpers, which a primitive cannot import.
 *
 * @category charts
 * @domain generic
 * @tier advanced
 */
export const ShareBar = ({
  segments,
  label,
  fractionDigits = DEFAULT_FRACTION_DIGITS,
  className,
}: ShareBarProps): JSX.Element => {
  const parts = segments.filter((segment) => segment.sharePct > 0)
  // The bar is one image to a screen reader, so its name carries what the segments show.
  const summary = parts
    .map((segment) => `${segment.name} ${formatShare(segment.sharePct, fractionDigits)}`)
    .join(', ')

  return (
    <div
      className={cn('mdk-share-bar', { 'mdk-share-bar--empty': parts.length === 0 }, className)}
      role="img"
      aria-label={`${label}: ${summary || 'no data'}`}
    >
      {parts.map((segment) => {
        const share = formatShare(segment.sharePct, fractionDigits)
        return (
          <span
            key={segment.id}
            className="mdk-share-bar__segment"
            // oxlint-disable-next-line react/forbid-dom-props -- the share sizes the segment; the colour is consumer-supplied
            style={
              {
                flexGrow: segment.sharePct,
                ...(segment.color ? { '--mdk-share-bar-color': segment.color } : {}),
              } as CSSProperties
            }
            title={`${segment.name}: ${share}`}
          >
            <span className="mdk-share-bar__label" aria-hidden="true">
              <span className="mdk-share-bar__name">{segment.name}</span>
              <span>{share}</span>
            </span>
          </span>
        )
      })}
    </div>
  )
}
