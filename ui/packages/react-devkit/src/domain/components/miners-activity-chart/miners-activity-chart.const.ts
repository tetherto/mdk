import type { IndicatorColor } from '@primitives'
import { COLOR } from '@primitives'
import { MinerStatuses } from '../../constants/device-constants'
import { PowerModeColors } from '../../utils/device-utils'
import { MINER_POWER_MODE, SOCKET_STATUSES } from '../../utils/status-utils'

type StatusItems = (
  | (typeof MinerStatuses)[keyof typeof MinerStatuses]
  | (typeof MINER_POWER_MODE)[keyof typeof MINER_POWER_MODE]
  | (typeof SOCKET_STATUSES)[keyof typeof SOCKET_STATUSES]
)[]

const MINERS_ACTIVITY_COMMON_ITEMS = [
  MinerStatuses.OFFLINE,
  MinerStatuses.NOT_MINING,
  MINER_POWER_MODE.LOW,
  MINER_POWER_MODE.NORMAL,
  MINER_POWER_MODE.HIGH,
]

const MINERS_ACTIVITY_ITEMS_RAW = {
  WITH_MAINTENANCE: [...MINERS_ACTIVITY_COMMON_ITEMS, MinerStatuses.MAINTENANCE],
  WOUT_MAINTENANCE: [...MINERS_ACTIVITY_COMMON_ITEMS, SOCKET_STATUSES.MINER_DISCONNECTED],
}

const commonItemsNotMiningIndex = MINERS_ACTIVITY_COMMON_ITEMS.indexOf(MinerStatuses.NOT_MINING)

const extendItems = (rawItems: StatusItems) => {
  const items = [...rawItems]

  items.splice(commonItemsNotMiningIndex, 1, MinerStatuses.ERROR, MINER_POWER_MODE.SLEEP)

  return items
}

export const MINERS_ACTIVITY_ITEMS = {
  SHORT: MINERS_ACTIVITY_ITEMS_RAW,
  EXTENDED: {
    WITH_MAINTENANCE: extendItems(MINERS_ACTIVITY_ITEMS_RAW.WITH_MAINTENANCE),
    WOUT_MAINTENANCE: extendItems(MINERS_ACTIVITY_ITEMS_RAW.WOUT_MAINTENANCE),
  },
}

export const MINERS_ACTIVITY_TOOLTIPS = {
  [MinerStatuses.ERROR]: "This does not include minor errors not affecting the miner's hash rate",
}

export const MINERS_ACTIVITY_LABELS = {
  [SOCKET_STATUSES.MINER_DISCONNECTED]: 'empty',
}

export const MinersActivityIndicatorColors = {
  [MinerStatuses.OFFLINE]: 'gray',
  [MinerStatuses.ERROR]: 'red',
  [MINER_POWER_MODE.LOW]: 'yellow',
  [MINER_POWER_MODE.NORMAL]: 'green',
  [MINER_POWER_MODE.HIGH]: 'purple',
  [MinerStatuses.MAINTENANCE]: 'amber',
} satisfies Record<string, IndicatorColor>

/**
 * Per-status colors of the `tiles` variant, as the site overview design draws
 * its miner status bar: the tile text in the color, its background a tint of
 * it (see `MinersActivityTileTints`). The tiles take them from
 * miners-activity-chart.scss, one modifier class per status; this map mirrors
 * that stylesheet so the contrast spec can check the palette, and the same spec
 * fails when the two differ.
 *
 * Low (mint) and high (cyan) are the status bar's own pair, not the power-mode
 * colors the container pages use (yellow and purple), and an empty socket is
 * amber here where the socket grid paints it black.
 */
export const MinersActivityTileColors = {
  [MinerStatuses.OFFLINE]: COLOR.GREY_IDLE,
  [MinerStatuses.ERROR]: COLOR.RED,
  [MINER_POWER_MODE.SLEEP]: COLOR.SLEEP_BLUE,
  [MINER_POWER_MODE.LOW]: COLOR.MINT_GREEN,
  [MINER_POWER_MODE.NORMAL]: COLOR.GREEN,
  [MINER_POWER_MODE.HIGH]: COLOR.OCEAN_GREEN,
  [SOCKET_STATUSES.MINER_DISCONNECTED]: COLOR.ORANGE_WARNING,
  [MinerStatuses.MAINTENANCE]: COLOR.ORANGE_WARNING,
} satisfies Record<string, string>

/** Opacity of a tile's background tint over its color; mirrors miners-activity-chart.scss. */
export const MINERS_ACTIVITY_TILE_TINT = 0.2

/** Statuses whose tile tint is lighter than `MINERS_ACTIVITY_TILE_TINT`, as the design draws them. */
export const MinersActivityTileTints: Partial<
  Record<keyof typeof MinersActivityTileColors, number>
> = {
  [MINER_POWER_MODE.NORMAL]: 0.1,
  [MINER_POWER_MODE.HIGH]: 0.1,
}

export const MinerStatusColors: Partial<
  Record<(typeof MinerStatuses)[keyof typeof MinerStatuses], string>
> = {
  [MinerStatuses.ERROR]: COLOR.BRICK_RED,
  [MinerStatuses.NOT_MINING]: COLOR.BRICK_RED,
  [MinerStatuses.OFFLINE]: COLOR.DARK_GREY,
  [MinerStatuses.SLEEPING]: COLOR.SLEEP_BLUE,
  [MinerStatuses.MAINTENANCE]: COLOR.ORANGE_WARNING,
} as const

export const SOCKET_CONTAINER_COLOR = {
  ...MinerStatusColors,
  ...PowerModeColors,
  [SOCKET_STATUSES.ERROR_MINING]: COLOR.COLD_ORANGE,
  [SOCKET_STATUSES.MINER_DISCONNECTED]: COLOR.SIMPLE_BLACK,
} as const
