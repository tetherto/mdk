/**
 * Runnable example for SidePanel: the container, where the selection sits, and
 * a section of the selected miner's readings.
 */
import {
  layoutMetricsOf,
  MetricGrid,
  NO_SOCKET_SELECTED,
  PanelHint,
  PanelSection,
  SidePanel,
  socketLabelOf,
  useSocketSelection,
} from '@tetherto/mdk-react-devkit'
import { exampleLayout } from '../container-fixtures.example'

export const SidePanelExample = () => {
  const { selected } = useSocketSelection(exampleLayout)

  return (
    <SidePanel
      title={exampleLayout.container.name}
      subtitle={selected === undefined ? NO_SOCKET_SELECTED : socketLabelOf(selected)}
    >
      <PanelSection title="Miner Metrics">
        {selected === undefined ? (
          <PanelHint>Select a socket on the grid to see its miner.</PanelHint>
        ) : (
          <MetricGrid rows={layoutMetricsOf(selected.miner)} />
        )}
      </PanelSection>
    </SidePanel>
  )
}
