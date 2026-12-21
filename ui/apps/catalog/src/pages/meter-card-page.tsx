import { MeterCard } from '@tetherto/mdk-react-devkit/domain'
import { ValueWithUnit } from '@tetherto/mdk-react-devkit/primitives'
import type { JSX } from 'react'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'

import { METERS } from './meter-card-page.fixtures'

export const MeterCardPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Meter Card"
      description="One power meter as a panel: its colour key and name, the container it measures, a headline figure and a short list of further figures."
    />
    <DemoBlock
      title="A row of meters"
      description="Each card takes formatted figures. `color` keys the card to its slice in a Consumption Breakdown."
    >
      <div className="demo-section__meter-grid">
        {METERS.map((meter) => (
          <MeterCard key={meter.name} {...meter} />
        ))}
      </div>
    </DemoBlock>
    <DemoBlock
      title="Headline only"
      description="`caption` and `metrics` are optional, and a missing reading is passed as the fallback dash."
    >
      <div className="demo-section__meter-grid">
        <MeterCard name="PM-05" headline={{ label: 'Efficiency', value: '-', unit: 'W/TH/s' }} />
      </div>
    </DemoBlock>
    <DemoBlock
      title="Value with unit"
      description="The headline figure on its own: `ValueWithUnit` sets a value large with its unit small beside it."
    >
      <ValueWithUnit value="1.684" unit="MW" />
    </DemoBlock>
  </section>
)
