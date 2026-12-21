/**
 * Runnable example for MeterCard.
 */
import { MeterCard } from '@tetherto/mdk-react-devkit'

export const MeterCardExample = () => (
  <MeterCard
    name="PM-01"
    caption="Container 1"
    headline={{ label: 'Efficiency', value: '21.44', unit: 'W/TH/s' }}
    metrics={[
      { label: 'Power', value: '812 kW' },
      { label: 'Hash rate', value: '37.87 PH/s' },
      { label: 'Miners', value: '240' },
    ]}
  />
)
