import { useState } from 'react'
import type { ContainerMiner, LayoutView, PlacedMiner } from '../utils/container-layout'
import { placeMiner } from '../utils/container-layout'

export type SocketSelection<TMiner extends ContainerMiner = ContainerMiner> = {
  /** The picked miner and its rack as the latest layout reports them; undefined when none is. */
  selected: PlacedMiner<TMiner> | undefined
  isSelected: (miner: TMiner) => boolean
  onSelect: (miner: TMiner) => void
}

/**
 * The miner picked on a socket grid, and the rack it sits in, for the panel
 * beside the grid.
 *
 * Only the miner's **id** is held: the miner itself is read back out of the
 * latest layout on every render, so its panel follows the refresh rather than
 * freezing at the readings it had when it was clicked, and clears itself if
 * the miner leaves the container.
 *
 * Picking the selected miner again clears it, so an operator can dismiss the
 * panel from the grid without hunting for a close button.
 *
 * @category actions
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const useSocketSelection = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
): SocketSelection<TMiner> => {
  const [selectedMinerId, setSelectedMinerId] = useState<string | undefined>(undefined)
  const selected = placeMiner(layout, selectedMinerId)

  return {
    selected,
    isSelected: (miner) => miner.id === selected?.miner.id,
    onSelect: (miner) =>
      setSelectedMinerId((current) => (current === miner.id ? undefined : miner.id)),
  }
}
