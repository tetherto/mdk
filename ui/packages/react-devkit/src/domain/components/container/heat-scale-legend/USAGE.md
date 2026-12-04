# `HeatScaleLegend`

The colour scale under a heatmap grid: what is being measured, the two keys a
ramp cannot carry, and the container's own coolest, median and hottest.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `metric` | Required | `"inletTempC" \| "chipTempC" \| "hashrateThs" \| "powerW"` | - | Which reading the grid is coloured by; names the scale |
| `scale` | Required | `HeatScale` | - | The container's spread, from `heatScaleOf` |
| `className` | Optional | `string` | - | Additional class names |
<!-- END GENERATED: props -->

## Notes

- **Not the same thing as `HeatmapLegend`.** That primitive paints a bar from
  whatever colours it is handed. This one knows the mining scale: that it is
  anchored on the *median* rather than the midpoint, and that a socket can be
  silent or empty — neither of which is a point on a ramp.

- **Pass the scale, not the racks.** `heatScaleOf(racks, metric)` is what the
  grid is already painted from; handing the legend the same value is what
  stops the key and the tiles disagreeing.

- **A silent container keeps its scale.** With no readings the tick row stays
  at its height and empty rather than collapsing, so the legend does not jump
  as a container goes quiet and comes back.

- **The ramp is a fixed gradient in `styles.scss`.** A reading's *fill* is
  interpolated per miner, which no stylesheet could enumerate, but the
  legend's *bar* is only the three endpoints. A spec reads the stylesheet and
  compares it with `HEAT_RAMP`, so changing the channels in `container-heat.ts`
  fails the build rather than leaving the key showing a scale the tiles never
  paint.
