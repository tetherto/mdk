import type { LayoutSocket, SocketFace } from '@tetherto/mdk-react-devkit/domain'
import {
  formatCurrentA,
  formatMinerPowerKw,
  layoutMetricsOf,
  MetricGrid,
  NO_SOCKET_SELECTED,
  PanelHint,
  PanelSection,
  SidePanel,
  socketCsvFileName,
  socketLabelOf,
  SocketLegend,
  socketRowsOf,
  socketStateCountsOf,
  useSocketSelection,
  Workbench,
} from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'
import { DemoBlock } from '../../components/demo-block'
import { DemoPageHeader } from '../../components/demo-page-header'
import { useDemoToast } from '../../utils/use-demo-toast'
import { exampleLayout } from './fixtures'

/** What a layout tile shows: the miner's power, then the socket's current. */
const layoutFaceOf = ({ miner, currentA }: LayoutSocket): SocketFace | undefined => {
  const current = currentA === null ? '- A' : formatCurrentA(currentA)
  if (miner === null) return currentA === null ? undefined : { lines: [current] }
  return { lines: [formatMinerPowerKw(miner.powerW), current] }
}

/** The layout view: the workbench, with the selected miner's readings beside it. */
const LayoutViewDemo = (): JSX.Element => {
  const { showToast, ToasterSlot } = useDemoToast()
  const { selected, isSelected, onSelect } = useSocketSelection(exampleLayout)

  return (
    <div className="mdk-socket-workbench__body">
      <Workbench
        layout={exampleLayout}
        faceOf={layoutFaceOf}
        isSelected={isSelected}
        onSelect={onSelect}
        legend={<SocketLegend stateCounts={socketStateCountsOf(exampleLayout.racks)} />}
        // Writing the file is the consumer's: the devkit builds the text only.
        onExport={() =>
          showToast(
            `${socketCsvFileName(exampleLayout)} — ${socketRowsOf(exampleLayout).length} rows`,
          )
        }
        onPrint={() => showToast('The consumer decides what printing means')}
      />
      <SidePanel
        title={exampleLayout.container.name}
        subtitle={selected === undefined ? NO_SOCKET_SELECTED : socketLabelOf(selected)}
      >
        <PanelSection title="Miner Metrics">
          {selected === undefined ? (
            <PanelHint>Select a socket to see its miner.</PanelHint>
          ) : (
            <MetricGrid rows={layoutMetricsOf(selected.miner)} />
          )}
        </PanelSection>
      </SidePanel>
      <ToasterSlot />
    </div>
  )
}

/** The container's sockets as they are laid out, each tile saying what its miner is doing. */
export const ContainerLayoutPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Layout"
      description="The socket workbench: one container's racks and sockets, each tile coloured by what its miner is doing, with that miner's readings beside it."
    />

    <DemoBlock
      title="Layout view"
      description="The workbench: the container's efficiency, the grid's tools, the grid and its key, with the selected miner beside it. A tile carries the miner's power and the socket's current; the strip behind its position says whether the PDU powers it. Export and Print are the consumer's, so they are callbacks — the devkit builds the CSV text and nothing else."
    >
      <LayoutViewDemo />
    </DemoBlock>
  </section>
)
