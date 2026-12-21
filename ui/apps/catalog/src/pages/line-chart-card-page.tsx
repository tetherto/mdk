import { useState } from 'react'
import type { JSX } from 'react'

import { LineChartCard } from '@tetherto/mdk-react-devkit/domain'

import { DemoBlock } from '../components/demo-block'

import {
  BASIC_DATA,
  DETAIL_LEGENDS_DATA,
  FILLED_DATA,
  FOOTER_STATS_DATA,
  MULTI_SERIES_DATA,
  RAW_DATA_EXAMPLE,
  rawDataAdapter,
  TIMELINE_OPTIONS,
  TIMELINE_OPTIONS_WITH_DISABLED,
} from './line-chart-card-page.fixtures'

/**
 * LineChartCard demo. Each variant illustrates a different
 * `LineChartCardData` shape. In an app, build the `data` prop from your
 * own history route — see ./line-chart-card-page.fixtures.ts.
 */
export const LineChartCardPage = (): JSX.Element => {
  const [timeline, setTimeline] = useState('5m')

  return (
    <section className="demo-section">
      <h2 className="demo-section__title">Line Chart Card</h2>
      <p className="demo-section__intro">
        Composable chart card with timeline selector, legend, lightweight-charts renderer, and stats
        footer. Part of <code>@tetherto/mdk-react-devkit</code>.
      </p>

      <div className="demo-section__stack-grid">
        <section>
          <h3>Basic — single dataset</h3>
          <LineChartCard
            title="Hashrate"
            data={BASIC_DATA}
            timelineOptions={TIMELINE_OPTIONS}
            defaultTimeline="3h"
          />
        </section>

        <section>
          <h3>Disabled timeline option — 1 D cannot be selected</h3>
          <LineChartCard
            title="Hashrate"
            data={BASIC_DATA}
            timelineOptions={TIMELINE_OPTIONS_WITH_DISABLED}
            defaultTimeline="3h"
          />
        </section>

        <section>
          <h3>Multi-series with legend and min/max/avg footer</h3>
          <LineChartCard
            title="Hashrate Comparison"
            data={MULTI_SERIES_DATA}
            timelineOptions={TIMELINE_OPTIONS}
            timeline={timeline}
            onTimelineChange={setTimeline}
          />
        </section>

        <section>
          <h3>Detail legends with current values and percentage change</h3>
          <LineChartCard
            title="Site Hashrate"
            data={DETAIL_LEGENDS_DATA}
            detailLegends
            timelineOptions={TIMELINE_OPTIONS}
            defaultTimeline="1h"
          />
        </section>

        <section>
          <h3>Full footer — min/max/avg + stats grid + secondary label</h3>
          <LineChartCard
            title="Power Consumption"
            data={FOOTER_STATS_DATA}
            timelineOptions={TIMELINE_OPTIONS}
            defaultTimeline="1D"
          />
        </section>

        <section>
          <h3>Raw data with adapter</h3>
          <LineChartCard
            title="Hashrate (from raw API data)"
            rawData={RAW_DATA_EXAMPLE}
            dataAdapter={rawDataAdapter}
            timelineOptions={TIMELINE_OPTIONS}
            defaultTimeline="1D"
          />
        </section>

        <DemoBlock
          title="Filled area"
          description="`fill` on a dataset fills the area under its line in the line's own colour."
        >
          <div className="demo-section__chart-card">
            <LineChartCard
              title="Power Consumption"
              data={FILLED_DATA}
              timelineOptions={TIMELINE_OPTIONS}
              defaultTimeline="5m"
            />
          </div>
        </DemoBlock>

        <DemoBlock
          title="Stale state"
          description="`isStale` keeps the last data on screen, dimmed under a loader, while the next loads."
        >
          <div className="demo-section__chart-card">
            <LineChartCard
              title="Hashrate"
              data={BASIC_DATA}
              isStale
              timelineOptions={TIMELINE_OPTIONS}
              defaultTimeline="5m"
            />
          </div>
        </DemoBlock>

        <DemoBlock title="Error state" description="`error` shows in place of the chart.">
          <div className="demo-section__chart-card">
            <LineChartCard
              title="Hashrate"
              error="Nothing serves /api/history (HTTP 404). The Gateway is up, but no app runtime serves this route."
              timelineOptions={TIMELINE_OPTIONS}
            />
          </div>
        </DemoBlock>

        <section>
          <h3>Loading state</h3>
          <LineChartCard title="Hashrate" isLoading timelineOptions={TIMELINE_OPTIONS} />
        </section>

        <section>
          <h3>Empty state (no data)</h3>
          <LineChartCard
            title="Hashrate"
            data={{ datasets: [] }}
            timelineOptions={TIMELINE_OPTIONS}
          />
        </section>
      </div>
    </section>
  )
}
