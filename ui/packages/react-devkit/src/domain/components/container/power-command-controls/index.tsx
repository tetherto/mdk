import {
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Typography,
} from '@primitives'
import { useEffect, useId, useState } from 'react'
import type { ContainerPowerMode } from '../../../utils/container-layout'
import { POWER_MODE_LABELS } from '../../../utils/container-layout'
import { formatPercent } from '../../../utils/device-utils'
import { ConfirmPowerDialog } from '../confirm-power-dialog'
import type { PowerChoice, PowerCommand, PowerTarget } from '../power-commands'
import {
  COMMANDS_OFF_MESSAGE,
  controlsUnsupportedMessage,
  POWER_PCT_OPTIONS,
  POWER_TARGET_KINDS,
} from '../power-commands'

import './styles.scss'

// The selects pick a command, they do not hold a value: they always show their
// placeholder, as in the design, and the current setting is marked in the list.
const NO_VALUE = ''
const CURRENT = ' (current)'

const WHOLE_CONTAINER: PowerTarget = { kind: POWER_TARGET_KINDS.CONTAINER }

export type PowerCommandControlsProps = {
  /** How the operator knows the target, e.g. "Container 1". */
  targetName: string
  /**
   * What a pick acts on — a whole container, or miners picked one by one.
   * Handed back to `command.send`, so the consumer dispatches to exactly what
   * the confirmation named.
   * @default { kind: 'container' }
   */
  target?: PowerTarget
  /**
   * Whether this kind of unit has power controls at all. `false` renders the
   * reason in their place rather than disabled selects — see the note in
   * USAGE.md on why that is not the same as `commandsEnabled: false`.
   * @default true
   */
  controlsSupported?: boolean
  /**
   * What the operator calls this unit, for the unsupported message.
   * @default 'container'
   */
  unitNoun?: string
  /** Only these modes are offered: vendors differ. */
  supportedPowerModes: ContainerPowerMode[]
  /** The target's mode now; null when its miners are mixed. */
  currentMode: ContainerPowerMode | null
  /** The target's percentage now; null when mixed or unknown. */
  currentPct: number | null
  /**
   * Offer "Set Power %" alongside the mode. Turn it off where the view sets
   * percentages some other way — a power-adjustment panel with a slider — so
   * the operator is not given two controls for one setting that disagree.
   * @default true
   */
  withPct?: boolean
  /** How to dispatch the command. The devkit owns no transport. */
  command: PowerCommand
  /**
   * Whether this site accepts commands at all. `undefined` means not known
   * yet — treated as off, so the controls never look live before the answer
   * arrives and then reject the first pick.
   */
  commandsEnabled: boolean | undefined
  /** Additional class names. */
  className?: string
}

/**
 * "Set Power Mode" and "Set Power %" for a container or a set of miners. A
 * pick asks for confirmation before anything is sent, because the command
 * changes live miners right away. Both selects are off while a command is on
 * its way, and on a site with commands disabled.
 *
 * On a unit that has no controls at all — `controlsSupported={false}` — the
 * selects are not rendered; the reason takes their place.
 *
 * @category actions
 * @domain mining-operations
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const PowerCommandControls = ({
  targetName,
  target = WHOLE_CONTAINER,
  controlsSupported = true,
  unitNoun,
  supportedPowerModes,
  currentMode,
  currentPct,
  withPct = true,
  command,
  commandsEnabled,
  className,
}: PowerCommandControlsProps) => {
  const [pending, setPending] = useState<PowerChoice | undefined>(undefined)
  const commandsOff = commandsEnabled === false
  // The hint goes to assistive tech as well: a `title` only shows on hover.
  const hintId = useId()
  const describedBy = commandsOff ? hintId : undefined
  const disabled = !controlsSupported || commandsEnabled !== true || command.sending

  // A confirmation can sit open while the answer changes underneath it: a site
  // config refetch turns commands off, or another command starts. Disabling
  // the selects does not reach the dialog, so the pick is dropped as soon as
  // it stops being allowed, and Apply re-checks before it sends.
  useEffect(() => {
    if (disabled) setPending(undefined)
  }, [disabled])

  const confirm = (choice: PowerChoice) => {
    setPending(undefined)
    if (disabled) return
    command.send(choice, target)
  }

  // Not "disabled": this unit has no controls and never will, so there is
  // nothing to grey out and nothing to wait for. Two dead selects on every
  // card would read as a site-wide outage — which is what `commandsEnabled`
  // means — so the reason stands in their place instead.
  if (!controlsSupported) {
    return (
      <div
        className={cn(
          'mdk-power-command-controls',
          'mdk-power-command-controls--unsupported',
          className,
        )}
      >
        <Typography variant="secondary" size="sm">
          {controlsUnsupportedMessage(unitNoun)}
        </Typography>
      </div>
    )
  }

  return (
    <div
      className={cn(
        'mdk-power-command-controls',
        disabled && 'mdk-power-command-controls--disabled',
        className,
      )}
      title={commandsOff ? COMMANDS_OFF_MESSAGE : undefined}
    >
      <Select
        value={NO_VALUE}
        disabled={disabled || supportedPowerModes.length === 0}
        onValueChange={(mode) => {
          const picked = supportedPowerModes.find((supported) => supported === mode)
          if (picked !== undefined) setPending({ kind: 'mode', mode: picked })
        }}
      >
        <SelectTrigger
          aria-label={`Set power mode of ${targetName}`}
          aria-describedby={describedBy}
        >
          <SelectValue placeholder="Set Power Mode" />
        </SelectTrigger>
        <SelectContent>
          {supportedPowerModes.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {POWER_MODE_LABELS[mode]}
              {mode === currentMode ? CURRENT : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {withPct ? (
        <Select
          value={NO_VALUE}
          disabled={disabled}
          onValueChange={(value) => setPending({ kind: 'pct', pct: Number(value) })}
        >
          <SelectTrigger
            aria-label={`Set power percentage of ${targetName}`}
            aria-describedby={describedBy}
          >
            <SelectValue placeholder="Set Power %" />
          </SelectTrigger>
          <SelectContent>
            {POWER_PCT_OPTIONS.map((pct) => (
              <SelectItem key={pct} value={String(pct)}>
                {formatPercent(pct)}
                {pct === currentPct ? CURRENT : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {commandsOff ? (
        <span id={hintId} className="mdk-power-command-controls__hint">
          {COMMANDS_OFF_MESSAGE}
        </span>
      ) : null}
      <ConfirmPowerDialog
        choice={pending}
        targetName={targetName}
        targetKind={target.kind}
        onConfirm={confirm}
        onCancel={() => setPending(undefined)}
      />
    </div>
  )
}

PowerCommandControls.displayName = 'PowerCommandControls'
