import { cn, DataTable, type DataTableColumnDef, FALLBACK } from '@primitives'
import type { CSSProperties, JSX } from 'react'

import { DISPLAY_FRACTION_DIGITS, formatFixed } from '../../utils/device-utils'
import { ShareBar, type ShareBarSegment } from './share-bar'

import './styles.scss'

export { ShareBar, type ShareBarProps, type ShareBarSegment } from './share-bar'

/** One part of the consumption, drawn as a segment of the bar. */
export type ConsumptionBreakdownSlice = ShareBarSegment

export type ConsumptionBreakdownRow = {
  /** Stable key for the row */
  id: string
  /** What the row measures, e.g. "PM-01 · Container 1" or "Site meter (total)" */
  source: string
  /** Consumption in kW; leave undefined where there is no reading, and the cell shows "-" */
  powerKw?: number
  /** Share of the total, 0 to 100; leave undefined where there is no reading */
  sharePct?: number
  /**
   * Color of the square before the source, any CSS color; match the row's slice
   * @default a neutral gray
   */
  color?: string
  /**
   * Marks the row that holds the total, which is set in a heavier weight
   * @default false
   */
  isTotal?: boolean
}

export type ConsumptionBreakdownProps = {
  /** The parts of the consumption for the bar, in the order to draw them */
  slices: ConsumptionBreakdownSlice[]
  /** The rows of the table under the bar, in the order to list them */
  rows: ConsumptionBreakdownRow[]
  /** Custom className for the root element */
  className?: string
}

const DIGITS = DISPLAY_FRACTION_DIGITS.BREAKDOWN

/** A row's number, or "-" where there is no reading to show. */
const formatCell = (value: number | undefined, suffix = ''): string =>
  value === undefined ? FALLBACK : `${formatFixed(value, DIGITS)}${suffix}`

// The rows follow the bar's order, so the table does not sort.
const NUMBER_COLUMN = { enableSorting: false, meta: { align: 'right' } } as const

const COLUMNS: DataTableColumnDef<ConsumptionBreakdownRow>[] = [
  {
    accessorKey: 'source',
    header: 'Source',
    enableSorting: false,
    cell: ({ row }) => (
      <span
        className={cn('mdk-consumption-breakdown__source', {
          'mdk-consumption-breakdown__source--total': row.original.isTotal,
        })}
      >
        <span
          className="mdk-consumption-breakdown__swatch"
          aria-hidden="true"
          // oxlint-disable-next-line react/forbid-dom-props -- consumer-supplied colour, passed as a custom property
          style={
            row.original.color
              ? ({ '--mdk-consumption-breakdown-color': row.original.color } as CSSProperties)
              : undefined
          }
        />
        {row.original.source}
      </span>
    ),
  },
  {
    accessorKey: 'powerKw',
    header: 'Consumption (kW)',
    ...NUMBER_COLUMN,
    cell: ({ row }) => formatCell(row.original.powerKw),
  },
  {
    accessorKey: 'sharePct',
    header: '% of total',
    ...NUMBER_COLUMN,
    cell: ({ row }) => formatCell(row.original.sharePct, '%'),
  },
]

const getRowId = (row: ConsumptionBreakdownRow): string => row.id

/**
 * How a site's power consumption splits between its meters: one bar with each part's name and
 * share inside its segment, then a table of each source's consumption in kW and share of the
 * total. Pure presentation: the caller works out the slices, rows and colors.
 *
 * @example
 * ```tsx
 * <ConsumptionBreakdown
 *   slices={[{ id: 'pm-01', name: 'PM-01', sharePct: 62.5, color: '#f7931a' }]}
 *   rows={[{ id: 'pm-01', source: 'PM-01 · Container 1', powerKw: 812, sharePct: 62.5 }]}
 * />
 * ```
 * @category charts
 * @domain mining-operations
 * @kernelCapability energy-consumption
 * @tier agent-ready
 */
export const ConsumptionBreakdown = ({
  slices,
  rows,
  className,
}: ConsumptionBreakdownProps): JSX.Element => (
  <div className={cn('mdk-consumption-breakdown', className)}>
    <ShareBar segments={slices} label="Share of consumption per source" fractionDigits={DIGITS} />
    <DataTable<ConsumptionBreakdownRow>
      data={rows}
      columns={COLUMNS}
      getRowId={getRowId}
      enablePagination={false}
      tableClassName="mdk-consumption-breakdown__table"
    />
  </div>
)
