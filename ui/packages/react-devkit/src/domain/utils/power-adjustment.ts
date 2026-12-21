import { MinerStatuses } from '@tetherto/mdk-ui-foundation'
import type { ContainerMiner, ContainerMinerStatus, LayoutView } from './container-layout'
import { minerNameOf } from './container-layout'
import { formatCount } from './device-utils'

/** Miners a power command cannot reach, so the grid does not let them be picked. */
const UNSELECTABLE: ReadonlySet<ContainerMinerStatus> = new Set([MinerStatuses.OFFLINE])

export const isSelectableMiner = (miner: ContainerMiner): boolean => !UNSELECTABLE.has(miner.status)

/** The miners a power command can reach: every miner in the layout that is not offline. */
export const selectableMiners = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
): TMiner[] =>
  layout.racks
    .flatMap((rack) => rack.sockets)
    .flatMap((socket) => (socket.miner === null ? [] : [socket.miner]))
    .filter(isSelectableMiner)

/**
 * The selected miners as the latest layout reports them, in layout order. A
 * miner that went offline or left the container drops out of the selection.
 */
export const selectedMinersOf = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
  selectedIds: ReadonlySet<string>,
): TMiner[] => selectableMiners(layout).filter((miner) => selectedIds.has(miner.id))

/** The power percentage the selection shares; null when the miners differ or none report one. */
export const sharedPctOf = (miners: ContainerMiner[]): number | null => {
  const first = miners[0]?.powerPct ?? null
  return first !== null && miners.every((miner) => miner.powerPct === first) ? first : null
}

export const PCT_MIN = 0

/**
 * The highest percentage a panel offers unless told otherwise.
 *
 * A deployment's own contract decides the real ceiling — overclocking sites
 * accept well past 100 — so every helper here takes the maximum rather than
 * assuming it, and this is only the default.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const PCT_MAX = 100

/**
 * Where the slider starts, and what an unreadable value falls back to: full
 * power, not the maximum. On a site whose ceiling is above 100 those are
 * different numbers, and starting a slider at 200% would stage an overclock
 * nobody asked for.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const DEFAULT_PCT = 100

/**
 * The labeled stops under a slider, for a given maximum: the ends, the
 * middle, and the quarters between.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const pctTicksOf = (maxPct: number = PCT_MAX): number[] =>
  [0, 0.25, 0.5, 0.75, 1].map((share) => Math.round(maxPct * share))

/** A typed or slid percentage as the command takes it: a whole number in range. */
export const clampPct = (value: number, maxPct: number = PCT_MAX): number =>
  Number.isFinite(value) ? Math.min(maxPct, Math.max(PCT_MIN, Math.round(value))) : DEFAULT_PCT

/**
 * What the number field's text sets: a percentage once it reads as a number,
 * undefined while it is empty or half-typed, so clearing the field keeps the
 * last value instead of jumping to 0% and sending that.
 */
export const parsePctInput = (text: string, maxPct: number = PCT_MAX): number | undefined => {
  if (text.trim() === '') return undefined
  const value = Number(text)
  return Number.isFinite(value) ? clampPct(value, maxPct) : undefined
}

/**
 * How a panel and its confirmation name the selection: "WM1103", or
 * "6 miners". A miner that has not reported a serial — an offline one often
 * has not — is named by its id rather than by nothing, so a confirmation
 * never reads "Set  to 80%?".
 */
export const selectionNameOf = (miners: ContainerMiner[]): string => {
  const [only] = miners
  return miners.length === 1 && only !== undefined
    ? minerNameOf(only)
    : formatCount(miners.length, 'miner')
}

/**
 * The picked miners grouped by the rack they sit in, racks with none left
 * out — what a panel lists back so an operator can see *where* a bulk command
 * is about to land, not just how many.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const selectionByRack = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
  selectedIds: ReadonlySet<string>,
): { rack: string; miners: TMiner[] }[] =>
  layout.racks
    .map((rack) => ({
      rack: rack.name,
      miners: rack.sockets.flatMap((socket) =>
        socket.miner !== null && selectedIds.has(socket.miner.id) ? [socket.miner] : [],
      ),
    }))
    .filter((group) => group.miners.length > 0)
