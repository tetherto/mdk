/**
 * Runnable example for Workbench: the grid, its tools and its key, with the
 * selected miner's panel beside it — the way a layout view wires them.
 */
import type { LayoutSocket, SocketFace } from '@tetherto/mdk-react-devkit'
import {
  formatCurrentA,
  formatMinerPowerKw,
  layoutMetricsOf,
  MetricGrid,
  NO_SOCKET_SELECTED,
  PanelHint,
  PanelSection,
  SidePanel,
  SocketLegend,
  socketLabelOf,
  useSocketSelection,
  Workbench,
} from '@tetherto/mdk-react-devkit'
import { exampleLayout } from '../container-fixtures.example'

const FALLBACK_CURRENT = '- A'

/** What a layout tile shows: the miner's power, then the socket's current. */
const layoutFaceOf = ({ miner, currentA }: LayoutSocket): SocketFace | undefined => {
  const current = currentA === null ? FALLBACK_CURRENT : formatCurrentA(currentA)
  if (miner === null) return currentA === null ? undefined : { lines: [current] }
  return { lines: [formatMinerPowerKw(miner.powerW), current] }
}

export const WorkbenchExample = () => {
  const { selected, isSelected, onSelect } = useSocketSelection(exampleLayout)

  return (
    <div className="mdk-socket-workbench__body">
      <Workbench
        layout={exampleLayout}
        faceOf={layoutFaceOf}
        isSelected={isSelected}
        onSelect={onSelect}
        legend={<SocketLegend caption="Tiles show the miner's power and the socket's current." />}
        // Exporting is the consumer's: it owns the file name and the download.
        onExport={() => console.log('export the sockets')}
        onPrint={() => console.log('print the grid')}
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
    </div>
  )
}
