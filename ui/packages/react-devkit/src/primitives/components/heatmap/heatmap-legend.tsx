import { cn, getHeatmapColor, HEATMAP_GRADIENT, isParsableHex } from '../../utils'
import { HEATMAP_LEGEND_VARIANTS } from './types'
import type { HeatmapLegendProps } from './types'

const formatBound = (bound: number | string, unit?: string): string =>
  unit ? `${bound} ${unit}` : String(bound)

/**
 * HeatmapLegend — low/high scale labels over either a gradient bar or a row of
 * discrete swatches, matching the colours used by {@link Heatmap}.
 *
 * Pick `variant="stepped"` when the heatmap buckets values into fixed steps: a
 * continuous bar there promises a precision the colours do not have.
 *
 * @example
 * ```tsx
 * <HeatmapLegend label="Temperature" min={20} max={85} unit="°C" />
 * <HeatmapLegend variant="stepped" steps={5} min="38°" midLabel="41° median" max="43°" />
 * ```
 * @category charts
 * @domain generic
 * @tier agent-ready
 */
export const HeatmapLegend = ({
  min,
  max,
  unit,
  label,
  colors = HEATMAP_GRADIENT,
  variant = HEATMAP_LEGEND_VARIANTS.GRADIENT,
  steps,
  midLabel,
  className,
}: HeatmapLegendProps) => {
  const stepCount = Math.max(1, steps ?? colors.length)
  const gradient = `linear-gradient(to right, ${colors.join(', ')})`
  // Only stops `hexToRgb` can read may be blended, which is narrower than
  // "starts with #": `#RRGGBBAA` and `#RGBA` are valid CSS and parse to black.
  // Asking the parser's own predicate keeps the two from drifting apart.
  const blendable = colors.every(isParsableHex)
  // Swatches span the whole colour range, never the first N stops: with four
  // default colours and `steps={2}`, indexing by step would show blue and
  // green and drop the hot end entirely, so the legend would describe a
  // different scale than the one it sits under. Changing the swatch count must
  // change the resolution, never the range.
  const swatch = (step: number) => {
    if (stepCount === 1) return colors[0]
    // One colour per step: a palette sized to the heatmap's own buckets maps
    // across exactly.
    if (stepCount === colors.length) return colors[step]
    // More steps than stops. Rounding to the nearest stop would hand two
    // buckets the same colour — five steps over the four default stops repeat
    // yellow — so the legend would show a step the heatmap never paints.
    if (blendable) return getHeatmapColor(step, 0, stepCount - 1, colors)
    return colors[Math.round((step * (colors.length - 1)) / (stepCount - 1))]
  }

  return (
    <div className={cn('mdk-heatmap-legend', `mdk-heatmap-legend--${variant}`, className)}>
      {label !== undefined && <div className="mdk-heatmap-legend__label">{label}</div>}
      {variant === HEATMAP_LEGEND_VARIANTS.STEPPED ? (
        // The swatches carry no information the scale labels do not already
        // give, so they stay out of the accessibility tree.
        <div className="mdk-heatmap-legend__steps" aria-hidden="true">
          {Array.from({ length: stepCount }, (_, step) => (
            <span
              key={step}
              className="mdk-heatmap-legend__step"
              data-heat={step}
              // oxlint-disable-next-line react/forbid-dom-props -- swatch colour from the colour-scale prop
              style={{ backgroundColor: swatch(step) }}
            />
          ))}
        </div>
      ) : (
        <div
          className="mdk-heatmap-legend__bar"
          // oxlint-disable-next-line react/forbid-dom-props -- gradient built from the colour-scale prop
          style={{ background: gradient }}
        />
      )}
      <div className="mdk-heatmap-legend__scale">
        <span>{formatBound(min, unit)}</span>
        {midLabel === undefined ? null : (
          <span className="mdk-heatmap-legend__mid">{midLabel}</span>
        )}
        <span>{formatBound(max, unit)}</span>
      </div>
    </div>
  )
}

HeatmapLegend.displayName = 'HeatmapLegend'
