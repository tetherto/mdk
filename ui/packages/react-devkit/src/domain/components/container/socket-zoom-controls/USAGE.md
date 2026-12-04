# `SocketZoomControls`

Zoom out, in and reset for a `SocketGrid`, one level at a time.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `onZoomChange` | Required | `(zoom: 1 \| 0.75 \| 1.25 \| 1.5) => void` | - | Called with the next level when a button is pressed |
| `zoom` | Required | `1 \| 0.75 \| 1.25 \| 1.5` | - | The current zoom level; hold it in the page so the grid cannot disagree |
| `className` | Optional | `string` | - | Additional class names |
<!-- END GENERATED: props -->

## Notes

- **Fixed levels, not free zoom** (`ZOOM_LEVELS`: 0.75, 1, 1.25, 1.5).
  Sockets carry text that stops being legible below the first and wrap badly
  above the last, so the range is bounded rather than continuous.

- **Buttons disable at the ends of the range,** and Reset disables at
  `DEFAULT_ZOOM`, so the operator can see there is nothing further instead of
  clicking into a no-op.

- **Controlled only.** Hold the `Zoom` in the page and pass it to both this
  and the grid, so the two cannot disagree. `Workbench` holds its own zoom and
  draws its own zoom buttons, so skip this control there.
