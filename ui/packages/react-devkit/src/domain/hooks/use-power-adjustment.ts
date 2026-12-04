import { useEffect, useState } from 'react'
import type { PowerChoice, PowerCommand } from '../components/container/power-commands'
import { POWER_TARGET_KINDS } from '../components/container/power-commands'
import type { ContainerMiner } from '../utils/container-layout'
import {
  clampPct,
  DEFAULT_PCT,
  parsePctInput,
  PCT_MAX,
  selectionNameOf,
  sharedPctOf,
} from '../utils/power-adjustment'
import type { PowerSelection } from './use-power-selection'

export type PowerAdjustment = {
  /** The percentage Apply sends. */
  pct: number
  /**
   * The highest percentage this site accepts. The panel reads it from here
   * rather than taking its own prop, so a slider cannot offer a value the hook
   * would clamp away.
   */
  maxPct: number
  onSlide: (pct: number) => void
  /** The number field's text: what the operator is typing, else the percentage. */
  fieldText: string
  onFieldChange: (text: string) => void
  onFieldBlur: VoidFunction
  /** How the panel and the confirmation name the picked miners. */
  name: string
  /** The percentage the picked miners share; null when they differ or none is picked. */
  sharedPct: number | null
  canApply: boolean
  commandsOff: boolean
  /**
   * Whether this unit has no power controls at all. The panel reads it from
   * here rather than taking its own prop, so what it renders and what the hook
   * will dispatch cannot disagree.
   */
  controlsUnsupported: boolean
  sending: boolean
  /** The command waiting for a yes in the confirmation. */
  pending: PowerChoice | undefined
  onApply: VoidFunction
  onConfirm: (choice: PowerChoice) => void
  onCancel: VoidFunction
}

export type PowerAdjustmentOptions = {
  /**
   * Whether this site accepts commands. `undefined` means not known yet —
   * treated as off, so Apply never looks live before the answer arrives.
   */
  commandsEnabled: boolean | undefined
  /**
   * Whether this kind of unit has power controls at all. `false` is not a
   * presentation detail — Apply is refused here too, so a consumer holding an
   * `adjustment` cannot dispatch past a panel that renders no controls.
   * @default true
   */
  controlsSupported?: boolean
  /**
   * The highest percentage this site accepts. A deployment whose contract
   * allows overclocking reports more than 100 here; the slider, the field and
   * the tick marks all follow it.
   * @default 100
   */
  maxPct?: number
  /** How to dispatch the command. The devkit owns no transport. */
  command: PowerCommand
}

/**
 * The state behind a power-adjustment panel: the percentage from the slider or
 * the field, the confirmation step, and whether Apply can run.
 *
 * The hook owns the state machine and nothing else — it is handed `command`
 * rather than reaching for a client, so the devkit never learns how a
 * particular app dispatches.
 *
 * @category actions
 * @domain mining-operations
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const usePowerAdjustment = <TMiner extends ContainerMiner>(
  selection: PowerSelection<TMiner>,
  { commandsEnabled, controlsSupported = true, maxPct = PCT_MAX, command }: PowerAdjustmentOptions,
): PowerAdjustment => {
  // Full power, not the ceiling: opening the panel on an overclocking site
  // must not stage an overclock nobody asked for.
  const [pct, setPct] = useState(() => clampPct(DEFAULT_PCT, maxPct))
  // Undefined while the field shows the percentage itself; set while typing.
  const [typed, setTyped] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState<PowerChoice | undefined>(undefined)

  const miners = selection.miners
  const name = selectionNameOf(miners)
  const canSend = controlsSupported && commandsEnabled === true && !command.sending
  // Permission is not enough: the command also needs something to act on. The
  // selection empties underneath an open confirmation whenever the last picked
  // miner goes offline, because `usePowerSelection` drops it on the next
  // layout — and a dialog reading "Set 0 miners to 80%?" must not be able to
  // send. Both the effect below and `onConfirm` gate on this, not on `canSend`.
  const canConfirm = canSend && miners.length > 0

  // A confirmation can sit open while the answer changes underneath it: a site
  // config refetch turns commands off, another command starts, or the pick
  // drains away. Apply being disabled does not reach an already-open dialog,
  // so the pick is dropped as soon as it stops being allowed.
  useEffect(() => {
    if (!canConfirm) setPending(undefined)
  }, [canConfirm])

  // The ceiling can change under an open panel too — a contract refetch, or a
  // consumer moving between sites without unmounting. A value entered under a
  // 200% ceiling must not survive a drop to 100, and nor must a confirmation
  // that already names it.
  useEffect(() => {
    setPct((current) => clampPct(current, maxPct))
    setTyped(undefined)
    setPending(undefined)
  }, [maxPct])

  return {
    pct,
    maxPct,
    onSlide: (next) => {
      setTyped(undefined)
      setPct(clampPct(next, maxPct))
    },
    fieldText: typed ?? String(pct),
    onFieldChange: (text) => {
      setTyped(text)
      const parsed = parsePctInput(text, maxPct)
      if (parsed !== undefined) setPct(parsed)
    },
    onFieldBlur: () => setTyped(undefined),
    name,
    sharedPct: miners.length === 0 ? null : sharedPctOf(miners),
    canApply: canConfirm,
    // An unsupported unit says only that: "commands are off" alongside it
    // would suggest a setting that could come back on.
    commandsOff: controlsSupported && commandsEnabled === false,
    controlsUnsupported: !controlsSupported,
    sending: command.sending,
    pending,
    onApply: () => setPending({ kind: 'pct', pct }),
    onConfirm: (choice) => {
      setPending(undefined)
      // Re-checked here too: the dialog may have been open when this flipped.
      if (!canConfirm) return
      // And the ceiling may have dropped while it was open. Sending a value
      // the site does not allow is the one thing this hook exists to prevent,
      // so a choice out of range is refused rather than quietly clamped —
      // clamping would send something other than what the dialog named.
      if (choice.kind === 'pct' && clampPct(choice.pct, maxPct) !== choice.pct) return
      // The miners go with the choice, so the consumer sends to exactly the
      // set the confirmation named instead of closing over its own copy.
      command.send(choice, {
        kind: POWER_TARGET_KINDS.MINERS,
        minerIds: miners.map((miner) => miner.id),
      })
    },
    onCancel: () => setPending(undefined),
  }
}
