import {
  HEATMAP_METRIC_SPECS,
  HEATMAP_METRICS,
  heatmapMetricsOf,
  HeatScaleLegend,
  MetricGrid,
  NO_SOCKET_SELECTED,
  PanelHint,
  PanelSection,
  SidePanel,
  socketLabelOf,
  useHeatmap,
  useSocketSelection,
  Workbench,
} from '@tetherto/mdk-react-devkit/domain'
import { Button } from '@tetherto/mdk-react-devkit/primitives'
import type { JSX } from 'react'
import { DemoBlock } from '../../components/demo-block'
import { DemoPageHeader } from '../../components/demo-page-header'
import { exampleLayout } from './fixtures'

/** The heatmap view: the same grid, coloured by a reading instead of by status. */
const HeatmapViewDemo = (): JSX.Element => {
  const { metric, onMetricChange, scale, faceOf } = useHeatmap(exampleLayout)
  const { selected, isSelected, onSelect } = useSocketSelection(exampleLayout)

  return (
    <div className="mdk-socket-workbench__body">
      <Workbench
        layout={exampleLayout}
        faceOf={faceOf}
        isSelected={isSelected}
        onSelect={onSelect}
        actions={
          <>
            {HEATMAP_METRICS.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={option === metric ? 'primary' : 'secondary'}
                onClick={() => onMetricChange(option)}
              >
                {HEATMAP_METRIC_SPECS[option].label}
              </Button>
            ))}
          </>
        }
        legend={<HeatScaleLegend metric={metric} scale={scale} />}
      />
      <SidePanel
        title={exampleLayout.container.name}
        subtitle={selected === undefined ? NO_SOCKET_SELECTED : socketLabelOf(selected)}
      >
        <PanelSection title="Miner Metrics">
          {selected === undefined ? (
            <PanelHint>Select a socket to see its readings.</PanelHint>
          ) : (
            <MetricGrid rows={heatmapMetricsOf(selected.miner, Date.now())} />
          )}
        </PanelSection>
      </SidePanel>
    </div>
  )
}

/** The same grid, coloured by a reading rather than by status. */
export const ContainerHeatmapPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Heatmap"
      description="The same sockets, coloured by a reading — inlet temperature, hash rate, power — so an operator can see where a container runs hot."
    />

    <DemoBlock
      title="Heatmap view"
      description="The same grid and the same workbench, coloured by a reading instead of by status. The scale is anchored on the container's median, so one miner running away cannot push every other socket into one colour, and each fill carries the ink its value stays legible in."
    >
      <HeatmapViewDemo />
    </DemoBlock>
  </section>
)
