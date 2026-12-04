import {
  createColumnHelper,
  getCoreRowModel,
  getExpandedRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table'

import { MinusIcon, PlusIcon } from '@radix-ui/react-icons'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import type { OnChangeFn, Updater } from '@tanstack/react-table'
import type { JSX } from 'react'
import { useCallback, useMemo } from 'react'
import { cn } from '../../utils'
import { Button } from '../button'
import { Checkbox } from '../checkbox'
import { Pagination } from '../pagination'
import { Spinner } from '../spinner'
import { EmptyTableBody, SkeletonTableBody, TableBody } from './data-table-body'
import { getTableMinWidth, UNSET_COLUMN_SIZES } from './data-table-column-width'
import { TableHeader } from './data-table-header'
import { BUILT_IN_COLUMN_WIDTH, columnIds } from './data-table.constants'
import type {
  DataTableColumnDef,
  DataTableExpandedState,
  DataTablePaginationState,
  DataTableRow,
  DataTableRowSelectionState,
  DataTableSortingState,
} from './types'

export type DataTableProps<I = unknown> = {
  /**
   * The data to be shown in the table. See https://tanstack.com/table/v8/docs/guide/data
   */
  data: I[]
  /**
   * The column configuration table. See https://tanstack.com/table/v8/docs/guide/column-defs
   */
  columns: DataTableColumnDef<I, any>[]
  /**
   * Is table full width
   * @default true
   */
  fullWidth?: boolean
  /**
   * Show a checkbox column and enables selection
   * @default false
   */
  enableRowSelection?: boolean | ((row: DataTableRow<I>) => boolean)
  /**
   * Enables selection of multiple rows
   * @default true
   */
  enableMultiRowSelection?: boolean
  /**
   * Specify the selected rows. If `undefined`, the selections are managed internally
   * Object with the key of row ID and a boolean specifying if the row is selected.
   * The default row ID is the index. This can be changed using `getRowId` prop
   * @default undefined
   */
  selections?: DataTableRowSelectionState
  /**
   * Callback to be called when the row are selected / unselected
   */
  onSelectionsChange?: (selections: DataTableRowSelectionState) => void
  /**
   * Show pagination
   * @default true
   */
  enablePagination?: boolean
  /**
   * Add borders to all cells
   * @default false
   */
  bordered?: boolean

  /**
   * Specify the pagination params. Object of shape { pageIndex: number, pageSize: number }.
   * If `undefined` then the pagination is managed internally.
   * @default undefined
   */
  pagination?: DataTablePaginationState
  /**
   * Callback to be called when the pagination params change
   */
  onPaginationChange?: (pagination: DataTablePaginationState) => void
  /**
   * Specify the sorting params.
   * If `undefined` then the sorting is managed internally.
   * @default undefined
   */
  sorting?: DataTableSortingState
  /**
   * Default sorting applied when the table is first mounted (uncontrolled mode).
   * Ignored when `sorting` is provided.
   * @default []
   */
  defaultSorting?: DataTableSortingState
  /**
   * Callback to be called when the sorting changes
   */
  onSortingChange?: (sorting: DataTableSortingState) => void
  /**
   * Classname of the wrapper element
   */
  wrapperClassName?: string
  /**
   * Classname of the content element
   */
  contentClassName?: string
  /**
   * Classname of the table element
   */
  tableClassName?: string
  /**
   * Show a loading indicator overlay
   * @default false
   */
  loading?: boolean
  /**
   * Show a columns with a button which can expand the row
   * @default false
   */
  enableRowExpansion?: boolean
  /**
   * Callback to check if a row can be expanded
   * @default false
   */
  canRowExpand?: (row: DataTableRow<I>) => boolean
  /**
   * Specify the expanded rows
   * If `undefined`, the expansions are managed internally
   * Object with the key of row ID and a boolean specifying if the row is selected.
   * The default row ID is the index. This can be changed using `getRowId` prop
   */
  expandedRows?: DataTableExpandedState
  /**
   * Callback to be called when the rows are expanded or collapsed
   */
  onExpandedRowsChange?: (expandedRows: DataTableExpandedState) => void
  /**
   * Render the content of the expanded row. Required when `enableRowExpansion` is `true`
   */
  renderExpandedContent?: (row: DataTableRow<I>) => React.ReactNode
  /**
   * Get the row ID for a row. If not specified index is the default row ID.
   * @default index
   */
  getRowId?: (row: I, index: number, parent?: DataTableRow<I>) => string
  /**
   * Called when a body row is clicked. When set, rows become interactive
   * (pointer cursor, `role="button"`, keyboard-activatable with Enter/Space).
   * Clicks originating from an interactive control in the row (button, link,
   * input, checkbox, or anything marked `data-no-row-click`) are ignored, so
   * the selection checkbox and expand toggle keep working independently.
   */
  onRowClick?: (rowData: I) => void
}

const DEFAULT_PAGE_SIZE = 10

/**
 * TanStack Table may invoke state handlers while React is still mounting the
 * table surface. Deferring avoids Radix useControllableState updates before mount.
 */
const useDeferredTableOnChange = <T,>(onChange: OnChangeFn<T>): OnChangeFn<T> =>
  useCallback(
    (updater: Updater<T>) => {
      queueMicrotask(() => onChange(updater))
    },
    [onChange],
  )

/**
 * Generic typed data table built on TanStack React Table. Supports
 * pagination, sorting, expansion, row selection and custom column renderers.
 *
 * @category tables
 * @domain generic
 * @tier agent-ready
 */
export const DataTable = <I = unknown,>({
  data,
  columns: providedColumns,
  fullWidth = true,
  enableRowSelection = false,
  selections: providedSelections,
  onSelectionsChange,
  enablePagination = true,
  enableMultiRowSelection = true,
  pagination: providedPagination,
  onPaginationChange,
  sorting: providedSorting,
  defaultSorting,
  onSortingChange,
  wrapperClassName,
  contentClassName,
  tableClassName,
  loading,
  bordered = false,
  enableRowExpansion = false,
  canRowExpand = () => true,
  expandedRows: providedExpandedRows,
  onExpandedRowsChange,
  renderExpandedContent,
  getRowId,
  onRowClick,
}: DataTableProps<I>): JSX.Element => {
  const [sorting, setSorting] = useControllableState<DataTableSortingState>({
    prop: providedSorting,
    defaultProp: defaultSorting ?? [],
    onChange: onSortingChange,
  })

  const [pagination, setPagination] = useControllableState<DataTablePaginationState>({
    prop: providedPagination,
    defaultProp: {
      pageIndex: 0,
      pageSize: DEFAULT_PAGE_SIZE,
    },
    onChange: onPaginationChange,
  })

  const [rowSelection, setRowSelection] = useControllableState<DataTableRowSelectionState>({
    prop: providedSelections,
    defaultProp: {},
    onChange: onSelectionsChange,
  })

  const [expandedRows, setExpandedRows] = useControllableState<DataTableExpandedState>({
    prop: providedExpandedRows,
    defaultProp: {},
    onChange: onExpandedRowsChange,
  })

  const handleSortingChange = useDeferredTableOnChange(setSorting)
  const handlePaginationChange = useDeferredTableOnChange(setPagination)
  const handleRowSelectionChange = useDeferredTableOnChange(setRowSelection)
  const handleExpandedChange = useDeferredTableOnChange(setExpandedRows)

  const tableLocalState = useMemo(() => {
    const localState = {
      sorting,
      rowSelection,
      ...(enablePagination ? { pagination } : {}),
      ...(enableRowExpansion ? { expanded: expandedRows } : {}),
    }

    return localState
  }, [sorting, rowSelection, enablePagination, pagination, enableRowExpansion, expandedRows])

  const columnHelper = createColumnHelper<I>()

  const columns = useMemo(
    () => [
      ...(enableRowExpansion
        ? [
            columnHelper.display({
              id: columnIds.rowExpansion,
              header: '',
              cell: ({ row }) => (
                <Button
                  variant="icon"
                  onClick={row.getToggleExpandedHandler()}
                  icon={row.getIsExpanded() ? <MinusIcon /> : <PlusIcon />}
                />
              ),
              size: BUILT_IN_COLUMN_WIDTH,
              maxSize: BUILT_IN_COLUMN_WIDTH,
            }),
          ]
        : []),
      ...(enableRowSelection
        ? [
            columnHelper.display({
              id: columnIds.rowSelection,
              header: ({ table }) => {
                let checked: boolean | 'indeterminate' = false

                if (table.getIsSomePageRowsSelected()) {
                  checked = 'indeterminate'
                } else {
                  checked = table.getIsAllPageRowsSelected()
                }

                return (
                  <Checkbox
                    size="sm"
                    checked={checked}
                    onCheckedChange={(value) => {
                      if (typeof value === 'boolean') {
                        table.toggleAllPageRowsSelected(value)
                      }
                    }}
                  />
                )
              },
              cell: ({ row }) => (
                <div className="mdk-table-body__row-selection">
                  <Checkbox
                    size="sm"
                    checked={row.getIsSelected()}
                    disabled={!row.getCanSelect()}
                    onCheckedChange={row.getToggleSelectedHandler()}
                  />
                </div>
              ),
              size: BUILT_IN_COLUMN_WIDTH,
              maxSize: BUILT_IN_COLUMN_WIDTH,
            }),
          ]
        : []),
      ...providedColumns,
    ],
    [providedColumns, enableRowSelection],
  )

  const tableBackend = useReactTable({
    // Basic Options
    data,
    columns,
    getRowId,
    // TanStack merges its default sizes (150px, 20px min) into every column
    // def. Clearing them keeps `columnDef.size` / `minSize` to what the caller
    // set, so only those columns get a width and the rest size to their
    // content. `getSize()` still falls back to the defaults on its own.
    defaultColumn: UNSET_COLUMN_SIZES,

    // Pagination
    ...(enablePagination ? { onPaginationChange: handlePaginationChange } : {}),

    // Sorting — always wired (unlike pagination/selection/expansion): table state and
    // controlled `sorting` props stay valid even when every column sets enableSorting: false.
    onSortingChange: handleSortingChange,

    // Selections
    enableRowSelection,
    enableMultiRowSelection,
    ...(enableRowSelection ? { onRowSelectionChange: handleRowSelectionChange } : {}),

    // Expansion
    getRowCanExpand: canRowExpand,
    ...(enableRowExpansion ? { onExpandedChange: handleExpandedChange } : {}),

    // Table State
    state: tableLocalState,

    // Pipeline
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    ...(enablePagination ? { getPaginationRowModel: getPaginationRowModel() } : {}),
    getExpandedRowModel: getExpandedRowModel(),
  })

  const handlePageChange = (pageNumber: number): void => {
    tableBackend.setPageIndex(pageNumber - 1)
  }

  const handlePageSizeChange = (pageNumber: number, size: number): void =>
    tableBackend.setPagination({
      ...pagination,
      pageIndex: pageNumber - 1,
      pageSize: size,
    })

  const hasData = Boolean(data.length)
  // Keep footer when row count exceeds default page size so page-size control stays
  // available after switching to a larger page size (e.g. 20) that fits all rows on one page.
  const showPagination =
    enablePagination &&
    hasData &&
    (tableBackend.getPageCount() > 1 || data.length > DEFAULT_PAGE_SIZE)

  return (
    <div className={cn('mdk-table', wrapperClassName)}>
      <div className="mdk-table-content-wrapper">
        <div
          className={cn(
            'mdk-table__content-section',
            {
              'mdk-table__content-section--empty': !hasData,
              'mdk-table__content-section--no-overflow': !hasData || loading,
              'mdk-table__content-section--bordered': bordered,
            },
            contentClassName,
          )}
        >
          <table
            className={cn('mdk-table__element', tableClassName, {
              'mdk-table__element--width-full': fullWidth,
              'mdk-table__element--bordered': bordered,
            })}
            // oxlint-disable-next-line react/forbid-dom-props -- min width from the columns that set a size
            style={{
              minWidth: getTableMinWidth(tableBackend),
            }}
          >
            {(hasData || loading) && <TableHeader table={tableBackend} />}
            {hasData && (
              <TableBody
                table={tableBackend}
                renderExpandedContent={renderExpandedContent}
                onRowClick={onRowClick}
              />
            )}
            {/* Initial load: shimmer rows shaped like real rows, so the table
             * keeps its final geometry and nothing jumps when data lands. */}
            {loading && !hasData && (
              <SkeletonTableBody columnCount={tableBackend.getAllLeafColumns().length} />
            )}
          </table>
        </div>
        {!hasData && !loading && <EmptyTableBody />}
        {/* Refresh with rows already on screen: translucent mask + spinner. */}
        {loading && hasData && (
          <div className="mdk-table__loader-overlay">
            <Spinner />
          </div>
        )}
      </div>
      {showPagination && (
        <div className="mdk-table__pagination-section">
          <Pagination
            total={data.length}
            current={pagination.pageIndex + 1}
            onChange={handlePageChange}
            pageSize={pagination.pageSize}
            onSizeChange={handlePageSizeChange}
            disabled={loading}
          />
        </div>
      )}
    </div>
  )
}

export { createColumnHelper as getDataTableColumnHelper } from '@tanstack/react-table'
