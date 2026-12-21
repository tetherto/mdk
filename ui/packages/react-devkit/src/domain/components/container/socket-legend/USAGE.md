# `SocketLegend`

What each socket color in a `SocketGrid` means, with how many sockets show it.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `caption` | Optional | `string` | - | What the numbers on a socket tile mean, spelled out under the keys |
| `className` | Optional | `string` | - | Additional class names |
| `stateCounts` | Optional | `ReadonlyMap<"error" \| "high" \| "low" \| "empty" \| "normal" \| "sleep" \| "offline" \| "mining-error", number>` | - | Sockets per state. With it each key carries its count; without it the legend is the plain key the design shows |
| `stateLabels` | Optional | `Partial<Record<"error" \| "high" \| "low" \| "empty" \| "normal" \| "sleep" \| "offline" \| "mining-error", string>>` | `SOCKET_STATE_LABELS` | Wording for some or all of the state keys, for a site that names a state differently ("Sleeping" for `sleep`). A state left out keeps the devkit's label; the colors and order do not change |
<!-- END GENERATED: props -->

## Notes

- **Every state is listed even at zero,** so the legend reads the same from one
  container to the next and an operator can see that a state is _absent_
  rather than wondering whether it is missing.

- **`stateCounts` is the map `socketStateCountsOf(racks)` returns.** A state
  missing from the map counts zero, so you never have to pre-fill it.

- **`caption` is where the tile number is explained.** Each tile shows the
  lines the grid's `faceOf` returns; without a caption saying what unit they
  are in, the grid is ambiguous. Change it alongside `faceOf`.

- The swatches take their colors from the same socket-state mapping as the
  grid's tiles, so a key cannot come to mean something the tiles do not.

- **`stateLabels` renames keys, nothing else.** Pass only the states a site
  words differently, for example `stateLabels={{ sleep: 'Sleeping' }}`; the
  rest keep `SOCKET_STATE_LABELS`. A tile's accessible name still uses the
  devkit label, so keep the two close in meaning.
