import { cn, Typography } from '@primitives'
import type { SocketPower, SocketState } from '../../../utils/container-layout'
import {
  EMPTY_SOCKET,
  MINING_WITH_ERROR,
  SOCKET_STATE_LABELS,
} from '../../../utils/container-layout'

import './styles.scss'

/**
 * The states in the design's order, which is not the order they are declared
 * in: an operator reads the empty socket first and the fault states last.
 */
const STATE_KEYS: SocketState[] = [
  EMPTY_SOCKET,
  'offline',
  'error',
  'sleep',
  'normal',
  'low',
  'high',
  MINING_WITH_ERROR,
]

const POWER_KEYS: { power: SocketPower; label: string }[] = [
  { power: 'off', label: 'Socket Off' },
  { power: 'on', label: 'Socket On' },
]

export type SocketLegendProps = {
  /**
   * Sockets per state. With it each key carries its count; without it the
   * legend is the plain key the design shows.
   */
  stateCounts?: ReadonlyMap<SocketState, number>
  /** What the numbers on a socket tile mean, spelled out under the keys. */
  caption?: string
  /**
   * Wording for some or all of the state keys, for a site that names a state
   * differently ("Sleeping" for `sleep`). A state left out keeps the devkit's
   * label; the colors and order do not change.
   * @default SOCKET_STATE_LABELS
   */
  stateLabels?: Partial<Record<SocketState, string>>
  /** Additional class names. */
  className?: string
}

/**
 * What the colors in a `SocketGrid` mean: the strip behind a socket's
 * position says whether the PDU powers it, the tile says what its miner is
 * doing. Two scales, because they answer different questions — a powered
 * socket can hold a miner that is off.
 *
 * Every state is listed even at zero, so the legend reads the same from one
 * container to the next and an operator is never left wondering whether a
 * color exists.
 *
 * @category feedback
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const SocketLegend = ({
  stateCounts,
  caption,
  stateLabels,
  className,
}: SocketLegendProps) => (
  <div className={cn('mdk-socket-legend', className)}>
    <ul className="mdk-socket-legend__keys" aria-label="Legend">
      {POWER_KEYS.map(({ power, label }) => (
        <li key={power} className="mdk-socket-legend__key">
          <span className="mdk-socket-legend__swatch" data-power={power} aria-hidden="true" />
          {label}
        </li>
      ))}
      {STATE_KEYS.map((state) => (
        <li key={state} className="mdk-socket-legend__key">
          <span className="mdk-socket-legend__swatch" data-state={state} aria-hidden="true" />
          {stateLabels?.[state] ?? SOCKET_STATE_LABELS[state]}
          {stateCounts === undefined ? null : (
            <span className="mdk-socket-legend__count">{stateCounts.get(state) ?? 0}</span>
          )}
        </li>
      ))}
    </ul>
    {caption === undefined ? null : (
      <Typography variant="secondary" size="sm">
        {caption}
      </Typography>
    )}
  </div>
)

SocketLegend.displayName = 'SocketLegend'
