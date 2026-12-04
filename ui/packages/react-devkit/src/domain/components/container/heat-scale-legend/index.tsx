import { cn } from '@primitives'
import type { HeatmapMetric, HeatScale } from '../../../utils/container-heat'
import { HEATMAP_METRIC_SPECS, heatTicksOf } from '../../../utils/container-heat'

import './styles.scss'

export type HeatScaleLegendProps = {
  /** Which reading the grid is coloured by; names the scale. */
  metric: HeatmapMetric
  /** The container's spread, from `heatScaleOf`. */
  scale: HeatScale
  /** Additional class names. */
  className?: string
}

/**
 * The colour scale under a heatmap grid: what is being measured, the keys for
 * a miner with no reading and an empty socket, the ramp from coolest to
 * hottest, and the container's own coolest, median and hottest readings under
 * its ends and middle.
 *
 * Distinct from the generic `HeatmapLegend` primitive, which paints a bar from
 * whatever colours it is handed: this one knows the mining scale — that it is
 * anchored on the median, and that a socket can be vacant or silent, which no
 * point on a ramp can say.
 *
 * @category data-display
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const HeatScaleLegend = ({ metric, scale, className }: HeatScaleLegendProps) => {
  const ticks = heatTicksOf(metric, scale)

  return (
    <div className={cn('mdk-heat-legend', className)} aria-label="Colour scale">
      <div className="mdk-heat-legend__top">
        <span className="mdk-heat-legend__title">{HEATMAP_METRIC_SPECS[metric].label}</span>
        <span className="mdk-heat-legend__keys">
          <span className="mdk-heat-legend__key">
            <span data-heat="none" aria-hidden="true" />
            No metric
          </span>
          <span className="mdk-heat-legend__key">
            <span data-state="empty" aria-hidden="true" />
            Vacant
          </span>
        </span>
      </div>
      <div className="mdk-heat-legend__ramp" aria-hidden="true" />
      {/* The row keeps its height with no readings, so the legend does not jump
          as a container goes quiet and comes back. */}
      <div className="mdk-heat-legend__ticks">
        {ticks === undefined ? null : (
          <>
            <span>{ticks.low}</span>
            <span>{ticks.median}</span>
            <span>{ticks.high}</span>
          </>
        )}
      </div>
    </div>
  )
}

HeatScaleLegend.displayName = 'HeatScaleLegend'
