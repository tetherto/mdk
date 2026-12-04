# Heatmap

A generic grid of value-coloured cells on a low→high gradient, plus a matching
`HeatmapLegend`. Presentational and domain-agnostic — pass a row-major matrix of
cells and an optional `[min, max]` range (auto-derived otherwise).

Use `renderCell` to overlay domain content (e.g. PDU socket borders, selection,
tooltips) without forking the primitive; the grid still owns each cell's
background colour.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

### `Heatmap` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `data` | Required | `HeatmapCell[][]` | - | Rows of cells (row-major). Rows may be ragged |
| `ariaLabel` | Optional | `string` | `"Heatmap"` | Accessible label for the grid |
| `className` | Optional | `string` | - | Additional class for the root element |
| `colors` | Optional | `readonly string[]` | `HEATMAP_GRADIENT` | Gradient stops low→high. Defaults to the cold→hot `HEATMAP_GRADIENT` |
| `emptyColor` | Optional | `string` | `#000000` | Colour used for `null` cells |
| `max` | Optional | `number` | `auto` | Range ceiling (maps to the last gradient stop); auto-derived from the finite values when omitted |
| `min` | Optional | `number` | `auto` | Range floor (maps to the first gradient stop); auto-derived from the finite values when omitted |
| `renderCell` | Optional | `(cell: HeatmapCell, context: HeatmapCellContext) => React.ReactNode` | - | Override the cell's inner content — e.g. to overlay socket borders, selection, or tooltips for a PDU grid. The primitive still owns the cell's background colour (passed via `context.color`) |
| `showValues` | Optional | `boolean` | `false` | Render each cell's value/label as text |

### `HeatmapLegend` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `max` | Required | `string \| number` | - | Value (or pre-formatted label) at the high end of the scale |
| `min` | Required | `string \| number` | - | Value (or pre-formatted label) at the low end of the scale |
| `className` | Optional | `string` | - | Additional class for the root element |
| `colors` | Optional | `readonly string[]` | `HEATMAP_GRADIENT` | Gradient stops low→high, as plain `#RRGGBB`. A stop whose channels cannot be read — `rgb(var(--token))`, a named colour — cannot be interpolated |
| `label` | Optional | `string` | - | Heading above the gradient bar (e.g. "Temperature") |
| `midLabel` | Optional | `React.ReactNode` | - | A label between `min` and `max` — the design's "41° median". Only worth showing when the middle of the scale means something (a median, a target), not merely the arithmetic midpoint |
| `steps` | Optional | `number` | `colors.length` | How many swatches a `stepped` legend draws. Ignored by `gradient`. Give `colors` one entry per step whenever the heatmap beside it paints fixed buckets, so each swatch is the colour that bucket actually gets. Other counts are blended across the range rather than snapped to the nearest stop, which would show one colour twice |
| `unit` | Optional | `string` | - | Unit suffix appended to `min`/`max` |
| `variant` | Optional | `"gradient" \| "stepped"` | `"gradient"` | Whether the scale reads as a continuous bar or as discrete swatches |
<!-- END GENERATED: props -->

## Example

```tsx
import { Heatmap, HeatmapLegend } from "@tetherto/mdk-react-devkit"

<Heatmap
  data={[
    [{ value: 20 }, { value: 45 }],
    [{ value: 70 }, { value: null }],
  ]}
  showValues
/>
<HeatmapLegend label="Temperature" min={20} max={85} unit="°C" />
```

## Notes

- The colour scale is exported as `getHeatmapColor(value, min, max, stops?)` and
  the default palette as `HEATMAP_GRADIENT` (cold→hot: blue → green → yellow →
  red) from `@tetherto/mdk-react-devkit`.
- `null` values render `emptyColor` and no text
- Values outside `[min, max]` are clamped to the end stops

### Legend variants

- **`variant="gradient"` (default) is for an interpolated scale**, as `Heatmap`
  itself draws.
- **`variant="stepped"` is for a scale that buckets values into fixed steps.** A
  continuous bar there promises a precision the colours do not have.
- **Give `colors` one entry per step.** `steps` defaults to `colors.length`, and
  that one-to-one case is the one to aim for: each swatch is then exactly the
  colour its bucket gets. Pass the colours the grid is painted with, not
  `HEATMAP_GRADIENT`, or the legend describes a scale the grid never uses.
- A container's socket grid interpolates its colours rather than stepping them;
  its key is the domain `HeatScaleLegend`.
- Other counts are blended across the full range rather than snapped to the
  nearest stop, which would hand two buckets the same colour.
- **Pass `colors` as plain `#RRGGBB`.** Anything the channels cannot be read out
  of — `rgb(var(--token))`, `hsl(…)`, a named colour — is a trap: the legend
  falls back to nearest-stop sampling, but `Heatmap` itself runs every cell
  through `getHeatmapColor`, which returns `HEATMAP_FALLBACK_COLOR` (black) for a
  stop it cannot parse. A themed palette has to be resolved to hex before it
  reaches either component.
- The swatches are `aria-hidden`: they repeat what the min/max labels already
  say, and announcing unnamed colours helps nobody.
- **`midLabel` is only worth setting when the middle means something** — a
  median, a target — not merely the arithmetic midpoint between the ends.
