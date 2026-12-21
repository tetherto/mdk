import { cn, DataTable, type DataTableColumnDef } from '@primitives'
import { formatEfficiency, formatHashratePhs, formatPowerKw } from '../../../utils/device-utils'
import type { RackRow } from '../types'

import './styles.scss'

// No column sets a `size`: DataTable would write it as an inline width on every
// cell and add it to the table's min-width. The column widths live in
// styles.scss, on a fixed table layout.
const COLUMN_DEFAULTS = { enableSorting: false } as const

const columnsFor = (rackHeader: string): DataTableColumnDef<RackRow>[] => [
  { accessorKey: 'name', header: rackHeader, ...COLUMN_DEFAULTS },
  {
    accessorKey: 'efficiencyWPerThs',
    header: 'Efficiency',
    ...COLUMN_DEFAULTS,
    cell: ({ row }) => formatEfficiency(row.original.efficiencyWPerThs),
  },
  {
    accessorKey: 'powerKw',
    header: 'Consumption',
    ...COLUMN_DEFAULTS,
    cell: ({ row }) => formatPowerKw(row.original.powerKw),
  },
  {
    accessorKey: 'hashratePhs',
    header: 'Hash rate',
    ...COLUMN_DEFAULTS,
    cell: ({ row }) => formatHashratePhs(row.original.hashratePhs),
  },
]

export type RackTableProps = {
  /** The container's racks, already in display units. */
  racks: RackRow[]
  /**
   * Heading of the first column.
   * @default 'Rack'
   */
  rackHeader?: string
  /** Additional class names. */
  className?: string
}

/**
 * The racks of one container as a dense table: efficiency, consumption and
 * hash rate per rack. Sized to sit inside a `ContainerCard`, where the card
 * itself is the click target, so the rows carry no hover state or sorting of
 * their own.
 *
 * @category tables
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const RackTable = ({ racks, rackHeader = 'Rack', className }: RackTableProps) => (
  <DataTable<RackRow>
    data={racks}
    columns={columnsFor(rackHeader)}
    getRowId={(rack) => rack.id}
    enablePagination={false}
    wrapperClassName="mdk-rack-table__wrapper"
    contentClassName="mdk-rack-table__content"
    tableClassName={cn('mdk-rack-table', className)}
  />
)

RackTable.displayName = 'RackTable'
