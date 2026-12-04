/**
 * Runnable example for PowerAdjustmentPanel, wired to the two hooks that own
 * its state and sitting in the SidePanel it is written for.
 */
import {
  isSelectableMiner,
  NO_SOCKET_SELECTED,
  PowerAdjustmentPanel,
  SidePanel,
  SocketGrid,
  usePowerAdjustment,
  usePowerSelection,
} from '@tetherto/mdk-react-devkit'
import { exampleLayout } from '../container-fixtures.example'

// This site's contract allows overclocking, so the slider runs past full power.
const MAX_PCT = 200

export const PowerAdjustmentPanelExample = () => {
  const selection = usePowerSelection(exampleLayout)
  const adjustment = usePowerAdjustment(selection, {
    commandsEnabled: true,
    maxPct: MAX_PCT,
    command: { send: () => undefined, sending: false },
  })
  const count = selection.miners.length

  return (
    <div className="mdk-socket-workbench__body">
      <SocketGrid
        layout={exampleLayout}
        faceOf={() => undefined}
        isSelected={(miner) => selection.ids.has(miner.id)}
        onSelect={(miner) => {
          if (isSelectableMiner(miner)) selection.onToggle(miner)
        }}
      />
      <SidePanel
        title={exampleLayout.container.name}
        subtitle={count === 0 ? NO_SOCKET_SELECTED : adjustment.name}
      >
        <PowerAdjustmentPanel
          selection={selection}
          adjustment={adjustment}
          layout={exampleLayout}
        />
      </SidePanel>
    </div>
  )
}
