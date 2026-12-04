import type { MinerStatuses } from '@tetherto/mdk-ui-foundation'

// Import shared chart constants from core
import {
  CHART_LEGEND_OPACITY,
  CHART_PERFORMANCE,
  COLOR,
  defaultChartColors,
  getChartAnimationConfig,
  getDataDecimationConfig,
  LABEL_TO_IGNORE,
} from '@primitives'

// Re-export shared constants
export {
  CHART_LEGEND_OPACITY,
  CHART_PERFORMANCE,
  defaultChartColors,
  getChartAnimationConfig,
  getDataDecimationConfig,
  LABEL_TO_IGNORE,
}

// Foundation-specific chart constants
export const CHART_TITLES = {
  HASH_RATE: 'Hash Rate',
  POWER_CONSUMPTION: 'Power Consumption',
  POWER_CONSUMED: 'Power Consumed',
  REACTIVE_ENERGY: 'Reactive Energy',
  TANK_OIL_TEMP: 'Tank TANK_NUMBER Temperature',
  TANK_PRESSURE: 'Tank Pressure',
  SPOT_PRICE: 'Spot Price',
  EFFICIENCY: 'Efficiency',
  MINERS_ONLINE: 'Miners Online',
  REALTIME_CONSUMPTION: 'Realtime Consumption',
  HASH_RATE_BY_MINER_TYPE: 'Hash Rate By Miner Type',
  POWER_MODE_TIMELINE: 'Power Mode Timeline',
} as const

export const CHART_EMPTY_DESCRIPTION = 'No data available at the moment'

/**
 * Colours for a chart of miners by status (a doughnut or a stacked bar), as the operations
 * dashboard draws them. Unlike the tile colours, offline is white, which stays visible on the
 * dark chart background. Every one of `MinerStatuses` has its own colour, so a chart of any of
 * them can be drawn; the compiler keeps the map in step with the statuses.
 *
 * @category charts
 * @domain mining-operations
 * @tier advanced
 */
export const MINER_STATUS_CHART_COLORS = {
  mining: COLOR.STRONG_GREEN,
  error: COLOR.RED,
  offline: COLOR.WHITE,
  sleeping: COLOR.SLEEP_BLUE,
  maintenance: COLOR.ORANGE_WARNING,
  not_mining: COLOR.GREY_IDLE,
  alert: COLOR.YELLOW,
} as const satisfies Record<(typeof MinerStatuses)[keyof typeof MinerStatuses], string>

// Type exports (foundation-specific)
export type ChartTitleKey = keyof typeof CHART_TITLES
export type ChartTitleValue = (typeof CHART_TITLES)[ChartTitleKey]

// Re-export core chart types
export type {
  ChartLegendOpacityKey,
  ChartLegendOpacityValue,
  ChartPerformanceKey,
  LabelToIgnoreValue,
} from '@primitives'
