import type { PowerChoice, PowerTarget } from '@tetherto/mdk-react-devkit/domain'
import { POWER_TARGET_KINDS, PowerCommandControls } from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'
import { useDemoToast } from '../../utils/use-demo-toast'

const MODES = ['sleep', 'low', 'normal', 'high'] as const

/**
 * A command carries both halves: what to set, and what to set it on. Said in
 * words rather than dumped as JSON — the demo sits inside a card, and a blob
 * of braces stretched it to twice its width.
 */
export const describeSent = (choice: PowerChoice, target: PowerTarget): string => {
  const setting = choice.kind === 'mode' ? choice.mode : `${choice.pct}%`
  const to =
    target.kind === POWER_TARGET_KINDS.MINERS
      ? `${target.minerIds.length} miner(s)`
      : 'the container'
  return `Set ${to} to ${setting}`
}

type ControlsDemoProps = { enabled: boolean; controlsSupported?: boolean; unitNoun?: string }

/** The command selects on their own, and inside a container card's controls slot. */
export const PowerControlsDemo = ({
  enabled,
  controlsSupported,
  unitNoun,
}: ControlsDemoProps): JSX.Element => {
  const { showToast, ToasterSlot } = useDemoToast()

  return (
    <>
      <PowerCommandControls
        targetName={enabled ? 'Container 1' : 'Container 2'}
        supportedPowerModes={[...MODES]}
        currentMode="normal"
        currentPct={80}
        commandsEnabled={enabled}
        controlsSupported={controlsSupported}
        unitNoun={unitNoun}
        command={{
          send: (choice, target) => showToast(describeSent(choice, target), { variant: 'success' }),
          sending: false,
        }}
      />
      <ToasterSlot />
    </>
  )
}
