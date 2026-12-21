import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DataTable, getDataTableColumnHelper } from '..'
import { EmptyTableBody, TableBody } from '../data-table-body'
import { TableHeader } from '../data-table-header'
import type { Table } from '@tanstack/react-table'

type Row = { id: string; name: string; value: number }

const sampleData: Row[] = [
  { id: '1', name: 'Alpha', value: 10 },
  { id: '2', name: 'Beta', value: 20 },
  { id: '3', name: 'Gamma', value: 30 },
]

const columnHelper = getDataTableColumnHelper<Row>()

const basicColumns = [
  columnHelper.accessor('name', {
    header: 'Name',
    cell: (info) => info.getValue(),
  }),
  columnHelper.accessor('value', {
    header: 'Value',
    cell: (info) => info.getValue(),
  }),
]

describe('dataTable', () => {
  it('renders table with data and columns', () => {
    render(<DataTable data={sampleData} columns={basicColumns} />)

    expect(screen.getByText('Name')).toBeInTheDocument()
    expect(screen.getByText('Value')).toBeInTheDocument()
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('Beta')).toBeInTheDocument()
    expect(screen.getByText('Gamma')).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
    expect(screen.getByText('20')).toBeInTheDocument()
    expect(screen.getByText('30')).toBeInTheDocument()
  })

  it('renders empty state when data is empty', () => {
    render(<DataTable data={[]} columns={basicColumns} />)

    expect(screen.getByText('No data present')).toBeInTheDocument()
  })

  it('hides column headers when data is empty', () => {
    const { container } = render(<DataTable data={[]} columns={basicColumns} />)

    expect(container.querySelector('thead')).not.toBeInTheDocument()
    expect(screen.queryByText('Name')).not.toBeInTheDocument()
  })

  it('keeps column headers while loading with no data', () => {
    const { container } = render(<DataTable data={[]} columns={basicColumns} loading />)

    expect(container.querySelector('thead')).toBeInTheDocument()
  })

  it('shows loading overlay when refreshing with rows on screen', () => {
    const { container } = render(<DataTable data={sampleData} columns={basicColumns} loading />)

    expect(container.querySelector('.mdk-table__loader-overlay')).toBeInTheDocument()
    expect(container.querySelector('.mdk-table__body-row--skeleton')).not.toBeInTheDocument()
  })

  it('shows skeleton rows instead of overlay on initial load with no data', () => {
    const { container } = render(<DataTable data={[]} columns={basicColumns} loading />)

    const skeletonRows = container.querySelectorAll('.mdk-table__body-row--skeleton')
    expect(skeletonRows.length).toBeGreaterThan(0)
    // One shimmer cell per column keeps the table's final geometry.
    expect(skeletonRows[0]?.querySelectorAll('td').length).toBe(basicColumns.length)
    expect(container.querySelector('.mdk-table__loader-overlay')).not.toBeInTheDocument()
    expect(container.querySelector('.mdk-table__empty-body-wrapper')).not.toBeInTheDocument()
  })

  it('applies fullWidth class when fullWidth is true', () => {
    const { container } = render(<DataTable data={sampleData} columns={basicColumns} fullWidth />)

    expect(container.querySelector('.mdk-table__element--width-full')).toBeInTheDocument()
  })

  it('applies custom wrapper and table classNames', () => {
    const { container } = render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        wrapperClassName="custom-wrapper"
        tableClassName="custom-table"
      />,
    )

    expect(container.querySelector('.mdk-table.custom-wrapper')).toBeInTheDocument()
    expect(container.querySelector('.mdk-table__element.custom-table')).toBeInTheDocument()
  })
})

describe('dataTable with row selection', () => {
  it('renders checkbox column when enableRowSelection is true', () => {
    render(<DataTable data={sampleData} columns={basicColumns} enableRowSelection />)

    const checkboxes = document.querySelectorAll('[role="checkbox"]')
    expect(checkboxes.length).toBeGreaterThan(0)
  })

  it('calls onSelectionsChange when selection changes', async () => {
    const onSelectionsChange = vi.fn()
    render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        enableRowSelection
        onSelectionsChange={onSelectionsChange}
      />,
    )

    const checkboxes = screen.getAllByRole('checkbox')
    fireEvent.click(checkboxes[1]!)

    await waitFor(() => {
      expect(onSelectionsChange).toHaveBeenCalled()
    })
  })
})

describe('dataTable with onRowClick', () => {
  it('makes body rows interactive and fires onRowClick with the row data', () => {
    const onRowClick = vi.fn()
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={onRowClick} />,
    )

    const rows = container.querySelectorAll('.mdk-table__body-row--clickable')
    expect(rows.length).toBe(sampleData.length)
    expect(rows[0]).toHaveAttribute('role', 'button')

    fireEvent.click(screen.getByText('Beta'))
    expect(onRowClick).toHaveBeenCalledWith(sampleData[1])
  })

  it('does not fire onRowClick when the selection checkbox is clicked', () => {
    const onRowClick = vi.fn()
    render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        enableRowSelection
        onRowClick={onRowClick}
      />,
    )

    fireEvent.click(screen.getAllByRole('checkbox')[1]!)
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('activates a row via the Enter key', () => {
    const onRowClick = vi.fn()
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={onRowClick} />,
    )

    fireEvent.keyDown(container.querySelector('.mdk-table__body-row--clickable')!, { key: 'Enter' })
    expect(onRowClick).toHaveBeenCalledWith(sampleData[0])
  })

  it('leaves rows non-interactive when onRowClick is absent', () => {
    const { container } = render(<DataTable data={sampleData} columns={basicColumns} />)

    expect(container.querySelector('.mdk-table__body-row--clickable')).toBeNull()
  })
})

describe('dataTable with showRowChevron', () => {
  it('ends each clickable row with a chevron', () => {
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={vi.fn()} showRowChevron />,
    )

    expect(container.querySelectorAll('.mdk-table-body__row-chevron').length).toBe(
      sampleData.length,
    )
    const lastCell = container.querySelector('tbody tr')!.lastElementChild!
    expect(lastCell.querySelector('.mdk-table-body__row-chevron')).not.toBeNull()
  })

  it('still fires onRowClick when the chevron is clicked', () => {
    const onRowClick = vi.fn()
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={onRowClick} showRowChevron />,
    )

    fireEvent.click(container.querySelector('.mdk-table-body__row-chevron')!)
    expect(onRowClick).toHaveBeenCalledWith(sampleData[0])
  })

  it('shows no chevron without onRowClick', () => {
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} showRowChevron />,
    )

    expect(container.querySelector('.mdk-table-body__row-chevron')).toBeNull()
  })

  it('shows no chevron by default', () => {
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={vi.fn()} />,
    )

    expect(container.querySelector('.mdk-table-body__row-chevron')).toBeNull()
  })

  it('gives the chevron column its 50px width by default', () => {
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={vi.fn()} showRowChevron />,
    )

    const headerCell = container.querySelector('thead tr')!.lastElementChild as HTMLElement
    const bodyCell = container.querySelector('tbody tr')!.lastElementChild as HTMLElement
    expect(headerCell.style.width).toBe('50px')
    expect(bodyCell.style.width).toBe('50px')
    expect((container.querySelector('table') as HTMLElement).style.minWidth).toBe('50px')
  })

  it('takes the chevron column width from rowChevronColumnWidth', () => {
    const { container } = render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        onRowClick={vi.fn()}
        showRowChevron
        rowChevronColumnWidth={78}
      />,
    )

    const headerCell = container.querySelector('thead tr')!.lastElementChild as HTMLElement
    const bodyCell = container.querySelector('tbody tr')!.lastElementChild as HTMLElement
    expect(headerCell.style.width).toBe('78px')
    expect(bodyCell.style.width).toBe('78px')
    expect((container.querySelector('table') as HTMLElement).style.minWidth).toBe('78px')
  })

  it('marks only the chevron cell, leaving the other cells without a class', () => {
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={vi.fn()} showRowChevron />,
    )

    const cells = Array.from(container.querySelector('tbody tr')!.children)
    expect(cells.at(-1)!.className).toBe('mdk-table__cell--row-chevron')
    for (const cell of cells.slice(0, -1)) expect(cell.hasAttribute('class')).toBe(false)
  })

  it('marks the chevron column header too, so its padding and sort slot can shrink', () => {
    const { container } = render(
      <DataTable data={sampleData} columns={basicColumns} onRowClick={vi.fn()} showRowChevron />,
    )

    const headers = Array.from(container.querySelector('thead tr')!.children)
    expect(headers.at(-1)!.classList.contains('mdk-table__cell--row-chevron')).toBe(true)
    for (const header of headers.slice(0, -1)) {
      expect(header.classList.contains('mdk-table__cell--row-chevron')).toBe(false)
    }
  })
})

describe('dataTable with pagination', () => {
  const manyRows: Row[] = Array.from({ length: 15 }, (_, i) => ({
    id: String(i + 1),
    name: `Item ${i + 1}`,
    value: i + 1,
  }))

  it('shows pagination when page count is greater than 1', () => {
    render(<DataTable data={manyRows} columns={basicColumns} enablePagination />)

    expect(screen.getByRole('button', { name: /2/ })).toBeInTheDocument()
  })

  it('hides pagination when enablePagination is false', () => {
    const { container } = render(
      <DataTable data={manyRows} columns={basicColumns} enablePagination={false} />,
    )

    expect(container.querySelector('.mdk-table__pagination-section')).not.toBeInTheDocument()
  })

  it('hides pagination when all rows fit on one page', () => {
    const fewRows: Row[] = Array.from({ length: 3 }, (_, i) => ({
      id: String(i + 1),
      name: `Item ${i + 1}`,
      value: i + 1,
    }))
    const { container } = render(
      <DataTable data={fewRows} columns={basicColumns} enablePagination />,
    )

    expect(container.querySelector('.mdk-table__pagination-section')).not.toBeInTheDocument()
  })

  it('keeps pagination footer at page size 20 when row count is above default page size', () => {
    const { container } = render(
      <DataTable
        data={manyRows}
        columns={basicColumns}
        enablePagination
        pagination={{ pageIndex: 0, pageSize: 20 }}
      />,
    )

    expect(container.querySelector('.mdk-table__pagination-section')).toBeInTheDocument()
  })
})

describe('dataTable with row expansion', () => {
  it('renders expand button and expanded content when enableRowExpansion is true', async () => {
    render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        enableRowExpansion
        renderExpandedContent={(row) => <span>Expanded: {row.original.name}</span>}
      />,
    )

    const expandButtons = screen.getAllByRole('button')
    const firstExpand = expandButtons.find((b) => b.querySelector('svg'))
    expect(firstExpand).toBeDefined()

    fireEvent.click(firstExpand!)

    await waitFor(() => {
      expect(screen.getByText('Expanded: Alpha')).toBeInTheDocument()
    })
  })
})

describe('dataTable sorting', () => {
  it('renders sortable column headers', () => {
    const sortableColumns = [
      columnHelper.accessor('name', {
        header: 'Name',
        cell: (info) => info.getValue(),
        enableSorting: true,
      }),
      columnHelper.accessor('value', {
        header: 'Value',
        cell: (info) => info.getValue(),
      }),
    ]

    render(<DataTable data={sampleData} columns={sortableColumns} />)

    expect(screen.getByText('Name')).toBeInTheDocument()
  })
})

describe('dataTable with manualSorting', () => {
  const namesOf = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll('tbody tr td:first-child'), (cell) => cell.textContent)

  it('sorts the rows itself by default', () => {
    const { container } = render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        sorting={[{ id: 'value', desc: true }]}
      />,
    )

    expect(namesOf(container)).toEqual(['Gamma', 'Beta', 'Alpha'])
  })

  it('keeps the rows in the order given, and the header still shows the sort', () => {
    const { container } = render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        sorting={[{ id: 'value', desc: true }]}
        manualSorting
      />,
    )

    expect(namesOf(container)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(container.querySelectorAll('th.sorted').length).toBe(1)
  })

  it('reports a header click through onSortingChange', async () => {
    const onSortingChange = vi.fn()
    render(
      <DataTable
        data={sampleData}
        columns={basicColumns}
        sorting={[]}
        onSortingChange={onSortingChange}
        manualSorting
      />,
    )

    fireEvent.click(screen.getByText('Value'))
    await waitFor(() => {
      expect(onSortingChange).toHaveBeenCalledWith([{ id: 'value', desc: true }])
    })
  })
})

describe('dataTable with autoResetPageIndex', () => {
  const pageOf = (start: number): Row[] =>
    Array.from({ length: 25 }, (_, i) => ({
      id: String(i + 1),
      name: `Item ${start + i}`,
      value: i,
    }))

  const goToPageTwo = async () => {
    fireEvent.click(screen.getByLabelText('Page 2'))
    await waitFor(() => {
      expect(screen.getByLabelText('Page 2')).toHaveAttribute('aria-current', 'page')
    })
  }

  it('goes back to the first page when the data changes, by default', async () => {
    const { rerender } = render(<DataTable data={pageOf(1)} columns={basicColumns} />)
    await goToPageTwo()

    rerender(<DataTable data={pageOf(100)} columns={basicColumns} />)

    await waitFor(() => {
      expect(screen.getByLabelText('Page 1')).toHaveAttribute('aria-current', 'page')
    })
  })

  it('stays on the page when the data changes and it is off', async () => {
    const { rerender } = render(
      <DataTable data={pageOf(1)} columns={basicColumns} autoResetPageIndex={false} />,
    )
    await goToPageTwo()

    rerender(<DataTable data={pageOf(100)} columns={basicColumns} autoResetPageIndex={false} />)

    await waitFor(() => {
      expect(screen.getByText('Item 110')).toBeInTheDocument()
    })
    expect(screen.getByLabelText('Page 2')).toHaveAttribute('aria-current', 'page')
  })
})

describe('dataTable when the data shrinks under the current page', () => {
  const rowsOf = (count: number): Row[] =>
    Array.from({ length: count }, (_, i) => ({
      id: String(i + 1),
      name: `Item ${i + 1}`,
      value: i,
    }))

  it('falls back to the last page that still has rows', async () => {
    const { rerender } = render(
      <DataTable data={rowsOf(25)} columns={basicColumns} autoResetPageIndex={false} />,
    )
    fireEvent.click(screen.getByLabelText('Page 3'))
    await waitFor(() => {
      expect(screen.getByText('Item 21')).toBeInTheDocument()
    })

    rerender(<DataTable data={rowsOf(5)} columns={basicColumns} autoResetPageIndex={false} />)

    await waitFor(() => {
      expect(screen.getByText('Item 1')).toBeInTheDocument()
    })
  })

  it('leaves a page that is still in range alone', async () => {
    const { rerender } = render(
      <DataTable data={rowsOf(35)} columns={basicColumns} autoResetPageIndex={false} />,
    )
    fireEvent.click(screen.getByLabelText('Page 2'))
    await waitFor(() => {
      expect(screen.getByText('Item 11')).toBeInTheDocument()
    })

    rerender(<DataTable data={rowsOf(25)} columns={basicColumns} autoResetPageIndex={false} />)

    await waitFor(() => {
      expect(screen.getByLabelText('Page 2')).toHaveAttribute('aria-current', 'page')
    })
    expect(screen.getByText('Item 11')).toBeInTheDocument()
  })

  it('keeps a restored page while the rows are still loading', async () => {
    const onPaginationChange = vi.fn()
    const restored = { pageIndex: 2, pageSize: 10 }
    const { rerender } = render(
      <DataTable
        data={[]}
        columns={basicColumns}
        loading
        pagination={restored}
        onPaginationChange={onPaginationChange}
        autoResetPageIndex={false}
      />,
    )
    await act(async () => {})
    expect(onPaginationChange).not.toHaveBeenCalled()

    rerender(
      <DataTable
        data={rowsOf(25)}
        columns={basicColumns}
        pagination={restored}
        onPaginationChange={onPaginationChange}
        autoResetPageIndex={false}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('Item 21')).toBeInTheDocument()
    })
    expect(onPaginationChange).not.toHaveBeenCalled()
  })
})

describe('tableBody', () => {
  it('renders rows from table model', () => {
    const table = {
      getRowModel: () => ({
        rows: [
          {
            id: '0',
            getVisibleCells: () => [
              {
                id: '0-name',
                column: { columnDef: { cell: () => 'Cell1' }, getSize: () => 100 },
                getContext: () => ({}),
              },
            ],
            getIsSelected: () => false,
            getIsExpanded: () => false,
            getAllCells: () => [{ id: '0-name' }],
          },
        ],
      }),
    } as unknown as Table<Row>

    const { container } = render(<TableBody table={table} />)

    expect(container.querySelector('tbody')).toBeInTheDocument()
    expect(container.querySelector('.mdk-table__body-row')).toBeInTheDocument()
    expect(screen.getByText('Cell1')).toBeInTheDocument()
  })

  it('renders expanded content when row is expanded', () => {
    const table = {
      getRowModel: () => ({
        rows: [
          {
            id: '0',
            getVisibleCells: () => [
              {
                id: '0-name',
                column: { columnDef: { cell: () => 'Main' }, getSize: () => 100 },
                getContext: () => ({}),
              },
            ],
            getIsSelected: () => false,
            getIsExpanded: () => true,
            getAllCells: () => [{ id: '0-name' }],
          },
        ],
      }),
    } as unknown as Table<Row>

    render(<TableBody table={table} renderExpandedContent={() => <span>Expanded content</span>} />)

    expect(screen.getByText('Expanded content')).toBeInTheDocument()
  })
})

describe('emptyTableBody', () => {
  it('renders default description', () => {
    render(<EmptyTableBody />)
    expect(screen.getByText('No data present')).toBeInTheDocument()
  })

  it('renders custom description', () => {
    render(<EmptyTableBody description="No items" />)
    expect(screen.getByText('No items')).toBeInTheDocument()
  })

  it('hides content when hideContent is true', () => {
    const { container } = render(<EmptyTableBody hideContent />)

    expect(container.querySelector('.mdk-table__empty-body--hidden')).toBeInTheDocument()
    expect(screen.queryByText('No data present')).not.toBeInTheDocument()
  })
})

describe('tableHeader', () => {
  it('renders header cells from table model', () => {
    const table = {
      getHeaderGroups: () => [
        {
          id: '0',
          headers: [
            {
              id: 'name',
              colSpan: 1,
              getSize: () => 100,
              column: {
                getIsSorted: () => false,
                getCanSort: () => false,
                getToggleSortingHandler: () => undefined,
                columnDef: { header: 'Name' },
                getNextSortingOrder: () => null,
              },
              getContext: () => ({}),
              isPlaceholder: false,
            },
          ],
        },
      ],
    } as unknown as Table<Row>

    const { container } = render(<TableHeader table={table} />)

    expect(container.querySelector('thead')).toBeInTheDocument()
    expect(screen.getByText('Name')).toBeInTheDocument()
  })
})
