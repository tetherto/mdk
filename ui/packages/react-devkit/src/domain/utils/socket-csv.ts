import { UNITS } from '@primitives'
import { type CsvColumn, csvNumber } from '@tetherto/mdk-ui-foundation'
import type { ContainerMiner, LayoutSocket, LayoutView } from './container-layout'
import { orderedSockets, SOCKET_STATE_LABELS } from './container-layout'
import { DISPLAY_FRACTION_DIGITS, wToKw } from './device-utils'

export type SocketRow<TMiner extends ContainerMiner = ContainerMiner> = {
  rack: string
  socket: LayoutSocket<TMiner>
}

/**
 * One row per socket of a container, empty ones included, as numbers in the
 * units the headers name.
 *
 * Empty sockets are in on purpose: an export is what an operator reconciles
 * against a rack, and a missing row reads as a missing socket.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const SOCKET_CSV_COLUMNS: CsvColumn<SocketRow>[] = [
  { header: 'Rack', value: (row) => row.rack },
  { header: 'Position', value: (row) => row.socket.position },
  { header: 'Serial', value: (row) => row.socket.miner?.serial },
  { header: 'IP', value: (row) => row.socket.miner?.ip },
  { header: 'Status', value: (row) => SOCKET_STATE_LABELS[row.socket.state] },
  {
    header: 'Socket Power',
    // An unread PDU leaves the field empty rather than writing "unknown",
    // which a spreadsheet would count alongside "on" and "off".
    value: (row) => (row.socket.power === 'unknown' ? undefined : row.socket.power),
  },
  {
    header: `Current (${UNITS.AMPERE})`,
    value: (row) => csvNumber(row.socket.currentA ?? undefined, DISPLAY_FRACTION_DIGITS.CURRENT),
  },
  {
    header: `Consumption (${UNITS.POWER_KW})`,
    value: (row) =>
      csvNumber(
        row.socket.miner === null ? undefined : wToKw(row.socket.miner.powerW),
        DISPLAY_FRACTION_DIGITS.POWER_KW_MINER,
      ),
  },
  {
    header: `Hash rate (${UNITS.HASHRATE_TH_S})`,
    value: (row) => csvNumber(row.socket.miner?.hashrateThs, DISPLAY_FRACTION_DIGITS.HASHRATE_TH),
  },
  {
    header: `Power (${UNITS.PERCENT})`,
    value: (row) => row.socket.miner?.powerPct ?? undefined,
  },
  {
    header: `Inlet temperature (${UNITS.TEMPERATURE_C})`,
    value: (row) => csvNumber(row.socket.miner?.inletTempC, DISPLAY_FRACTION_DIGITS.TEMPERATURE),
  },
]

/**
 * The container's sockets in position order, each with its rack's name.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const socketRowsOf = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
): SocketRow<TMiner>[] => {
  const rackOf = new Map(
    layout.racks.flatMap((rack) => rack.sockets.map((socket) => [socket.position, rack.name])),
  )
  return orderedSockets(layout).map((socket) => ({
    rack: rackOf.get(socket.position) ?? '',
    socket,
  }))
}

/**
 * The export's file name: the container's id, which is already safe in one.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const socketCsvFileName = (layout: LayoutView): string =>
  `${layout.container.id}-sockets.csv`
