import type { ReactNode } from 'react'

/** A single heatmap cell. */
export type HeatmapCell = {
  /** Numeric value driving the cell colour; `null` renders the empty colour. */
  value: number | null
  /** Text shown in the cell (defaults to the value when `showValues` is on). */
  label?: string
  /** Stable React key (defaults to the row/column index). */
  key?: string
}

/** Context handed to `renderCell` for a single cell. */
export type HeatmapCellContext = {
  /** The colour resolved for this cell from the gradient (or the empty colour). */
  color: string
  /** Zero-based row index. */
  row: number
  /** Zero-based column index. */
  col: number
}

export type HeatmapProps = {
  /** Rows of cells (row-major). Rows may be ragged. */
  data: HeatmapCell[][]
  /**
   * Range floor (maps to the first gradient stop); auto-derived from the finite values when omitted.
   * @default auto
   */
  min?: number
  /**
   * Range ceiling (maps to the last gradient stop); auto-derived from the finite values when omitted.
   * @default auto
   */
  max?: number
  /**
   * Gradient stops low→high. Defaults to the cold→hot `HEATMAP_GRADIENT`.
   * @default HEATMAP_GRADIENT
   */
  colors?: readonly string[]
  /**
   * Colour used for `null` cells.
   * @default #000000
   */
  emptyColor?: string
  /**
   * Render each cell's value/label as text.
   * @default false
   */
  showValues?: boolean
  /**
   * Override the cell's inner content — e.g. to overlay socket borders,
   * selection, or tooltips for a PDU grid. The primitive still owns the cell's
   * background colour (passed via `context.color`).
   */
  renderCell?: (cell: HeatmapCell, context: HeatmapCellContext) => ReactNode
  /**
   * Accessible label for the grid.
   * @default "Heatmap"
   */
  ariaLabel?: string
  /** Additional class for the root element */
  className?: string
}

/**
 * How a `HeatmapLegend` draws its scale. `GRADIENT` is a continuous bar, for a
 * heatmap whose colours interpolate; `STEPPED` is discrete swatches, for one
 * that buckets values into fixed steps — a continuous bar there would promise
 * a precision the colours do not have.
 *
 * @category charts
 * @domain generic
 * @tier advanced
 */
export const HEATMAP_LEGEND_VARIANTS = {
  GRADIENT: 'gradient',
  STEPPED: 'stepped',
} as const

export type HeatmapLegendVariant =
  (typeof HEATMAP_LEGEND_VARIANTS)[keyof typeof HEATMAP_LEGEND_VARIANTS]

export type HeatmapLegendProps = {
  /** Value (or pre-formatted label) at the low end of the scale. */
  min: number | string
  /** Value (or pre-formatted label) at the high end of the scale. */
  max: number | string
  /** Unit suffix appended to `min`/`max`. */
  unit?: string
  /** Heading above the gradient bar (e.g. "Temperature"). */
  label?: string
  /**
   * Gradient stops low→high, as plain `#RRGGBB`. A stop whose channels cannot
   * be read — `rgb(var(--token))`, a named colour — cannot be interpolated.
   * @default HEATMAP_GRADIENT
   */
  colors?: readonly string[]
  /**
   * Whether the scale reads as a continuous bar or as discrete swatches.
   * @default 'gradient'
   */
  variant?: HeatmapLegendVariant
  /**
   * How many swatches a `stepped` legend draws. Ignored by `gradient`.
   *
   * Give `colors` one entry per step whenever the heatmap beside it paints
   * fixed buckets, so each swatch is the colour that bucket actually gets.
   * Other counts are blended across the range rather than snapped to the
   * nearest stop, which would show one colour twice.
   * @default colors.length
   */
  steps?: number
  /**
   * A label between `min` and `max` — the design's "41° median". Only worth
   * showing when the middle of the scale means something (a median, a target),
   * not merely the arithmetic midpoint.
   */
  midLabel?: ReactNode
  /** Additional class for the root element */
  className?: string
}
