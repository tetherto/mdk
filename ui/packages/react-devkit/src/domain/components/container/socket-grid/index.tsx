import { cn } from '@primitives'
import type { CSSProperties } from 'react'
import type { HeatColor } from '../../../utils/container-heat'
import {
  type ContainerMiner,
  type LayoutRack,
  type LayoutSocket,
  type LayoutView,
  minerNameOf,
  orderedSockets,
  SOCKET_STATE_LABELS,
  type SocketPower,
} from '../../../utils/container-layout'
import { DEFAULT_ZOOM, type Zoom } from '../socket-zoom-controls'

import './styles.scss'

/**
 * What one view shows on a socket tile: the lines above the position label,
 * and a heatmap colour where the tile is coloured by a reading rather than by
 * its miner's status.
 *
 * A face rather than a single value because the tabs show different numbers of
 * them — a layout tile carries the miner's power *and* the socket's current —
 * and because the view, not the grid, knows which.
 */
export type SocketFace = { lines: string[]; heat?: HeatColor }

const POWER_LABELS: Record<SocketPower, string | undefined> = {
  on: 'Socket On',
  off: 'Socket Off',
  unknown: undefined,
}

/**
 * The tile's accessible name. Everything the tile shows visually goes in,
 * including the face lines: a screen reader gets the same reading an operator
 * does, not just the socket's identity.
 */
const describeSocket = <TMiner extends ContainerMiner>(
  socket: LayoutSocket<TMiner>,
  face: SocketFace | undefined,
): string => {
  const power = POWER_LABELS[socket.power]
  const parts =
    socket.miner === null
      ? [`Socket ${socket.position}: no miner`]
      : [`Socket ${socket.position}`, minerNameOf(socket.miner), SOCKET_STATE_LABELS[socket.state]]
  return parts
    .concat(power === undefined ? [] : [power])
    .concat(face?.lines ?? [])
    .join(', ')
}

const SocketLines = ({ lines }: { lines: string[] }) => (
  <span className="mdk-socket__lines" aria-hidden="true">
    {lines.map((line, index) => (
      // The lines are a fixed list per view: their order is their identity.
      // oxlint-disable-next-line react/no-array-index-key -- positional by design
      <span key={index}>{line}</span>
    ))}
  </span>
)

type HeatStyle = CSSProperties & { '--mdk-socket-heat': string }

/**
 * A heat tile's fill and the ink its value reads in. The fill rides a custom
 * property rather than a class, because it is interpolated per reading and no
 * stylesheet can enumerate it.
 */
const heatAttributesOf = (heat: HeatColor | undefined) => {
  if (heat === undefined) return {}
  if (heat === 'none') return { 'data-heat': 'none' }
  const style: HeatStyle = { '--mdk-socket-heat': heat.fill }
  return { 'data-heat': heat.ink, style }
}

type SocketTileProps<TMiner extends ContainerMiner> = {
  socket: LayoutSocket<TMiner>
  face: SocketFace | undefined
  selected: boolean
  onSelect: (miner: TMiner) => void
}

const SocketTile = <TMiner extends ContainerMiner>({
  socket,
  face,
  selected,
  onSelect,
}: SocketTileProps<TMiner>) => {
  const label = describeSocket(socket, face)
  const position = <span className="mdk-socket__position">{socket.position}</span>
  const { miner } = socket

  // An empty socket is not a button: there is nothing to select, and a
  // keyboard user tabbing a whole rack of them would reach nothing.
  if (miner === null) {
    return (
      <div
        className="mdk-socket"
        data-state={socket.state}
        data-power={socket.power}
        role="img"
        aria-label={label}
      >
        {face === undefined ? null : <SocketLines lines={face.lines} />}
        {position}
      </div>
    )
  }

  return (
    <button
      type="button"
      className="mdk-socket"
      data-state={socket.state}
      data-power={socket.power}
      {...heatAttributesOf(face?.heat)}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(miner)}
    >
      <SocketLines lines={face?.lines ?? []} />
      {position}
    </button>
  )
}

export type SocketGridProps<TMiner extends ContainerMiner = ContainerMiner> = {
  /** The container, as a view: the grid reads its racks and its ordering. */
  layout: LayoutView<TMiner>
  /**
   * Socket size multiplier.
   * @default 1
   */
  zoom?: Zoom
  /**
   * One list of every socket in position order, instead of a column per rack.
   * @default false
   */
  ordered?: boolean
  /** What a tile shows; the view decides, so one grid serves all of them. */
  faceOf: (socket: LayoutSocket<TMiner>) => SocketFace | undefined
  /** Whether a miner is picked. A predicate, so one or many selections both fit. */
  isSelected: (miner: TMiner) => boolean
  /** Called with the miner of the socket that was clicked. */
  onSelect: (miner: TMiner) => void
  /** Additional class names. */
  className?: string
}

type SocketListProps<TMiner extends ContainerMiner> = Pick<
  SocketGridProps<TMiner>,
  'faceOf' | 'isSelected' | 'onSelect'
> & { sockets: LayoutSocket<TMiner>[] }

const SocketList = <TMiner extends ContainerMiner>({
  sockets,
  faceOf,
  isSelected,
  onSelect,
}: SocketListProps<TMiner>) => (
  <div className="mdk-socket-grid__sockets">
    {sockets.map((socket) => (
      <SocketTile
        key={socket.position}
        socket={socket}
        face={faceOf(socket)}
        selected={socket.miner !== null && isSelected(socket.miner)}
        onSelect={onSelect}
      />
    ))}
  </div>
)

const RackColumn = <TMiner extends ContainerMiner>({
  rack,
  ...list
}: Omit<SocketListProps<TMiner>, 'sockets'> & { rack: LayoutRack<TMiner> }) => (
  <section className="mdk-socket-grid__rack" aria-label={rack.name}>
    <h3 className="mdk-socket-grid__rack-name">{rack.name}</h3>
    <SocketList sockets={rack.sockets} {...list} />
  </section>
)

/**
 * The container's sockets: a column per rack, or one list in position order.
 * A tile is tinted by its miner's status, or by a heatmap colour where the
 * view supplies one, and carries the socket's power state on its position
 * label. A socket holding a miner is a button that selects it.
 *
 * One grid serves the layout, power adjustment and heatmap views: `faceOf`
 * swaps what the tiles say, so the three cannot drift apart.
 *
 * @category layout
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const SocketGrid = <TMiner extends ContainerMiner = ContainerMiner>({
  layout,
  zoom = DEFAULT_ZOOM,
  ordered = false,
  className,
  ...list
}: SocketGridProps<TMiner>) => (
  // `data-zoom` rather than an inline `zoom`: the scale has four fixed values,
  // so the stylesheet can hold all of them, and components here carry no
  // inline presentation.
  <div className={cn('mdk-socket-grid', className)} data-ordered={ordered} data-zoom={zoom}>
    {ordered ? (
      <SocketList sockets={orderedSockets(layout)} {...list} />
    ) : (
      layout.racks.map((rack) => <RackColumn key={rack.id} rack={rack} {...list} />)
    )}
  </div>
)

SocketGrid.displayName = 'SocketGrid'
