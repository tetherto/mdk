/**
 * Runnable example for SocketGrid: the status grid with the selected miner's
 * panel, wired the way a layout view wires them.
 */
import type { LayoutSocket, SocketFace, Zoom } from '@tetherto/mdk-react-devkit'
import {
  DEFAULT_ZOOM,
  formatCurrentA,
  formatMinerPowerKw,
  layoutMetricsOf,
  MetricGrid,
  NO_SOCKET_SELECTED,
  PanelHint,
  PanelSection,
  SidePanel,
  SocketGrid,
  socketLabelOf,
  SocketZoomControls,
  useSocketSelection,
} from '@tetherto/mdk-react-devkit'
import { useState } from 'react'
import { exampleLayout } from '../container-fixtures.example'

const FALLBACK_CURRENT = '- A'

/** What a layout tile shows: the miner's power, then the socket's current. */
const layoutFaceOf = ({ miner, currentA }: LayoutSocket): SocketFace | undefined => {
  const current = currentA === null ? FALLBACK_CURRENT : formatCurrentA(currentA)
  if (miner === null) return currentA === null ? undefined : { lines: [current] }
  return { lines: [formatMinerPowerKw(miner.powerW), current] }
}

export const SocketGridExample = () => {
  const [zoom, setZoom] = useState<Zoom>(DEFAULT_ZOOM)
  const { selected, isSelected, onSelect } = useSocketSelection(exampleLayout)

  return (
    <div className="mdk-socket-workbench">
      <SocketZoomControls zoom={zoom} onZoomChange={setZoom} />
      <div className="mdk-socket-workbench__body">
        <SocketGrid
          layout={exampleLayout}
          zoom={zoom}
          faceOf={layoutFaceOf}
          isSelected={isSelected}
          onSelect={onSelect}
        />
        {/* Picking the selected miner again clears it, so the panel's close
            button and the grid agree on what dismissing means. */}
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
    </div>
  )
}
