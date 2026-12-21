import { cn, ValueWithUnit } from '@primitives'
import type { CSSProperties, JSX } from 'react'

import './meter-card.scss'

export type MeterCardHeadline = {
  /** What the figure is, e.g. "Efficiency" */
  label: string
  /** The figure, already formatted */
  value: string
  /** The unit shown small after the figure */
  unit?: string
}

export type MeterCardMetric = {
  /** What the figure is, e.g. "Power" */
  label: string
  /** The figure with its unit, already formatted, e.g. "812 kW" */
  value: string
}

export type MeterCardProps = {
  /** The meter's name */
  name: string
  /** Line under the name, e.g. the container the meter measures */
  caption?: string
  /**
   * Color of the square before the name, any CSS color. Give a meter the color of its slice in
   * `ConsumptionBreakdown` to tie the two together.
   * @default the primary color
   */
  color?: string
  /** The meter's main figure, shown large */
  headline: MeterCardHeadline
  /** Further figures, one per row under the headline */
  metrics?: MeterCardMetric[]
  /** Custom className for the root element */
  className?: string
}

/**
 * One power meter as a panel: its color key and name, the container it measures, one headline
 * figure (its efficiency, say) and a short list of further figures such as power, hash rate and
 * miners. Pure presentation: every figure arrives formatted.
 *
 * @example
 * ```tsx
 * <MeterCard
 *   name="PM-01"
 *   caption="Container 1"
 *   headline={{ label: 'Efficiency', value: '21.44', unit: 'W/TH/s' }}
 *   metrics={[{ label: 'Power', value: '812 kW' }]}
 * />
 * ```
 * @category cards
 * @domain mining-operations
 * @kernelCapability energy-consumption
 * @tier agent-ready
 */
export const MeterCard = ({
  name,
  caption,
  color,
  headline,
  metrics = [],
  className,
}: MeterCardProps): JSX.Element => (
  <div
    className={cn('mdk-meter-card', className)}
    // oxlint-disable-next-line react/forbid-dom-props -- consumer-supplied colour, passed as a custom property
    style={color ? ({ '--mdk-meter-card-color': color } as CSSProperties) : undefined}
  >
    <div className="mdk-meter-card__header">
      <span className="mdk-meter-card__name">
        <span className="mdk-meter-card__swatch" aria-hidden="true" />
        {name}
      </span>
      {caption ? <span className="mdk-meter-card__caption">{caption}</span> : null}
    </div>
    <div className="mdk-meter-card__headline">
      <span className="mdk-meter-card__headline-label">{headline.label}</span>
      <ValueWithUnit value={headline.value} unit={headline.unit} />
    </div>
    {metrics.length > 0 && (
      <dl className="mdk-meter-card__metrics">
        {metrics.map((metric) => (
          <div key={metric.label} className="mdk-meter-card__metric">
            <dt className="mdk-meter-card__metric-label">{metric.label}</dt>
            <dd className="mdk-meter-card__metric-value">{metric.value}</dd>
          </div>
        ))}
      </dl>
    )}
  </div>
)
