# `Workbench`

The working surface of a container view: the container's efficiency, the
grid's tools, the socket grid itself and its key.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `faceOf` | Required | `(socket: LayoutSocket<TMiner>) => SocketFace \| undefined` | - | What a tile shows; the view decides |
| `isSelected` | Required | `(miner: TMiner) => boolean` | - | Whether a miner is picked. A predicate, so one or many selections both fit |
| `layout` | Required | `LayoutView<TMiner>` | - | The container the grid draws |
| `onSelect` | Required | `(miner: TMiner) => void` | - | Called with the miner of the socket that was clicked |
| `actions` | Optional | `React.ReactNode` | - | Controls opposite the container's efficiency — Select all, a metric picker |
| `className` | Optional | `string` | - | Additional class names |
| `isEmptySelected` | Optional | `(socket: LayoutSocket<TMiner>) => boolean` | `() => false` | Whether an empty socket is picked. Read only with `onSelectEmpty` |
| `legend` | Optional | `React.ReactNode` | - | The key under the grid |
| `onExport` | Optional | `VoidFunction` | - | Called for the Export tool. Omitted hides it: the devkit builds no files and reaches for no `window`, so a consumer that cannot export should not be offered the button |
| `onPrint` | Optional | `VoidFunction` | - | Called for the Print tool. Omitted hides it, for the same reason |
| `onSelectEmpty` | Optional | `(socket: LayoutSocket<TMiner>) => void` | - | Called with an empty socket when it is clicked. Given one, an empty socket is a button like a filled one: in the tab order, `aria-pressed`, and drawn with the same selected border. Omitted, an empty socket is a non-interactive `role="img"` tile, which is what a view that only commands miners (power adjustment) wants |
| `unitNoun` | Optional | `string` | `"Container"` | What the operator calls this unit, for the efficiency label. A site that groups its miners into pods or sheds reads "Pod Efficiency" |
<!-- END GENERATED: props -->

## Notes

- **Zoom and ordered view are the workbench's own.** They change nothing
  outside the grid, so making every view hold them would be ceremony. Reach
  for `SocketGrid` directly if a view needs to drive them from elsewhere.

- **Export and print are not.** They produce a file or drive the browser, which
  is the consumer's business — the devkit builds no files and reaches for no
  `window`. Pass `onExport` / `onPrint` to get the buttons; omit them and the
  buttons are not rendered, because a control that does nothing is worse than
  no control. `toCsvColumns` and `downloadText` come from
  `@tetherto/mdk-ui-foundation`; the socket rows, columns, and file name from
  the devkit.

  ```tsx
  <Workbench
    layout={layout}
    faceOf={layoutFaceOf}
    isSelected={selection.isSelected}
    onSelect={selection.onSelect}
    onExport={() =>
      downloadText(
        toCsvColumns(SOCKET_CSV_COLUMNS, socketRowsOf(layout)),
        socketCsvFileName(layout),
        'text/csv',
      )
    }
  />
  ```

- **`faceOf` decides what the tiles say,** so one workbench serves the layout,
  power-adjustment and heatmap views. A layout tile carries the miner's power
  *and* the socket's current; a heatmap tile carries one reading and a color.

- **`actions` sits opposite the efficiency,** for the controls a particular view
  adds — Select all on power adjustment, the metric picker on the heatmap.

- **`legend` is a slot, not a fixed `SocketLegend`.** The heatmap's key is a
  color ramp, not a list of states, and the workbench should not have to know
  the difference.

- **It is one bordered panel.** The efficiency label sits over its value, the
  tools 16px under it, then the grid and its legend 24px apart. The grid is a
  600px viewport the racks scroll inside; set `--mdk-workbench-grid-height` on
  the workbench for another height. Printed, the viewport and frame drop away
  so the grid prints in full.

- **Empty sockets are pickable through the grid's own props.** `onSelectEmpty`
  and `isEmptySelected` pass straight through to `SocketGrid`; see its notes.
