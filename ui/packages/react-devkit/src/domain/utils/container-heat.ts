import { MinerStatuses } from '@tetherto/mdk-ui-foundation'
import type { ContainerMiner, ContainerMinerStatus, LayoutRack } from './container-layout'
import {
  DISPLAY_FRACTION_DIGITS,
  formatFixed,
  formatHashrateThs,
  formatMinerPowerKw,
  formatTemperatureC,
  wToKw,
} from './device-utils'
import { MINER_POWER_MODE } from './status-utils'

/**
 * The readings a socket grid can be colored by.
 *
 * @category data-display
 * @domain mining-operations
 * @tier advanced
 */
export const HEATMAP_METRICS = ['inletTempC', 'chipTempC', 'hashrateThs', 'powerW'] as const
export type HeatmapMetric = (typeof HEATMAP_METRICS)[number]
export const DEFAULT_HEATMAP_METRIC: HeatmapMetric = 'inletTempC'

export type HeatmapMetricSpec = {
  label: string
  /** The value in full, for a side panel. */
  format: (value: number) => string
  /**
   * The value where there is room for a few digits only — a socket tile, a
   * scale's end labels — at the metric's own decimals unless told otherwise.
   */
  short: (value: number, fractionDigits?: number) => string
  /** What the scale calls its ends: "coolest"/"hottest" for a temperature. */
  ends: { low: string; high: string }
}

const TEMPERATURE_ENDS = { low: 'coolest', high: 'hottest' }
const AMOUNT_ENDS = { low: 'lowest', high: 'highest' }

const degrees = (value: number, fractionDigits = 0): string =>
  `${formatFixed(value, fractionDigits)}°`

export const HEATMAP_METRIC_SPECS: Record<HeatmapMetric, HeatmapMetricSpec> = {
  inletTempC: {
    label: 'Inlet temperature',
    format: formatTemperatureC,
    short: degrees,
    ends: TEMPERATURE_ENDS,
  },
  chipTempC: {
    label: 'Chip temperature',
    format: formatTemperatureC,
    short: degrees,
    ends: TEMPERATURE_ENDS,
  },
  hashrateThs: {
    label: 'Hash rate',
    format: formatHashrateThs,
    short: (value, fractionDigits = DISPLAY_FRACTION_DIGITS.HASHRATE_TH_SOCKET) =>
      formatFixed(value, fractionDigits),
    ends: AMOUNT_ENDS,
  },
  powerW: {
    label: 'Consumption',
    format: formatMinerPowerKw,
    short: (value, fractionDigits = DISPLAY_FRACTION_DIGITS.POWER_KW_SOCKET) =>
      formatFixed(wToKw(value), fractionDigits),
    ends: AMOUNT_ENDS,
  },
}

/**
 * What the colors span: the container's coolest, median and hottest reading.
 *
 * Anchored on the median rather than the midpoint between the ends, so one
 * miner running away does not push every other socket into the same color.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export type HeatScale = { low: number; median: number; high: number } | undefined

/**
 * A socket's color on the scale, with the ink its value reads in; `'none'`
 * for a socket with nothing to color.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export type HeatColor = { fill: string; ink: 'light' | 'dark' } | 'none'

/**
 * Miners whose readings would bend the scale: offline ones read zero or stale,
 * sleeping and erroring ones near-zero hash rate and power (and cooler chips).
 * One of them would pull the low end down and push every working miner to the
 * hot end, so they are left out of the scale and shown as "no metric".
 */
const OUT_OF_SCALE: ReadonlySet<ContainerMinerStatus> = new Set([
  MinerStatuses.OFFLINE,
  MinerStatuses.ERROR,
  MINER_POWER_MODE.SLEEP,
])

const isReporting = (miner: ContainerMiner | null): miner is ContainerMiner =>
  miner !== null && !OUT_OF_SCALE.has(miner.status)

/**
 * A reading only counts if it is a real number. `ContainerMiner` is structural,
 * so nothing stops a consumer handing over a NaN from a half-parsed response —
 * and one of those in the set would make every end of the scale NaN, which
 * gives every socket a NaN place and strips the color off the whole grid.
 */
const isUsableReading = (value: number): boolean => Number.isFinite(value)

/** The middle reading, or the mean of the middle two. */
const medianOf = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

/**
 * The scale over the reporting miners' readings; undefined when none reports.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const heatScaleOf = (racks: LayoutRack[], metric: HeatmapMetric): HeatScale => {
  const values = racks
    .flatMap((rack) => rack.sockets.map((socket) => socket.miner))
    .filter(isReporting)
    .map((miner) => miner[metric])
    .filter(isUsableReading)
  if (values.length === 0) return undefined
  return { low: Math.min(...values), median: medianOf(values), high: Math.max(...values) }
}

type Rgb = readonly [number, number, number]

/**
 * The coolest, median and hottest fills. Plain channels, not design tokens: a
 * reading's color is interpolated between them, and a `var(--token)` carries
 * nothing to interpolate — the grid would come back one flat color.
 */
const HEAT_COOL: Rgb = [59, 130, 246]
const HEAT_MEDIAN: Rgb = [58, 53, 49]
const HEAT_HOT: Rgb = [247, 147, 26]

const hexOf = (rgb: Rgb): string =>
  `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`

/**
 * The legend's ramp: coolest on the left, the median in the middle, hottest on
 * the right.
 *
 * @category data-display
 * @domain mining-operations
 * @tier advanced
 */
export const HEAT_RAMP = `linear-gradient(to right, ${hexOf(HEAT_COOL)}, ${hexOf(HEAT_MEDIAN)} 50%, ${hexOf(HEAT_HOT)})`

/**
 * The ramp's three stops, for a legend that paints its own bar. Pass these to
 * `HeatmapLegend` as `colors`: its default is a four-stop blue-green-yellow-red
 * gradient, which would show a scale the grid never paints.
 *
 * @category data-display
 * @domain mining-operations
 * @tier advanced
 */
export const HEAT_RAMP_STOPS = [hexOf(HEAT_COOL), hexOf(HEAT_MEDIAN), hexOf(HEAT_HOT)] as const

/** The color a share of the way from one color to another, to whole channels. */
const mix = (from: Rgb, to: Rgb, share: number): Rgb => [
  Math.round(from[0] + (to[0] - from[0]) * share),
  Math.round(from[1] + (to[1] - from[1]) * share),
  Math.round(from[2] + (to[2] - from[2]) * share),
]

/** Relative luminance (WCAG), to pick the ink a value reads in on a color. */
const linear = (channel: number): number => {
  const c = channel / 255
  return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

const luminanceOf = ([r, g, b]: Rgb): number =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)

const contrastOf = (a: Rgb, b: Rgb): number => {
  const [light, dark] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/**
 * The two inks a tile's value can be drawn in, as `socket-grid/styles.scss`
 * paints them: `--mdk-color-white` and `--mdk-color-black`. A spec compares
 * these against the stylesheet, so the two cannot drift apart — picking an ink
 * by a number that no longer matches what is rendered would be worse than not
 * picking one at all.
 *
 * Pure white, not the softer `--mdk-color-text-primary` this started with:
 * mid-luminance fills sit where neither ink has much room, and `#f5f5f0` left
 * the worst point on the ramp at 4.41:1 — under AA for the 10px a tile label
 * is. White takes that floor to 4.58:1.
 *
 * @category data-display
 * @domain mining-operations
 * @tier advanced
 */
export const HEAT_INK_RGB = {
  light: [255, 255, 255] as Rgb,
  dark: [0, 0, 0] as Rgb,
}

/**
 * Where a reading sits along the ramp, 0 to 1: the coolest to the median fill
 * the first half, the median to the hottest the second. A reading equal to the
 * median sits at the middle, also when the median is the coolest or the hottest
 * reading: when half or more of the miners read the same, they show neutral and
 * the rest show cooler or hotter than them.
 */
const rampPlaceOf = (value: number, { low, median, high }: NonNullable<HeatScale>): number => {
  if (value === median) return 0.5
  const place =
    value < median
      ? (0.5 * (value - low)) / (median - low)
      : 0.5 + (0.5 * (value - median)) / (high - median)
  return Math.min(1, Math.max(0, place))
}

/**
 * A reading's color: blue at the coolest, the dark neutral at the median,
 * orange at the hottest, and the ink that keeps its value legible on it.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const heatColorOf = (value: number, scale: NonNullable<HeatScale>): HeatColor => {
  const place = rampPlaceOf(value, scale)
  const rgb =
    place <= 0.5 ? mix(HEAT_COOL, HEAT_MEDIAN, place * 2) : mix(HEAT_MEDIAN, HEAT_HOT, place * 2 - 1)
  // Whichever ink actually reads better on this fill, measured rather than
  // guessed from a luminance threshold. A single cutoff put light text on the
  // coolest blue at about 3.3:1 — below AA for the 10px a tile label is.
  const ink =
    contrastOf(rgb, HEAT_INK_RGB.dark) > contrastOf(rgb, HEAT_INK_RGB.light) ? 'dark' : 'light'
  return { fill: hexOf(rgb), ink }
}

/** What a socket tile shows in a heatmap. */
export type SocketHeat = { color: HeatColor; label: string }

/**
 * Shown where a socket has no reading to color — an em dash rather than a
 * zero, which would claim a measurement that was never taken.
 *
 * @category data-display
 * @domain mining-operations
 * @tier advanced
 */
export const NO_METRIC = '—'

/**
 * A miner's color and tile value. A miner that is not reporting, or a scale
 * with no readings at all, shows "no metric" rather than a color that would
 * claim a reading it does not have.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const socketHeatOf = (
  miner: ContainerMiner | null,
  metric: HeatmapMetric,
  scale: HeatScale,
): SocketHeat => {
  if (!isReporting(miner) || scale === undefined) return { color: 'none', label: NO_METRIC }
  const value = miner[metric]
  if (!isUsableReading(value)) return { color: 'none', label: NO_METRIC }
  return { color: heatColorOf(value, scale), label: HEATMAP_METRIC_SPECS[metric].short(value) }
}

/** The labels under the ramp's ends and middle: "38° coolest", "41° median", "43° hottest". */
export type HeatTicks = { low: string; median: string; high: string }

/**
 * The scale's three labels in the metric's own format; undefined when no miner
 * reports.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const heatTicksOf = (metric: HeatmapMetric, scale: HeatScale): HeatTicks | undefined => {
  if (scale === undefined) return undefined
  const { short, ends } = HEATMAP_METRIC_SPECS[metric]
  return {
    low: `${short(scale.low)} ${ends.low}`,
    median: `${short(scale.median)} median`,
    high: `${short(scale.high)} ${ends.high}`,
  }
}
