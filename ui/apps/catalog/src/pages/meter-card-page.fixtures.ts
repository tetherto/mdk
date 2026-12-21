import type { MeterCardProps } from '@tetherto/mdk-react-devkit/domain'

export const METER_COLORS = ['#f7931a', '#3b82f6', '#72f59e', '#3afff2'] as const

export const METERS: MeterCardProps[] = [
  {
    name: 'PM-01',
    caption: 'Container 1',
    color: METER_COLORS[0],
    headline: { label: 'Efficiency', value: '21.44', unit: 'W/TH/s' },
    metrics: [
      { label: 'Power', value: '812 kW' },
      { label: 'Hash rate', value: '37.87 PH/s' },
      { label: 'Miners', value: '240' },
    ],
  },
  {
    name: 'PM-02',
    caption: 'Container 2',
    color: METER_COLORS[1],
    headline: { label: 'Efficiency', value: '22.10', unit: 'W/TH/s' },
    metrics: [
      { label: 'Power', value: '696 kW' },
      { label: 'Hash rate', value: '31.49 PH/s' },
      { label: 'Miners', value: '208' },
    ],
  },
  {
    name: 'PM-03',
    caption: 'Container 3',
    color: METER_COLORS[2],
    headline: { label: 'Efficiency', value: '20.87', unit: 'W/TH/s' },
    metrics: [
      { label: 'Power', value: '540 kW' },
      { label: 'Hash rate', value: '25.87 PH/s' },
      { label: 'Miners', value: '160' },
    ],
  },
  {
    name: 'PM-04',
    caption: 'Container 4',
    color: METER_COLORS[3],
    headline: { label: 'Efficiency', value: '23.02', unit: 'W/TH/s' },
    metrics: [
      { label: 'Power', value: '402 kW' },
      { label: 'Hash rate', value: '17.46 PH/s' },
      { label: 'Miners', value: '120' },
    ],
  },
]
