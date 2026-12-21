# `ConsumptionBreakdown`

How a site's power consumption splits between its meters: one bar with each part's name and share inside its
segment, then a table of each source's consumption in kW and share of the total.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `rows` | Required | `ConsumptionBreakdownRow[]` | - | The rows of the table under the bar, in the order to list them |
| `slices` | Required | `ShareBarSegment[]` | - | The parts of the consumption for the bar, in the order to draw them |
| `className` | Optional | `string` | - | Custom className for the root element |

### `ShareBarSegment`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `id` | Required | `string` | - | Stable key for the segment |
| `name` | Required | `string` | - | Name shown inside the segment and in its hover title |
| `sharePct` | Required | `number` | - | The segment's share of the whole, 0 to 100; segments are sized in proportion to it |
| `color` | Optional | `string` | `a neutral gray` | Any CSS color: the segment's top edge and label, and its tint |

### `ConsumptionBreakdownRow`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `id` | Required | `string` | - | Stable key for the row |
| `source` | Required | `string` | - | What the row measures, e.g. "PM-01 · Container 1" or "Site meter (total)" |
| `color` | Optional | `string` | `a neutral gray` | Color of the square before the source, any CSS color; match the row's slice |
| `isTotal` | Optional | `boolean` | `false` | Marks the row that holds the total, which is set in a heavier weight |
| `powerKw` | Optional | `number` | - | Consumption in kW; leave undefined where there is no reading, and the cell shows "-" |
| `sharePct` | Optional | `number` | - | Share of the total, 0 to 100; leave undefined where there is no reading |
<!-- END GENERATED: props -->

## Minimal example

```tsx
import { ConsumptionBreakdown } from '@tetherto/mdk-react-devkit'

;<ConsumptionBreakdown
  slices={[
    { id: 'pm-01', name: 'PM-01', sharePct: 48.2, color: '#f7931a' },
    { id: 'pm-02', name: 'PM-02', sharePct: 41.3, color: '#3b82f6' },
    { id: 'rest', name: 'Not metered', sharePct: 10.5 },
  ]}
  rows={[
    { id: 'total', source: 'Site meter (total)', powerKw: 1684.2, sharePct: 100, isTotal: true },
    {
      id: 'pm-01',
      source: 'PM-01 · Container 1',
      powerKw: 811.78,
      sharePct: 48.2,
      color: '#f7931a',
    },
    {
      id: 'pm-02',
      source: 'PM-02 · Container 2',
      powerKw: 695.57,
      sharePct: 41.3,
      color: '#3b82f6',
    },
    { id: 'rest', source: 'Not metered', powerKw: 176.85, sharePct: 10.5, color: '#6b7280' },
  ]}
/>
```

## Notes

- The component does no arithmetic: the hook that shapes the data works out each share, decides what the shares are
  of, and adds a slice for what no meter covers so the bar adds up to the whole.
- The slices and the rows are separate lists so the table can carry a row the bar has no segment for, such as the
  site meter's total. Give a row the same `color` as its slice.
- Leave `powerKw` and `sharePct` undefined where nothing was measured (a site meter that reported nothing): `-` reads
  as "no reading", where `0.00` would read as "drew nothing".
- kW and shares show two decimals. A segment too narrow for its label cuts it off and shows it whole on hover.
- In a container narrower than 600px the bar drops the names and keeps the shares, and the table tightens its cells.
- Shares are percentages, 0 to 100. The bar fills its width when they add up to 100; a slice with no share is left
  out, and with no share above zero the bar is an empty track.
- The bar is one image to a screen reader: its name lists each part and its share.
- `ShareBar` is exported on its own for a bar without the table.
- The table sits on its parent's background with its header band on the surface color, ruled in white at 10%; cells
  are inset 15px inside its border, and the last row leaves its rule to the border. Wider than 600px, the share column
  is 276px.
