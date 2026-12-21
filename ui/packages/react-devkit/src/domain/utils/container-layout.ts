import { FALLBACK, formatAgo, formatDuration, UNITS } from '@primitives'
import { MinerStatuses } from '@tetherto/mdk-ui-foundation'
import { MINER_POWER_MODE } from './status-utils'
import {
  formatEfficiency,
  formatFrequencyMhz,
  formatHashrateThs,
  formatMinerPowerKw,
  formatTemperatureC,
  toEfficiencyWPerThs,
} from './device-utils'

/**
 * The state of a socket that holds no miner.
 *
 * @category layout
 * @domain mining-operations
 * @tier advanced
 */
export const EMPTY_SOCKET = 'empty'

/**
 * A miner that reports an error while still hashing — a state of its own,
 * because it belongs to neither group it sits between.
 *
 * @category layout
 * @domain mining-operations
 * @tier advanced
 */
export const MINING_WITH_ERROR = 'mining-error'

/**
 * What a socket shows: its miner's status, that the miner errs while still
 * hashing, or that it holds none. In legend order, which is also the order of
 * the miner status tiles.
 *
 * A socket's state merges two vocabularies the backend keeps apart: a miner
 * that is not mining reports a *status* (`offline`, `error`), and one that is
 * reports a *power mode* (`sleep`, `low`, `normal`, `high`). The grid colors
 * them from one scale, so they share one union here.
 *
 * @category layout
 * @domain mining-operations
 * @tier advanced
 */
export const SOCKET_STATES = [
  MinerStatuses.OFFLINE,
  MinerStatuses.ERROR,
  MINER_POWER_MODE.SLEEP,
  MINER_POWER_MODE.LOW,
  MINER_POWER_MODE.NORMAL,
  MINER_POWER_MODE.HIGH,
  MINING_WITH_ERROR,
  EMPTY_SOCKET,
] as const

export type SocketState = (typeof SOCKET_STATES)[number]

/** A socket state that a miner can report: every one but `empty`. */
export type ContainerMinerStatus = Exclude<
  SocketState,
  typeof EMPTY_SOCKET | typeof MINING_WITH_ERROR
>

/** The power modes a miner can be set to. */
export type ContainerPowerMode = (typeof MINER_POWER_MODE)[keyof typeof MINER_POWER_MODE]

export const SOCKET_STATE_LABELS: Record<SocketState, string> = {
  [MinerStatuses.OFFLINE]: 'Offline',
  [MinerStatuses.ERROR]: 'Error',
  [MINER_POWER_MODE.SLEEP]: 'Sleep',
  [MINER_POWER_MODE.LOW]: 'Low',
  [MINER_POWER_MODE.NORMAL]: 'Normal',
  [MINER_POWER_MODE.HIGH]: 'High',
  [MINING_WITH_ERROR]: 'Mining with Error',
  [EMPTY_SOCKET]: 'No Miner',
}

export const POWER_MODE_LABELS: Record<ContainerPowerMode, string> = {
  [MINER_POWER_MODE.SLEEP]: 'Sleep',
  [MINER_POWER_MODE.LOW]: 'Low',
  [MINER_POWER_MODE.NORMAL]: 'Normal',
  [MINER_POWER_MODE.HIGH]: 'High',
}

/**
 * One miner of a container, as the container components read it.
 *
 * Deliberately structural and deliberately a *subset*: a consumer's own miner
 * type (an app's zod contract, say) satisfies it without an adapter as long as
 * it carries these fields, and may carry any number of others.
 */
export type ContainerMiner = {
  id: string
  serial: string
  ip: string
  /** Socket position in the rack, e.g. `"1-1-3"`. */
  position: string
  status: ContainerMinerStatus
  powerMode: ContainerPowerMode
  /** Power percentage; null when neither the miner nor the app knows one. */
  powerPct: number | null
  hashrateThs: number
  powerW: number
  inletTempC: number
  chipTempC: number
  /**
   * The container's own ambient reading, not the miner's; null when the
   * container has no environment device. Optional: a deployment without one
   * need not carry the field at all.
   */
  envTempC?: number | null
  frequencyMhz?: number
  uptimeS?: number
  /** Last successful poll, ms epoch. */
  lastUpdate?: number
}

export type LayoutSocket<TMiner extends ContainerMiner = ContainerMiner> = {
  /** The socket's position in the container, e.g. "1-2-7"; the tile's label. */
  position: string
  state: SocketState
  /** From the PDU, empty sockets included. */
  power: SocketPower
  /** The socket's current from its PDU, in A; null without a reading. */
  currentA: number | null
  miner: TMiner | null
}

export type LayoutRack<TMiner extends ContainerMiner = ContainerMiner> = {
  id: string
  name: string
  sockets: LayoutSocket<TMiner>[]
}

export type LayoutContainer = {
  id: string
  name: string
  model: string
  /** Sockets holding a miner. */
  minerCount?: number
  hashratePhs: number
  powerKw: number
  /** W per TH/s; undefined while the container has no hashrate. */
  efficiencyWPerThs: number | undefined
}

export type LayoutView<TMiner extends ContainerMiner = ContainerMiner> = {
  container: LayoutContainer
  racks: LayoutRack<TMiner>[]
  /** Sockets per state, for a legend that counts; a state no socket shows is missing. */
  stateCounts: ReadonlyMap<SocketState, number>
}

/**
 * A socket's number within its rack: the last hyphenated part of its position.
 * For a consumer labelling sockets by number; a `LayoutSocket` does not carry
 * one, because every view the devkit draws shows the full position.
 */
export const socketSlotOf = (position: string): string => position.split('-').at(-1) ?? position

/**
 * The state a socket shows: `empty` when it holds no miner, otherwise its
 * miner's status — except that a miner reporting an error while still hashing
 * is its own state. Lumping it in with `error` would have an operator chase a
 * machine that is earning, and lumping it in with the hashing modes would hide
 * a fault that is about to stop it.
 */
export const socketStateOf = (miner: ContainerMiner | null | undefined): SocketState => {
  if (miner === null || miner === undefined) return EMPTY_SOCKET
  if (miner.status === MinerStatuses.ERROR && miner.hashrateThs > 0) return MINING_WITH_ERROR
  return miner.status
}

/**
 * Whether the container's PDU powers a socket, from its `enabled` reading.
 * `unknown` when there is none — no PDU socket mapped, or no reading yet — and
 * never guessed from the miner: a socket with power can hold a miner that is
 * off, and the two answer different questions.
 */
export type SocketPower = 'on' | 'off' | 'unknown'

export const socketPowerOf = (enabled: boolean | null | undefined): SocketPower => {
  if (enabled === null || enabled === undefined) return 'unknown'
  return enabled ? 'on' : 'off'
}

/** Sockets per state across every rack, for the legend. */
export const socketStateCountsOf = (racks: LayoutRack[]): ReadonlyMap<SocketState, number> => {
  const counts = new Map<SocketState, number>()
  for (const rack of racks) {
    for (const socket of rack.sockets) {
      counts.set(socket.state, (counts.get(socket.state) ?? 0) + 1)
    }
  }
  return counts
}

/** A miner with the rack the grid draws it in. */
export type PlacedMiner<TMiner extends ContainerMiner = ContainerMiner> = {
  miner: TMiner
  rack: LayoutRack<TMiner>
}

/**
 * The miner with this id and the rack holding it, if it is still there. A
 * panel needs both: a site may number sockets from one per rack, so the rack
 * is what tells two "Socket 2"s apart.
 */
export const placeMiner = <TMiner extends ContainerMiner>(
  view: LayoutView<TMiner>,
  minerId: string | undefined,
): PlacedMiner<TMiner> | undefined =>
  minerId === undefined
    ? undefined
    : view.racks.flatMap((rack) =>
        rack.sockets.flatMap(({ miner }) =>
          miner !== null && miner.id === minerId ? [{ miner, rack }] : [],
        ),
      )[0]

/** The miner in the layout with this id, if it is still there. */
export const findMiner = <TMiner extends ContainerMiner>(
  view: LayoutView<TMiner>,
  minerId: string | undefined,
): TMiner | undefined => placeMiner(view, minerId)?.miner

/**
 * Where a miner sits, for a side panel's subtitle: the rack the grid shows it
 * in, then its socket — "PDU 1-3 · Socket 2".
 */
export const socketLabelOf = <TMiner extends ContainerMiner>({
  miner,
  rack,
}: PlacedMiner<TMiner>): string => `${rack.name} · Socket ${miner.position}`

/**
 * How a page names a miner: its serial, or its id while it has not reported
 * one — an offline miner often has not — so a command target, a toast or a
 * log file name is never blank.
 */
export const minerNameOf = (miner: ContainerMiner): string => miner.serial || miner.id

/** Every socket of the container in position order, as an ordered view lists them. */
export const orderedSockets = <TMiner extends ContainerMiner>(
  view: LayoutView<TMiner>,
): LayoutSocket<TMiner>[] =>
  view.racks
    .flatMap((rack) => rack.sockets)
    .sort((a, b) => a.position.localeCompare(b.position, 'en', { numeric: true }))

export type DetailRow = { label: string; value: string }

/**
 * One reading in a side panel. `state` lets a status value be drawn in the
 * color its socket carries, so the panel and the grid agree at a glance.
 */
export type MetricRow = { label: string; value: string; state?: SocketState }

/**
 * How a panel words a status: every hashing mode reads "Mining", because the
 * mode itself is shown as its own row and repeating it here would say the same
 * thing twice in different words.
 */
const STATUS_TEXT: Record<SocketState, string> = {
  ...SOCKET_STATE_LABELS,
  [MINER_POWER_MODE.LOW]: 'Mining',
  [MINER_POWER_MODE.NORMAL]: 'Mining',
  [MINER_POWER_MODE.HIGH]: 'Mining',
}

const statusRow = (miner: ContainerMiner): MetricRow => {
  const state = socketStateOf(miner)
  return { label: 'Status', value: STATUS_TEXT[state], state }
}

/** The readings a layout view shows for the selected miner. */
export const layoutMetricsOf = (miner: ContainerMiner): MetricRow[] => [
  { label: 'Hash Rate', value: formatHashrateThs(miner.hashrateThs) },
  { label: 'Consumption', value: formatMinerPowerKw(miner.powerW) },
  statusRow(miner),
  { label: 'IP', value: miner.ip || FALLBACK },
]

/**
 * The readings a heatmap view shows for the selected miner. "Inlet Temp" is
 * the miner's own intake; "Env Temp" is its container's, and reads `-` where
 * the container has no environment device.
 *
 * `nowMs` is passed in rather than read from the clock, so the rows are a pure
 * function of their inputs.
 */
export const heatmapMetricsOf = (miner: ContainerMiner, nowMs: number): MetricRow[] => [
  {
    label: 'Efficiency',
    value: formatEfficiency(
      toEfficiencyWPerThs(miner.powerW, miner.hashrateThs),
      UNITS.EFFICIENCY_W_PER_TH_S,
    ),
  },
  { label: 'Hash Rate', value: formatHashrateThs(miner.hashrateThs) },
  {
    label: 'Frequency',
    value:
      miner.frequencyMhz === undefined ? FALLBACK : formatFrequencyMhz(miner.frequencyMhz),
  },
  { label: 'Temperature', value: formatTemperatureC(miner.chipTempC) },
  { label: 'Consumption', value: formatMinerPowerKw(miner.powerW) },
  { label: 'Inlet Temp', value: formatTemperatureC(miner.inletTempC) },
  {
    label: 'Env Temp',
    value:
      miner.envTempC === null || miner.envTempC === undefined
        ? FALLBACK
        : formatTemperatureC(miner.envTempC),
  },
  { label: 'Power Mode', value: POWER_MODE_LABELS[miner.powerMode] },
  {
    label: 'Uptime',
    value: (miner.uptimeS ?? 0) > 0 ? formatDuration(miner.uptimeS ?? 0) : FALLBACK,
  },
  statusRow(miner),
  {
    label: 'Last Update',
    value: (miner.lastUpdate ?? 0) > 0 ? formatAgo(miner.lastUpdate ?? 0, nowMs) : FALLBACK,
  },
]
