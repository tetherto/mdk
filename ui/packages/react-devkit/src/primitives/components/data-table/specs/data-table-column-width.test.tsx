import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { DataTableColumnDef } from '../types'
import { DataTable } from '../data-table'

type Row = { id: string; name: string; note: string; status: string }

const rows: Row[] = [{ id: '1', name: 'Rack 1-1', note: 'A longer comment', status: 'ok' }]

const renderTable = (
  columns: DataTableColumnDef<Row>[],
  props: { enableRowSelection?: boolean } = {},
) =>
  render(
    <DataTable<Row>
      data={rows}
      columns={columns}
      getRowId={(row) => row.id}
      enablePagination={false}
      {...props}
    />,
  )

const headerCells = (container: HTMLElement) => [...container.querySelectorAll('th')]

describe('DataTable column widths', () => {
  it('leaves a column without size to its content', () => {
    const { container } = renderTable([{ accessorKey: 'name', header: 'Name' }])
    const [th] = headerCells(container)
    const td = container.querySelector('td')!
    expect(th!.style.width).toBe('')
    expect(th!.style.minWidth).toBe('')
    expect(td.style.width).toBe('')
  })

  it('pins a column that sets size, on the header and body cells', () => {
    const { container } = renderTable([{ accessorKey: 'name', header: 'Name', size: 120 }])
    expect(headerCells(container)[0]!.style.width).toBe('120px')
    expect(container.querySelector('td')!.style.width).toBe('120px')
  })

  it('gives a column that sets only minSize a floor, not a fixed width', () => {
    const { container } = renderTable([{ accessorKey: 'note', header: 'Note', minSize: 300 }])
    const [th] = headerCells(container)
    expect(th!.style.width).toBe('')
    expect(th!.style.minWidth).toBe('300px')
  })

  it('sets the table min-width from sized columns only', () => {
    const { container } = renderTable([
      { accessorKey: 'name', header: 'Name', size: 120 },
      { accessorKey: 'note', header: 'Note', minSize: 300 },
      { accessorKey: 'status', header: 'Status' },
    ])
    expect(container.querySelector('table')!.style.minWidth).toBe('420px')
  })

  it('sets no table min-width when no column asks for one', () => {
    const { container } = renderTable([
      { accessorKey: 'name', header: 'Name' },
      { accessorKey: 'status', header: 'Status' },
    ])
    expect(container.querySelector('table')!.style.minWidth).toBe('')
  })

  it('keeps the built-in selection column at 50px', () => {
    const { container } = renderTable([{ accessorKey: 'name', header: 'Name' }], {
      enableRowSelection: true,
    })
    expect(headerCells(container)[0]!.style.width).toBe('50px')
    expect(container.querySelector('table')!.style.minWidth).toBe('50px')
  })
})
