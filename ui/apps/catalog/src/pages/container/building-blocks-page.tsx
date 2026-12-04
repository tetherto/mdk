import type { ContainerDetailTab } from '@tetherto/mdk-react-devkit/domain'
import {
  ContainerDetailTabs,
  layoutMetricsOf,
  MetricGrid,
  NO_SOCKET_SELECTED,
  PanelHint,
  PanelSection,
  SidePanel,
  SocketLegend,
  socketStateCountsOf,
} from '@tetherto/mdk-react-devkit/domain'
import { type JSX, useState } from 'react'
import { DemoBlock } from '../../components/demo-block'
import { DemoPageHeader } from '../../components/demo-page-header'
import { exampleLayout, exampleMiner } from './fixtures'

const DETAIL_TABS: ContainerDetailTab[] = [
  { id: 'layout', label: 'Layout', content: <p>The socket grid.</p> },
  { id: 'power', label: 'Power Adjustment', content: <p>Pick miners, set a percentage.</p> },
  { id: 'charts', label: 'Charts', content: <p>Hash rate and power over time.</p> },
  { id: 'heatmap', label: 'Heatmap', content: <p>Inlet temperature per socket.</p> },
]

/** More tabs than fit, as a phone shows them: the strip scrolls sideways. */
const CROWDED_TABS: ContainerDetailTab[] = [
  ...DETAIL_TABS,
  { id: 'pdu', label: 'PDU', content: <p>Each socket's current.</p> },
  { id: 'firmware', label: 'Firmware', content: <p>What each miner is running.</p> },
  { id: 'alerts', label: 'Alerts', content: <p>What is wrong right now.</p> },
  { id: 'maintenance', label: 'Maintenance', content: <p>Visits and replacements.</p> },
  { id: 'pools', label: 'Mining Pools', content: <p>Where the hash goes.</p> },
]

type DetailTabsDemoProps = { tabs?: ContainerDetailTab[]; startOn?: string }

const DetailTabsDemo = ({
  tabs = DETAIL_TABS,
  startOn = 'layout',
}: DetailTabsDemoProps): JSX.Element => {
  const [activeTab, setActiveTab] = useState(startOn)

  return <ContainerDetailTabs activeTab={activeTab} onTabChange={setActiveTab} tabs={tabs} />
}

/** The parts the layout, power and heatmap views are assembled from. */
export const ContainerBuildingBlocksPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Building Blocks"
      description="The pieces the layout, power-adjustment and heatmap views are assembled from — the tabs that frame them, the key under the grid, and the column beside it."
    />

    <DemoBlock
      title="Container Detail Tabs"
      description="Controlled and router-agnostic: the consumer holds the active tab and decides whether it lives in the URL."
    >
      <DetailTabsDemo />
    </DemoBlock>

    <DemoBlock
      title="Container Detail Tabs — more tabs than fit"
      description="The strip keeps its active tab in view itself, so a consumer wires no ref. This one opens on Mining Pools, the last tab: narrow the window until the strip scrolls and reload — it scrolls just far enough to show it, which is what a link straight to a late tab needs on a phone."
    >
      <div className="demo-section__narrow">
        <DetailTabsDemo tabs={CROWDED_TABS} startOn="pools" />
      </div>
    </DemoBlock>

    <DemoBlock
      title="Socket Legend"
      description="Both of the grid's scales: the strip behind a socket's position says whether the PDU powers it, the tile says what its miner is doing. Counts are optional — the design's key carries none, a consumer holding socketStateCountsOf can pass them."
    >
      <SocketLegend stateCounts={socketStateCountsOf(exampleLayout.racks)} />
      <SocketLegend caption="Without counts, as the design draws it." />
    </DemoBlock>

    <DemoBlock
      title="Side Panel"
      description="The column beside the grid. It stays put with nothing selected — a panel that comes and goes reflows the grid under the operator's cursor on every click."
    >
      <SidePanel title="Container 1" subtitle={NO_SOCKET_SELECTED}>
        <PanelSection title="Miner Metrics">
          <PanelHint>Select a socket to see its miner.</PanelHint>
        </PanelSection>
      </SidePanel>
      <SidePanel title="Container 1" subtitle={`Rack 1 · Socket ${exampleMiner.position}`}>
        <PanelSection title="Miner Metrics">
          <MetricGrid rows={layoutMetricsOf(exampleMiner)} />
        </PanelSection>
      </SidePanel>
    </DemoBlock>
  </section>
)
