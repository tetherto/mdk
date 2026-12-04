import { useEffect, useState } from 'react'
import type { ContainerMiner, LayoutView } from '../utils/container-layout'
import { isSelectableMiner, selectableMiners, selectedMinersOf } from '../utils/power-adjustment'

export type PowerSelection<TMiner extends ContainerMiner = ContainerMiner> = {
  /** The picked miners as the latest layout reports them, in layout order. */
  miners: TMiner[]
  ids: ReadonlySet<string>
  onToggle: (miner: TMiner) => void
  onSelectAll: VoidFunction
  onClear: VoidFunction
  /** How many miners Select all would pick. */
  selectableCount: number
}

export type PowerSelectionOptions = {
  /**
   * Whether picking miners leads anywhere. `false` makes the whole selection
   * inert — nothing can be picked and `miners` stays empty — for a unit whose
   * controls are unsupported, where a selection would be a dead end.
   * @default true
   */
  enabled?: boolean
}

/**
 * The miners picked on a power-adjustment grid: one click adds a miner,
 * another removes it.
 *
 * A miner a command cannot reach is never held. It is rejected on the way in,
 * and dropped as soon as it stops being reachable — so a pick that is hidden
 * from the grid cannot quietly come back when the miner comes online again and
 * end up in a bulk command the operator never asked for.
 *
 * Pass `{ enabled: false }` alongside `controlsSupported={false}`. Selecting
 * miners on a unit that cannot be commanded leads nowhere, and the panel that
 * would offer Deselect all is not rendered — so without this the grid keeps
 * outlining miners the operator has no way to clear.
 *
 * @category actions
 * @domain mining-operations
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const usePowerSelection = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
  { enabled = true }: PowerSelectionOptions = {},
): PowerSelection<TMiner> => {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const selectable = enabled ? selectableMiners(layout) : []
  const miners = enabled ? selectedMinersOf(layout, picked) : []

  // Forget ids the latest layout can no longer reach, so the stored set never
  // outlives what the grid shows. Same-size check keeps this from looping.
  const reachable = selectable.map((miner) => miner.id).join(',')
  useEffect(() => {
    setPicked((current) => {
      const allowed = new Set(reachable === '' ? [] : reachable.split(','))
      const next = new Set([...current].filter((id) => allowed.has(id)))
      return next.size === current.size ? current : next
    })
  }, [reachable])

  const onToggle = (miner: TMiner) => {
    // Nothing can act on this unit, so a pick would only leave an outline the
    // operator cannot clear: the panel with Deselect all is not rendered.
    if (!enabled) return
    // An offline miner cannot take a command, so picking one is a no-op rather
    // than a selection the grid then hides.
    if (!isSelectableMiner(miner)) return
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(miner.id)) next.delete(miner.id)
      else next.add(miner.id)
      return next
    })
  }

  return {
    miners,
    ids: new Set(miners.map((miner) => miner.id)),
    onToggle,
    onSelectAll: () => setPicked(new Set(selectable.map((miner) => miner.id))),
    onClear: () => setPicked(new Set()),
    selectableCount: selectable.length,
  }
}
