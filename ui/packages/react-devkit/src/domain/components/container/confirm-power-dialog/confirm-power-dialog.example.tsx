/**
 * Runnable example for ConfirmPowerDialog.
 */
import type { PowerChoice } from '@tetherto/mdk-react-devkit'
import { Button, ConfirmPowerDialog } from '@tetherto/mdk-react-devkit'
import { useState } from 'react'

export const ConfirmPowerDialogExample = () => {
  const [choice, setChoice] = useState<PowerChoice | undefined>(undefined)

  return (
    <>
      <Button onClick={() => setChoice({ kind: 'pct', pct: 80 })}>Set 80%</Button>
      <ConfirmPowerDialog
        choice={choice}
        targetName="Container 1"
        targetKind="container"
        onConfirm={() => setChoice(undefined)}
        onCancel={() => setChoice(undefined)}
      />
    </>
  )
}
