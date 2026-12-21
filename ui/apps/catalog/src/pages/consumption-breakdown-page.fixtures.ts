import type {
  ConsumptionBreakdownRow,
  ConsumptionBreakdownSlice,
} from '@tetherto/mdk-react-devkit/domain'

import { METER_COLORS } from './meter-card-page.fixtures'

const NOT_METERED_COLOR = '#6b7280'

export const SLICES: ConsumptionBreakdownSlice[] = [
  { id: 'pm-01', name: 'PM-01', sharePct: 29.96, color: METER_COLORS[0] },
  { id: 'pm-02', name: 'PM-02', sharePct: 25.68, color: METER_COLORS[1] },
  { id: 'pm-03', name: 'PM-03', sharePct: 19.93, color: METER_COLORS[2] },
  { id: 'pm-04', name: 'PM-04', sharePct: 14.83, color: METER_COLORS[3] },
  { id: 'rest', name: 'Not metered', sharePct: 9.6 },
]

const SOURCE_ROWS: ConsumptionBreakdownRow[] = [
  {
    id: 'pm-01',
    source: 'PM-01 · Container 1',
    powerKw: 812,
    sharePct: 29.96,
    color: METER_COLORS[0],
  },
  {
    id: 'pm-02',
    source: 'PM-02 · Container 2',
    powerKw: 696,
    sharePct: 25.68,
    color: METER_COLORS[1],
  },
  {
    id: 'pm-03',
    source: 'PM-03 · Container 3',
    powerKw: 540,
    sharePct: 19.93,
    color: METER_COLORS[2],
  },
  {
    id: 'pm-04',
    source: 'PM-04 · Container 4',
    powerKw: 402,
    sharePct: 14.83,
    color: METER_COLORS[3],
  },
  { id: 'rest', source: 'Not metered', powerKw: 260, sharePct: 9.6, color: NOT_METERED_COLOR },
]

export const ROWS: ConsumptionBreakdownRow[] = [
  { id: 'total', source: 'Site meter (total)', powerKw: 2710, sharePct: 100, isTotal: true },
  ...SOURCE_ROWS,
]

export const ROWS_WITHOUT_TOTAL: ConsumptionBreakdownRow[] = [
  { id: 'total', source: 'Site meter (total)', isTotal: true },
  ...SOURCE_ROWS,
]
