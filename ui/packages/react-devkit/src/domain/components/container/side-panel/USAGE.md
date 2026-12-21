# `SidePanel`

The column beside a socket grid: the container, where the current selection
sits, and the sections a view puts in it.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

### `MetricGrid` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `rows` | Required | `MetricRow[]` | - | - |
| `className` | Optional | `string` | - | Additional class names |

### `PanelHint` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Required | `React.ReactNode` | - | - |

### `PanelSection` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Required | `React.ReactNode` | - | - |
| `title` | Required | `string` | - | - |
| `className` | Optional | `string` | - | Additional class names |

### `SidePanel` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Required | `React.ReactNode` | - | Sections, usually `PanelSection` |
| `subtitle` | Required | `string` | - | Where the selection sits — a miner's rack and socket, a count of picked sockets, or {@link NO_SOCKET_SELECTED} |
| `title` | Required | `string` | - | The container's name: the panel is about the container, whatever is selected in it |
| `className` | Optional | `string` | - | Additional class names |
<!-- END GENERATED: props -->

## Notes

- **It stays on screen with nothing selected.** A panel that appears and
  disappears reflows the grid under the operator's cursor on every click. Use
  `NO_SOCKET_SELECTED` as the subtitle and a `PanelHint` inside the section.

- **Sections, not a fixed row list.** A layout view shows a few readings
  (`layoutMetricsOf`); a heatmap view shows many more (`heatmapMetricsOf`). `PanelSection` labels each
  block so a screen reader can skip between them.

  ```tsx
  <SidePanel
    title={layout.container.name}
    subtitle={selected === undefined ? NO_SOCKET_SELECTED : socketLabelOf(selected)}
  >
    <PanelSection title="Miner Metrics">
      {selected === undefined ? (
        <PanelHint>Select a socket to see its miner.</PanelHint>
      ) : (
        <MetricGrid rows={layoutMetricsOf(selected.miner)} />
      )}
    </PanelSection>
  </SidePanel>
  ```

- **`MetricGrid` rows can carry a socket state,** and are drawn in that state's
  color — so a status in the panel and its tile in the grid cannot say
  different things about the same miner. `layoutMetricsOf` and
  `heatmapMetricsOf` already set it on their status row.

- **The subtitle names the rack as well as the socket.** A site may number
  sockets from one per rack, so `socketLabelOf` is what tells two "Socket 2"s
  apart.

- **The panel fills the column it is placed in.** It has no width of its own,
  so a page's grid decides it (the design's 360px column beside the workbench,
  the full width under it on a narrow screen). Inside
  `.mdk-socket-workbench__body` it is 360px.
