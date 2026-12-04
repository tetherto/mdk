import {
  Button,
  ChartContainer,
  CollapseIcon,
  EmptyState,
  ExpandIcon,
  PlugIcon,
  Spinner,
} from '@tetherto/mdk-react-devkit/primitives'

import { type JSX, useState } from 'react'
import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'
import './chart-container-page.scss'

export const ChartContainerPage = (): JSX.Element => {
  const [expanded, setExpanded] = useState(false)
  return (
    <section className="demo-section chart-container-page">
      <DemoPageHeader
        title="Chart Container"
        description="Wrapper for chart content with loading, error and empty states."
      />
      <DemoBlock title="States">
        <div className="chart-container-page__states">
          <ChartContainer title="Loading" loading>
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
          <ChartContainer title="Empty" empty emptyMessage="No data for this period">
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
        </div>
      </DemoBlock>
      <DemoBlock
        title="Error"
        description="`error` replaces the chart: a string shows as an ErrorCard titled “Could not load”, any element as it is. Pass the `message` of an error `QueryView`."
      >
        <div className="chart-container-page__states">
          <ChartContainer
            title="Error message"
            error="Nothing serves /apps/reporting/hashrate (HTTP 404). The Gateway is up, but no app runtime serves this route."
          >
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
          <ChartContainer
            title="Error element"
            error={
              <EmptyState
                image={<PlugIcon size={32} />}
                description="No pool is wired."
                action={<span className="demo-section__text-primary">Wire your pool</span>}
              />
            }
          >
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
        </div>
      </DemoBlock>
      <DemoBlock
        title="Labelled value and a header that wraps"
        description="`highlightedValue.label` names the value above it. When the title and the header controls don't fit on one line, the controls drop under the title; narrow the window to see it. The expand toggle is a `ghost` icon button."
      >
        <div className="chart-container-page__states">
          <ChartContainer
            title="Site hashrate across every container and pool"
            highlightedValue={{ label: 'Average', value: '3.59', unit: 'PH/s' }}
            legendData={[{ label: 'Hashrate', color: '#f7931a' }]}
            headerAction={
              <Button
                variant="ghost"
                aria-label={expanded ? 'Collapse' : 'Expand'}
                icon={expanded ? <CollapseIcon /> : <ExpandIcon />}
                onClick={() => setExpanded((v) => !v)}
              />
            }
          >
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
        </div>
      </DemoBlock>
      <DemoBlock
        title="Custom loader and empty state"
        description="`loader` replaces the default spinner; `emptyMessage` also takes an element. With data in a dataset shape, derive `empty` from `useChartDataCheck({ data })`."
      >
        <div className="chart-container-page__states">
          <ChartContainer title="Custom loader" loading loader={<Spinner type="circle" />}>
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
          <ChartContainer
            title="Custom empty state"
            empty
            emptyMessage={<EmptyState description="No hashrate reported in this range" />}
          >
            <div className="chart-container-page__placeholder" />
          </ChartContainer>
        </div>
      </DemoBlock>
    </section>
  )
}
