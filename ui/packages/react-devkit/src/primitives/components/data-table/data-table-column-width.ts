import type { Column, Table } from '@tanstack/react-table'
import type { CSSProperties } from 'react'

/** Passed as `defaultColumn`, so TanStack's default sizes stay out of `columnDef`. */
export const UNSET_COLUMN_SIZES = {
  size: undefined,
  minSize: undefined,
  maxSize: undefined,
} as const

/**
 * The inline width for a column's cells. Only a column that sets `size` gets a
 * fixed width; one that sets `minSize` gets that as its floor; every other
 * column is sized by the browser from its content. `maxSize` only caps a set
 * `size` (via `getSize()`): browsers ignore `max-width` on table cells. Reading `getSize()`
 * unconditionally would give every column TanStack's 150px default, so all
 * columns came out the same width whatever they held.
 */
export const getColumnWidthStyle = <I>(column: Column<I, unknown>): CSSProperties | undefined => {
  const { size, minSize } = column.columnDef
  if (size !== undefined) return { width: column.getSize() }
  if (minSize !== undefined) return { minWidth: minSize }
  return undefined
}

/**
 * The table's minimum width: the sum of the widths columns ask for (`size`, else
 * `minSize`). Content-sized columns add nothing, so a table of them only scrolls
 * sideways when its content does not fit.
 */
export const getTableMinWidth = <I>(table: Table<I>): number | undefined => {
  const total = table.getCenterLeafColumns().reduce((sum, column) => {
    const { size, minSize } = column.columnDef
    if (size !== undefined) return sum + column.getSize()
    return sum + (minSize ?? 0)
  }, 0)
  return total > 0 ? total : undefined
}
