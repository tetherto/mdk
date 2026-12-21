# `DataTable`

Sortable, paginated, optionally selectable / expandable table built on
TanStack React Table. Controlled and uncontrolled modes for each piece of
state.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `columns` | Required | `ColumnDef<I, any>[]` | - | The column configuration table. See https://tanstack.com/table/v8/docs/guide/column-defs |
| `data` | Required | `I[]` | - | The data to be shown in the table. See https://tanstack.com/table/v8/docs/guide/data |
| `autoResetPageIndex` | Optional | `boolean` | `true` | Go back to the first page whenever `data` or the sorting changes. Set it to `false` for a table whose `data` is replaced on a timer (a polled list, say), so a refresh does not take the reader off the page they are on |
| `bordered` | Optional | `boolean` | `false` | Add borders to all cells |
| `canRowExpand` | Optional | `(row: Row<I>) => boolean` | `() => true` | Callback to check if a row can be expanded |
| `contentClassName` | Optional | `string` | - | Classname of the content element |
| `defaultSorting` | Optional | `SortingState` | `[]` | Default sorting applied when the table is first mounted (uncontrolled mode). Ignored when `sorting` is provided |
| `enableMultiRowSelection` | Optional | `boolean` | `true` | Enables selection of multiple rows |
| `enablePagination` | Optional | `boolean` | `true` | Show pagination |
| `enableRowExpansion` | Optional | `boolean` | `false` | Show a columns with a button which can expand the row |
| `enableRowSelection` | Optional | `boolean \| ((row: Row<I>) => boolean)` | `false` | Show a checkbox column and enables selection |
| `expandedRows` | Optional | `ExpandedState` | - | Specify the expanded rows If `undefined`, the expansions are managed internally Object with the key of row ID and a boolean specifying if the row is selected. The default row ID is the index. This can be changed using `getRowId` prop |
| `fullWidth` | Optional | `boolean` | `true` | Is table full width |
| `getRowId` | Optional | `(row: I, index: number, parent?: Row<I> \| undefined) => string` | `index` | Get the row ID for a row. If not specified index is the default row ID |
| `loading` | Optional | `boolean` | `false` | Show a loading indicator overlay |
| `manualSorting` | Optional | `boolean` | `false` | Keep the rows in the order of `data` and leave sorting to the caller. Use it when `data` is already sorted, for example one page of a list the server sorts: the headers still show and change `sorting`, and `onSortingChange` tells you which order to ask for |
| `onExpandedRowsChange` | Optional | `(expandedRows: ExpandedState) => void` | - | Callback to be called when the rows are expanded or collapsed |
| `onPaginationChange` | Optional | `(pagination: PaginationState) => void` | - | Callback to be called when the pagination params change |
| `onRowClick` | Optional | `(rowData: I) => void` | - | Called when a body row is clicked. When set, rows become interactive (pointer cursor, `role="button"`, keyboard-activatable with Enter/Space). Clicks originating from an interactive control in the row (button, link, input, checkbox, or anything marked `data-no-row-click`) are ignored, so the selection checkbox and expand toggle keep working independently |
| `onSelectionsChange` | Optional | `(selections: RowSelectionState) => void` | - | Callback to be called when the row are selected / unselected |
| `onSortingChange` | Optional | `(sorting: SortingState) => void` | - | Callback to be called when the sorting changes |
| `pagination` | Optional | `PaginationState` | `undefined` | Specify the pagination params. Object of shape { pageIndex: number, pageSize: number }. If `undefined` then the pagination is managed internally |
| `renderExpandedContent` | Optional | `(row: Row<I>) => React.ReactNode` | - | Render the content of the expanded row. Required when `enableRowExpansion` is `true` |
| `rowChevronColumnWidth` | Optional | `number` | `50` | Width of the row chevron's column, in px. Only applies when `showRowChevron` shows the chevron. The width is written on the cells inline and counts toward the table's minimum width, as for any column that sets `size` |
| `selections` | Optional | `RowSelectionState` | `undefined` | Specify the selected rows. If `undefined`, the selections are managed internally Object with the key of row ID and a boolean specifying if the row is selected. The default row ID is the index. This can be changed using `getRowId` prop |
| `showRowChevron` | Optional | `boolean` | `false` | Show a chevron at the end of each row, to mark that a click on the row opens something. Only applies when `onRowClick` is set |
| `sorting` | Optional | `SortingState` | `undefined` | Specify the sorting params. If `undefined` then the sorting is managed internally |
| `tableClassName` | Optional | `string` | - | Classname of the table element |
| `wrapperClassName` | Optional | `string` | - | Classname of the wrapper element |
<!-- END GENERATED: props -->

## Props detail

Notes on individual props; the generated Props section lists them all.

> [!NOTE]
> Setting `onRowClick` makes every body row `role="button"`, focusable, and keyboard-activatable
> (Enter/Space). Clicks starting inside a `button`, `a`, `input`, `label`, `[role="checkbox"]`, or
> anything marked `data-no-row-click` are ignored, so the selection checkbox and expand toggle keep
> working independently of the row click.

### Rows sorted by the caller

By default the table sorts the rows it is given. When `data` is already in order (one page of a list the server sorts,
say), set `manualSorting`: the rows stay as given, the headers still show `sorting` and report a click through
`onSortingChange`, and you ask for the new order yourself.

```tsx
<DataTable<Miner>
  data={page.items}
  columns={columns}
  enablePagination={false}
  sorting={sorting}
  onSortingChange={setSorting}
  manualSorting
/>
```

`manualSorting` covers sorting only. The example turns pagination off because `data` is already one page: left on, the
table would page those rows a second time. Render your own pager for the list instead.

### Row chevron

With `onRowClick` set, `showRowChevron` ends each row with a chevron, to mark that the row opens something. It is off
by default and does nothing without `onRowClick`.

The chevron's column is `50px` wide; set `rowChevronColumnWidth` (in px) for another width. The width is written on
the cells inline, so a stylesheet cannot change it. The chevron's own box and its cell's padding come from the
`--mdk-table-row-chevron-size` and `--mdk-table-row-chevron-cell-padding` custom properties (see below).

### Page reset

The table goes back to its first page whenever `data` or the sorting changes. For a table whose `data` is replaced on
a timer, set `autoResetPageIndex={false}` so a refresh leaves the reader on their page. If a refresh leaves fewer rows
than their page starts at, the table falls back to the last page that still has rows. While `loading` is set the
page is kept as it is, so a page restored before the rows arrive is not lost.

### Column width and density

> [!IMPORTANT]
> A column without `size` is sized by its content. With `fullWidth` (the default) the table fills its container and shares
> any spare width among its columns; with `fullWidth={false}` it is only as wide as its columns. Set `size` on a column def to pin it to
> that width, or `minSize` to give it a floor. The table's `min-width` is the sum of those `size` and `minSize` values, so in a
> narrower container it scrolls sideways instead of squeezing pinned columns. `maxSize` only takes effect with `size` (it caps the
> pinned width): browsers ignore `max-width` on table cells, so a column with only `maxSize` is sized by its content.

There is no density prop. Body cells use `16px` padding and header cells `10px 16px`, so a header row is about `40px` tall. To change
the density, set these custom properties on the table (`tableClassName`) or any ancestor; each falls back to the default
shown, so a table that sets none of them keeps the defaults:

| Custom property                         | Applies to                                  | Default                    |
| --------------------------------------- | ------------------------------------------- | -------------------------- |
| `--mdk-table-margin`                    | the wrapper's margin (set it on the wrapper, via `wrapperClassName`, or above) | `10px 0` |
| `--mdk-table-header-cell-padding`       | header cell padding                         | `10px 16px`                |
| `--mdk-table-header-font-size`          | header text size                            | `12px`                     |
| `--mdk-table-header-font-weight`        | header text weight                          | `600`                      |
| `--mdk-table-header-line-height`        | header line height                          | `1.5715`                   |
| `--mdk-table-cell-padding`              | body cell padding                           | `16px`                     |
| `--mdk-table-cell-font-size`            | body text size                              | `14px`                     |
| `--mdk-table-cell-line-height`          | body line height                            | `1.5715`                   |
| `--mdk-table-row-chevron-cell-padding`  | padding of the row chevron's cells          | each cell's own padding    |
| `--mdk-table-row-chevron-sort-slot`     | sort slot kept in the chevron header        | `24px`                     |
| `--mdk-table-row-chevron-size`          | width and height of the row chevron         | `16px`                     |

Colors already have their own tokens: `--mdk-table-bg`, `--mdk-table-border`, `--mdk-table-header-bg`,
`--mdk-table-text-primary` (header text), `--mdk-table-cell-text` and `--mdk-table-row-border`.

Custom properties inherit, so a table nested inside an expanded row takes the outer table's values unless it sets its
own.

```scss
.compact-table {
  --mdk-table-header-cell-padding: 6px 12px;
  --mdk-table-cell-padding: 8px 12px;
}
```

```tsx
const columns: DataTableColumnDef<Miner>[] = [
  { accessorKey: "id", header: "ID", size: 80 },
  { accessorKey: "status", header: "Status", size: 100 },
]
```

### Scrollbar

The horizontal scrollbar is 4px and gray, and its thumb only shows while the pointer is over the table or focus is in it, so it is
not always visible. The table styles it in the `mdk` cascade layer, so an app's own global scrollbar rules must sit in
`@layer base`: unlayered rules outrank every layered one, and would restyle the table's scrollbar too.

### Column `meta`

| Field   | Applied by `DataTable` | Description                            |
| ------- | ---------------------- | -------------------------------------- |
| `align` | Yes                    | `left` \| `center` \| `right` on cells |

## Example

```tsx
<DataTable<Miner>
  data={data}
  columns={columns}
  getRowId={(row) => row.id}
  enablePagination
/>
```

## Data contracts

`DataTableColumnDef`, `DataTableRow`, `DataTableSortingState`,
`DataTablePaginationState`, `DataTableRowSelectionState`, `DataTableExpandedState`
are re-exported from `@tetherto/mdk-react-devkit`.
