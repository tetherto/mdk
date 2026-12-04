import {
  NO_SOCKET_SELECTED,
  PowerAdjustmentPanel,
  SidePanel,
  SocketLegend,
  usePowerAdjustment,
  usePowerSelection,
  Workbench,
} from '@tetherto/mdk-react-devkit/domain'
import { Button } from '@tetherto/mdk-react-devkit/primitives'
import type { JSX } from 'react'
import { DemoBlock } from '../../components/demo-block'
import { DemoPageHeader } from '../../components/demo-page-header'
import { useDemoToast } from '../../utils/use-demo-toast'
import { describeSent } from './demo-helpers'
import { exampleLayout } from './fixtures'

const PowerAdjustmentDemo = ({
  controlsSupported,
  unitNoun,
  maxPct,
}: { controlsSupported?: boolean; unitNoun?: string; maxPct?: number } = {}): JSX.Element => {
  const { showToast, ToasterSlot } = useDemoToast()
  // The grid stays wired the same either way: the selection itself goes inert,
  // so an unsupported unit cannot be left with miners nothing can clear.
  const selection = usePowerSelection(exampleLayout, { enabled: controlsSupported !== false })
  const adjustment = usePowerAdjustment(selection, {
    commandsEnabled: true,
    controlsSupported,
    maxPct,
    command: {
      send: (choice, target) => showToast(describeSent(choice, target), { variant: 'success' }),
      sending: false,
    },
  })
  const count = selection.miners.length

  return (
    <>
      <div className="mdk-socket-workbench__body">
        <Workbench
          layout={exampleLayout}
          actions={
            // Select all goes with the panel's controls on a unit that has
            // none: picking sockets is only worth doing in order to command
            // them, and the selection is inert here anyway.
            adjustment.controlsUnsupported ? undefined : (
              <>
                <Button
                  variant="secondary"
                  disabled={count === selection.selectableCount}
                  onClick={selection.onSelectAll}
                >
                  Select All
                </Button>
                <Button variant="secondary" disabled={count === 0} onClick={selection.onClear}>
                  Deselect All
                </Button>
              </>
            )
          }
          legend={<SocketLegend />}
          faceOf={() => undefined}
          isSelected={(miner) => selection.ids.has(miner.id)}
          onSelect={selection.onToggle}
        />
        <SidePanel
          title={exampleLayout.container.name}
          subtitle={count === 0 ? NO_SOCKET_SELECTED : adjustment.name}
        >
          <PowerAdjustmentPanel
            selection={selection}
            adjustment={adjustment}
            layout={exampleLayout}
            unitNoun={unitNoun}
          />
        </SidePanel>
      </div>
      <ToasterSlot />
    </>
  )
}

/** Pick sockets on the grid, then set their power percentage together. */
export const ContainerPowerAdjustmentPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Power Adjustment"
      description="Pick sockets on the grid and set their power percentage together, behind a confirmation that names exactly what is about to change."
    />

    <DemoBlock
      title="Power Adjustment"
      description="Pick sockets on the grid (offline ones cannot be picked), then set their percentage. The panel lists what is picked rack by rack, and Apply is off until something is."
    >
      <PowerAdjustmentDemo />
    </DemoBlock>

    <DemoBlock
      title="Power Adjustment — a site that allows overclocking"
      description="The ceiling comes from the deployment's contract, not from the devkit: the slider, the field and the tick marks all follow it. Apply still opens at full power."
    >
      <PowerAdjustmentDemo maxPct={200} />
    </DemoBlock>

    <DemoBlock
      title="Power Adjustment — unsupported unit"
      description="The slider, the field and Apply all go, and the consumer drops Select All with them: picking sockets is only worth doing in order to command them. The section heading stays so the panel does not vanish unexplained."
    >
      <PowerAdjustmentDemo controlsSupported={false} unitNoun="group" />
    </DemoBlock>
  </section>
)
