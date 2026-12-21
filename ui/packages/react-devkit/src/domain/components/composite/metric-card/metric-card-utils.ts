import { COLOR } from '@primitives'
import type { MetricCardValueColorProps } from './props'

/**
 * The MetricCard value color as a hex string.
 *
 * @deprecated MDK-DEP-0005: use the `isHighlighted` and `isTransparentColor`
 * props of `MetricCard`. Removal: any 1.x MINOR. MetricCard no longer uses
 * this: the color comes from the
 * `mdk-metric-card__value--highlighted` / `--transparent` modifiers in
 * `styles.scss`. This mirrors their default-theme values only, so it does not
 * follow a theme that overrides `--mdk-color-primary` or `--mdk-color-white`.
 */
export const getMetricCardValueColor = ({
  isHighlighted,
  isTransparentColor,
}: MetricCardValueColorProps): string => {
  if (isHighlighted) {
    return COLOR.COLD_ORANGE
  }

  if (isTransparentColor) {
    return COLOR.WHITE_ALPHA_05
  }

  return COLOR.WHITE
}
