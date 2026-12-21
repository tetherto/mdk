import { ConsumptionBreakdown, ShareBar } from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'

import { ROWS, ROWS_WITHOUT_TOTAL, SLICES } from './consumption-breakdown-page.fixtures'

export const ConsumptionBreakdownPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Consumption Breakdown"
      description="How a site's power consumption splits between its meters: a bar of shares, then each source's kW and share of the total."
    />
    <DemoBlock
      title="Meters and what no meter covers"
      description="The slices add up to the whole; the table adds a row for the site meter's total."
    >
      <ConsumptionBreakdown slices={SLICES} rows={ROWS} />
    </DemoBlock>
    <DemoBlock
      title="A total with no reading"
      description="Leave `powerKw` and `sharePct` undefined on a row nothing measured: it shows a dash, not 0."
    >
      <ConsumptionBreakdown slices={SLICES} rows={ROWS_WITHOUT_TOTAL} />
    </DemoBlock>
    <DemoBlock
      title="In a narrow container"
      description="Under 600px the bar keeps the shares and leaves the names to the table."
    >
      <div className="demo-section__narrow-breakdown">
        <ConsumptionBreakdown slices={SLICES} rows={ROWS} />
      </div>
    </DemoBlock>
    <DemoBlock
      title="Share bar"
      description="`ShareBar` on its own, for a split without the table."
    >
      <ShareBar segments={SLICES} label="Share of consumption per source" fractionDigits={0} />
    </DemoBlock>
    <DemoBlock
      title="Share bar with nothing to split"
      description="With no share above zero the bar is an empty track."
    >
      <ShareBar
        segments={SLICES.map((slice) => ({ ...slice, sharePct: 0 }))}
        label="Share of consumption per source"
      />
    </DemoBlock>
  </section>
)
