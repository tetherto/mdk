# `SocketGrid`

Every rack of a container as a block of sockets, tinted by miner status, each
showing its socket number and its miner's hash rate. A socket holding a miner
is a button that selects it.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `faceOf` | Required | `(socket: LayoutSocket<TMiner>) => SocketFace \| undefined` | - | What a tile shows; the view decides, so one grid serves all of them |
| `isSelected` | Required | `(miner: TMiner) => boolean` | - | Whether a miner is picked. A predicate, so one or many selections both fit |
| `layout` | Required | `LayoutView<TMiner>` | - | The container, as a view: the grid reads its racks and its ordering |
| `onSelect` | Required | `(miner: TMiner) => void` | - | Called with the miner of the socket that was clicked |
| `className` | Optional | `string` | - | Additional class names |
| `isEmptySelected` | Optional | `(socket: LayoutSocket<TMiner>) => boolean` | `() => false` | Whether an empty socket is picked. Read only with `onSelectEmpty` |
| `onSelectEmpty` | Optional | `(socket: LayoutSocket<TMiner>) => void` | - | Called with an empty socket when it is clicked. Given one, an empty socket is a button like a filled one: in the tab order, `aria-pressed`, and drawn with the same selected border. Omitted, an empty socket is a non-interactive `role="img"` tile, which is what a view that only commands miners (power adjustment) wants |
| `ordered` | Optional | `boolean` | `false` | One list of every socket in position order, instead of a column per rack |
| `zoom` | Optional | `1 \| 0.75 \| 1.25 \| 1.5` | `1` | Socket size multiplier |
<!-- END GENERATED: props -->

## Notes

- **One grid serves three views.** Layout, power adjustment and heatmap are the
  same grid with different props, so they cannot drift apart. `faceOf` decides
  what a tile says — and how many lines it says it in, since a layout tile
  carries the miner's power *and* the socket's current:

  ```tsx
  const layoutFaceOf = ({ miner, currentA }: LayoutSocket): SocketFace | undefined => {
    const current = currentA === null ? '- A' : formatCurrentA(currentA)
    if (miner === null) return currentA === null ? undefined : { lines: [current] }
    return { lines: [formatMinerPowerKw(miner.powerW), current] }
  }

  <SocketGrid layout={layout} faceOf={layoutFaceOf} isSelected={isSelected} onSelect={onSelect} />
  ```

  For a heatmap, the face carries a color as well. `useHeatmap` builds it, and
  gives an empty socket no face, so the legend's "No metric" and "Vacant" keys
  stay distinct:

  ```tsx
  const { metric, onMetricChange, scale, faceOf } = useHeatmap(layout)

  <SocketGrid layout={layout} faceOf={faceOf} isSelected={isSelected} onSelect={onSelect} />
  ```

- **Whatever a tile shows, a screen reader hears.** The face lines go into the
  tile's accessible name along with its position, miner and state, so the
  reading is not visual-only.

- **An empty socket is not a control, unless you make it one.** By default it
  renders as `<div role="img">` with a label, not a disabled button, so it is
  announced once and skipped by tab order rather than being a stop that does
  nothing. A view that has something to say about an empty socket (a layout
  view's panel saying "No miner in this socket") passes `onSelectEmpty` and
  `isEmptySelected`: the tile becomes a button, reachable by keyboard, marked
  `aria-pressed` and drawn with the same selected border as a filled one. No
  delegated click handler reading the grid's class names is needed.

  ```tsx
  const [emptyPosition, setEmptyPosition] = useState<string>()

  <SocketGrid
    layout={layout}
    faceOf={layoutFaceOf}
    isSelected={isSelected}
    onSelect={onSelect}
    isEmptySelected={(socket) => socket.position === emptyPosition}
    onSelectEmpty={(socket) => setEmptyPosition(socket.position)}
  />
  ```

- **One selection predicate, not two props.** `isSelected` covers both the
  single miner a layout view opens in a `SidePanel` and the set a power
  adjustment picks for a bulk command — the grid does not need to know which
  it is talking to.

- **The PDU and the miner are kept apart.** `data-power` on a tile says whether
  the socket is powered; the tint says what its miner is doing. A powered
  socket can hold a miner that is off, and a socket with no PDU reading gets an
  outline rather than a fill, so it reads as neither on nor off.

- **Rack geometry is approximated.** The layout gives a socket a position but
  no row or column. `ordered` drops the per-rack columns for one list in
  position order; either way, do not read the grid as a physical picture of the
  rack.

- **Pair it with `.mdk-socket-workbench`** when you also show a `SidePanel`:
  the block lays out a row of grid-plus-panel, which is the arrangement every
  consumer needs. `Workbench` wraps the grid with its tools and key and is
  usually the better starting point.
