/**
 * Runnable example for ConsumptionBreakdown.
 */
import { ConsumptionBreakdown } from '@tetherto/mdk-react-devkit'

const ORANGE = '#f7931a'
const BLUE = '#3b82f6'

export const ConsumptionBreakdownExample = () => (
  <ConsumptionBreakdown
    slices={[
      { id: 'pm-01', name: 'PM-01', sharePct: 48.2, color: ORANGE },
      { id: 'pm-02', name: 'PM-02', sharePct: 41.3, color: BLUE },
      { id: 'rest', name: 'Not metered', sharePct: 10.5 },
    ]}
    rows={[
      { id: 'total', source: 'Site meter (total)', powerKw: 1684.2, sharePct: 100, isTotal: true },
      {
        id: 'pm-01',
        source: 'PM-01 · Container 1',
        powerKw: 811.78,
        sharePct: 48.2,
        color: ORANGE,
      },
      { id: 'pm-02', source: 'PM-02 · Container 2', powerKw: 695.57, sharePct: 41.3, color: BLUE },
      { id: 'rest', source: 'Not metered', powerKw: 176.85, sharePct: 10.5, color: '#6b7280' },
    ]}
  />
)
