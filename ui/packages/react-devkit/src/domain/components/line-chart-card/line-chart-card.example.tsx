/**
 * Runnable example for LineChartCard.
 */
import { LineChartCard, type LineChartCardData } from '@tetherto/mdk-react-devkit'

const NOW = Date.now()
const MS_PER_MIN = 60 * 1000

/* `x` is a Unix timestamp in **milliseconds** — `LineChart` divides it by 1000
 * itself to derive the lightweight-charts `UTCTimestamp`. Pass seconds here and
 * every point lands in January 1970. */
const points = Array.from({ length: 90 }, (_, i) => ({
  x: NOW - (90 - i) * MS_PER_MIN,
  y: 50 + Math.sin(i / 8) * 6 + Math.random() * 1.2,
}))

const chartData: LineChartCardData = {
  datasets: [
    {
      label: 'Pool A',
      borderColor: '#4f9ef5',
      data: points,
    },
  ],
  minMaxAvg: { min: '44', max: '58', avg: '51' },
  highlightedValue: { value: 52.3, unit: 'TH/s' },
}

const timelineOptions = [
  { label: '5m', value: '5m' },
  { label: '3h', value: '3h' },
  { label: '1d', value: '1D' },
]

export const LineChartCardExample = () => {
  return (
    <LineChartCard
      title="Hashrate"
      data={chartData}
      timelineOptions={timelineOptions}
      defaultTimeline="5m"
      minHeight={320}
    />
  )
}

/* Chart styling: a 1.5px measured line over a light fill, a 1px dashed nominal
 * line, small monospace axis labels, faint gridlines with no stronger axis line,
 * and the series running from edge to edge of the plot. The canvas cannot read
 * CSS, so the style takes CSS values rather than `var(...)`. */
const styledData: LineChartCardData = {
  datasets: [
    {
      label: 'Hash rate',
      borderColor: '#f7931a',
      borderWidth: 1.5,
      fill: true,
      fillOpacity: 0.3,
      data: points,
    },
    {
      label: 'Nominal',
      borderColor: 'rgba(255, 255, 255, 0.5)',
      borderWidth: 1,
      // A 1px `dashed` line reads as dots (2px on, 2px off); `largeDashed` is 6 / 6
      lineStyle: 'largeDashed',
      data: points.map(({ x }) => ({ x, y: 56 })),
    },
  ],
}

const styledChartProps = {
  height: 190,
  disableAutoRange: true,
  customDateFormat: 'HH:mm',
  skipFinerTimeLabels: true,
  chartStyle: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: 10,
    textColor: 'rgba(255, 255, 255, 0.4)',
    gridColor: 'rgba(255, 255, 255, 0.08)',
    axisLineColor: 'rgba(255, 255, 255, 0.08)',
    boldTimeLabels: false,
    edgeToEdge: true,
  },
}

export const LineChartCardStyledExample = () => {
  return <LineChartCard title="Hash Rate" data={styledData} chartProps={styledChartProps} />
}
