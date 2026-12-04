/**
 * Runnable example for PowerCommandControls: live on the left, and the
 * commands-off state on the right.
 */
import { PowerCommandControls } from '@tetherto/mdk-react-devkit'
import { useState } from 'react'

const MODES = ['sleep', 'low', 'normal', 'high'] as const

export const PowerCommandControlsExample = () => {
  const [sent, setSent] = useState<string | undefined>(undefined)

  return (
    <>
      <PowerCommandControls
        targetName="Container 1"
        supportedPowerModes={[...MODES]}
        currentMode="normal"
        currentPct={80}
        commandsEnabled
        // `send` is handed the target as well as the choice, so a consumer
        // dispatches to exactly what the confirmation named.
        command={{
          send: (choice, target) => setSent(JSON.stringify({ choice, target })),
          sending: false,
        }}
      />
      <PowerCommandControls
        targetName="Container 2"
        supportedPowerModes={[...MODES]}
        currentMode="normal"
        currentPct={80}
        commandsEnabled={false}
        command={{ send: () => undefined, sending: false }}
      />
      {sent === undefined ? null : <p>Sent: {sent}</p>}
    </>
  )
}
