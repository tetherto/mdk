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
 * and a heatmap color where the tile is colored by a reading rather than by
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
  onSelectEmpty: ((socket: LayoutSocket<TMiner>) => void) | undefined
}

const SocketTile = <TMiner extends ContainerMiner>({
  socket,
  face,
  selected,
  onSelect,
  onSelectEmpty,
}: SocketTileProps<TMiner>) => {
  const label = describeSocket(socket, face)
  const position = <span className="mdk-socket__position">{socket.position}</span>
  const { miner } = socket

  if (miner === null) {
    const lines = face === undefined ? null : <SocketLines lines={face.lines} />

    // Pickable only when the consumer has something to show for an empty
    // socket. Then it is a button like any other, so it is in the tab order
    // and says whether it is picked.
    if (onSelectEmpty !== undefined) {
      return (
        <button
          type="button"
          className="mdk-socket"
          data-state={socket.state}
          data-power={socket.power}
          aria-label={label}
          aria-pressed={selected}
          onClick={() => onSelectEmpty(socket)}
        >
          {lines}
          {position}
        </button>
      )
    }

    // Otherwise it is not a button: there is nothing to select, and a
    // keyboard user tabbing a whole rack of them would reach nothing.
    return (
      <div
        className="mdk-socket"
        data-state={socket.state}
        data-power={socket.power}
        role="img"
        aria-label={label}
      >
        {lines}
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
  /**
   * Called with an empty socket when it is clicked. Given one, an empty socket
   * is a button like a filled one: in the tab order, `aria-pressed`, and drawn
   * with the same selected border. Omitted, an empty socket is a
   * non-interactive `role="img"` tile, which is what a view that only commands
   * miners (power adjustment) wants.
   */
  onSelectEmpty?: (socket: LayoutSocket<TMiner>) => void
  /**
   * Whether an empty socket is picked. Read only with `onSelectEmpty`.
   * @default () => false
   */
  isEmptySelected?: (socket: LayoutSocket<TMiner>) => boolean
  /** Additional class names. */
  className?: string
}

type SocketListProps<TMiner extends ContainerMiner> = Pick<
  SocketGridProps<TMiner>,
  'faceOf' | 'isSelected' | 'onSelect' | 'onSelectEmpty' | 'isEmptySelected'
> & { sockets: LayoutSocket<TMiner>[] }

const SocketList = <TMiner extends ContainerMiner>({
  sockets,
  faceOf,
  isSelected,
  onSelect,
  onSelectEmpty,
  isEmptySelected,
}: SocketListProps<TMiner>) => (
  <div className="mdk-socket-grid__sockets">
    {sockets.map((socket) => (
      <SocketTile
        key={socket.position}
        socket={socket}
        face={faceOf(socket)}
        selected={
          socket.miner === null
            ? onSelectEmpty !== undefined && isEmptySelected?.(socket) === true
            : isSelected(socket.miner)
        }
        onSelect={onSelect}
        onSelectEmpty={onSelectEmpty}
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
 * A tile is tinted by its miner's status, or by a heatmap color where the
 * view supplies one, and carries the socket's power state on its position
 * label. A socket holding a miner is a button that selects it; an empty one
 * is too when the consumer passes `onSelectEmpty`.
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
