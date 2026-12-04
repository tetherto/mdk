import {
  BarChart,
  buildBarChartData,
  buildBarChartOptions,
  ChartContainer,
  CURRENCY,
  UNITS,
} from '@tetherto/mdk-react-devkit/primitives'
import type { ChartTooltipConfig } from '@tetherto/mdk-react-devkit/primitives'
import { DemoPageHeader } from '../components/demo-page-header'
import {
  BAR_CHART_GROUPED_SITES,
  BAR_CHART_HORIZONTAL_MINERS,
  BAR_CHART_MINERS_STATUS,
  BAR_CHART_MINING_OUTPUT,
  BAR_CHART_STACKED_REVENUE,
  BAR_CHART_SUBSIDY_FEES,
} from '../constants/demo-chart-data'
import type { FC } from 'react'

const miningOutputTooltip: ChartTooltipConfig = {
  valueFormatter: (value) => `${value.toLocaleString()} ${UNITS.HASHRATE_TH_S}`,
}

const revenueTooltip: ChartTooltipConfig = {
  valueFormatter: (value) => `${value.toLocaleString()} ${CURRENCY.BTC_LABEL}`,
}

const hashRateTooltip: ChartTooltipConfig = {
  valueFormatter: (value) => `${value.toLocaleString()} ${UNITS.HASHRATE_PH_S}`,
}

const minersTooltip: ChartTooltipConfig = {
  valueFormatter: (value) => value.toLocaleString(),
}

const subsidyFeesTooltip: ChartTooltipConfig = {
  valueFormatter: (value, item) =>
    item.dataset.yAxisID === 'y1'
      ? `${value.toFixed(2)}${UNITS.PERCENT}`
      : `${value.toFixed(2)} ${CURRENCY.BTC_LABEL}`,
}

const MONTHS = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']

// Monthly hashrate with a month missing (a gap), the nominal as a dashed line, and uptime on
// the right axis
const HASHRATE_VS_NOMINAL = buildBarChartData({
  labels: MONTHS,
  series: [
    {
      label: 'Hashrate',
      values: [3.2, 3.4, null, 3.6, 3.1, 3.5],
      color: '#f7931a66',
      fill: 'solid',
    },
    { label: 'Uptime', values: [97, 98, null, 99, 92, 96], color: '#4e9fff', yAxisID: 'y1' },
  ],
  lines: [
    {
      label: 'Nominal',
      values: [3.8, 3.8, 3.8, 3.8, 3.8, 3.8],
      color: '#ffffff',
      dashed: true,
      pointRadius: 0,
      tension: 0,
    },
  ],
})

const HASHRATE_VS_NOMINAL_OPTIONS = buildBarChartOptions({
  yUnit: UNITS.HASHRATE_PH_S,
  yRightUnit: UNITS.PERCENT,
  yRightTicksFormatter: (v) => String(v),
  yUnitPlacement: 'top',
  legendPosition: 'bottom',
  // Each tooltip value in its axis's unit
  tooltip: { showTitle: true },
  tooltipUnits: { y: UNITS.HASHRATE_PH_S, y1: UNITS.PERCENT },
})

// One bar per month; months with no fees show no label
const FEES = buildBarChartData({
  labels: MONTHS,
  series: [{ label: 'Fees', values: [0.12, 0, 0.31, 0.08, 0, 0.22], color: '#72f59e' }],
})

const FEES_MANY = buildBarChartData({
  labels: Array.from({ length: 30 }, (_, i) => String(i + 1)),
  series: [
    {
      label: 'Fees',
      values: Array.from({ length: 30 }, (_, i) => Number((0.05 + (i % 7) / 50).toFixed(2))),
      color: '#72f59e',
    },
  ],
})

export const BarChartExample: FC = () => (
  <section className="demo-section">
    <DemoPageHeader title="Bar Chart" />
    <p className="demo-section__resize-hint">
      ← Resize the window horizontally to see charts adapt →
    </p>
    <div className="demo-section__charts">
      <section>
        <h3>Bar Chart</h3>
        <ChartContainer title="Mining output">
          <BarChart height={250} data={BAR_CHART_MINING_OUTPUT} tooltip={miningOutputTooltip} />
        </ChartContainer>
      </section>

      <section>
        <h3>Stacked Bar Chart</h3>
        <ChartContainer title="Revenue by site (stacked)">
          <BarChart
            height={250}
            data={BAR_CHART_STACKED_REVENUE}
            isStacked
            tooltip={revenueTooltip}
          />
        </ChartContainer>
      </section>

      <section>
        <h3>Grouped Bar Chart</h3>
        <ChartContainer title="Hash rate by site (grouped)">
          <BarChart height={250} data={BAR_CHART_GROUPED_SITES} tooltip={hashRateTooltip} />
        </ChartContainer>
      </section>

      <section>
        <h3>Horizontal Bar Chart</h3>
        <ChartContainer title="Miners by type">
          <BarChart
            height={280}
            data={BAR_CHART_HORIZONTAL_MINERS}
            isHorizontal
            showLegend={false}
            tooltip={minersTooltip}
          />
        </ChartContainer>
      </section>

      <section>
        <h3>Stacked Bar Chart (legend bottom)</h3>
        <ChartContainer title="Miners Status">
          <BarChart
            height={300}
            data={BAR_CHART_MINERS_STATUS}
            isStacked
            legendPosition="bottom"
            legendAlign="start"
            tooltip={minersTooltip}
          />
        </ChartContainer>
      </section>

      <section>
        <h3>Bar + Line with Data Labels</h3>
        <ChartContainer title="Subsidy/Fees">
          <BarChart
            height={250}
            data={BAR_CHART_SUBSIDY_FEES}
            isStacked
            showDataLabels
            legendPosition="bottom"
            legendAlign="start"
            formatDataLabel={(value) => value.toFixed(2)}
            tooltip={subsidyFeesTooltip}
            options={{
              scales: {
                y1: {
                  position: 'right',
                  beginAtZero: true,
                  grid: { drawOnChartArea: false },
                  ticks: {
                    color: 'rgba(255,255,255,0.6)',
                    callback: (v: string | number) => `${v}${UNITS.PERCENT}`,
                  },
                },
              },
            }}
          />
        </ChartContainer>
      </section>

      <section>
        <h3>Units above the axes and in the tooltip, gaps, a dashed line and a right axis</h3>
        <ChartContainer title="Hashrate vs nominal">
          <BarChart
            height={280}
            data={HASHRATE_VS_NOMINAL}
            options={HASHRATE_VS_NOMINAL_OPTIONS}
            legendPosition="bottom"
          />
        </ChartContainer>
      </section>

      <section>
        <h3>Automatic data labels (6 bars: labelled, zeros left out)</h3>
        <ChartContainer title="Fees per month">
          <BarChart
            height={250}
            data={FEES}
            showDataLabels="auto"
            formatDataLabel={(value) => value.toFixed(2)}
            showLegend={false}
          />
        </ChartContainer>
      </section>

      <section>
        <h3>Automatic data labels (30 bars: too many, none shown)</h3>
        <ChartContainer title="Fees per day">
          <BarChart
            height={250}
            data={FEES_MANY}
            showDataLabels="auto"
            formatDataLabel={(value) => value.toFixed(2)}
            showLegend={false}
          />
        </ChartContainer>
      </section>
    </div>
  </section>
)
