# `RackTable`

The racks of one container as a dense table: efficiency, consumption and hash
rate per rack.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `racks` | Required | `RackRow[]` | - | The container's racks, already in display units |
| `className` | Optional | `string` | - | Additional class names |
| `rackHeader` | Optional | `string` | `"Rack"` | Heading of the first column |
<!-- END GENERATED: props -->

## Notes

- **Sized to sit inside a `ContainerCard`.** A 28px header band and 32px rows
  ruled faintly between, on the card's own background. No column sets a
  `size` (DataTable would write it inline on every cell); the table uses a fixed
  layout with columns of 120px, 140px, 140px and the rest. To change them, set
  `--mdk-rack-table-name-width` (first column) or `--mdk-rack-table-metric-width`
  (second and third) on `.mdk-rack-table__content`, the table's scroll section.

- **The rows are not interactive on purpose.** Inside a card, the whole card is
  the click target, so rows carry no hover state, no pointer and no sorting —
  a row that looked clickable but did something different from the card would
  be worse than one that looks inert.

- **`rackHeader` exists for sites that do not call them racks.** It only
  retitles the first column; it does not change the data.

- **Values arrive in display units.** `efficiencyWPerThs` is `undefined`, not
  `0`, when a rack has no hashrate — the table then shows the fallback rather
  than a misleading zero.
