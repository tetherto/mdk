# Progress

An accessible progress bar: a track filled to `value / max`, or a moving bar while the amount is unknown. Built on
Radix Progress, which sets `role="progressbar"` and the `aria-value*` attributes.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `className` | Optional | `string` | - | Additional class for the root element |
| `max` | Optional | `number` | `100` | The value that fills the bar. Not above 0 (a total that hasn't arrived), the bar is indeterminate |
| `size` | Optional | `"default" \| "thin"` | `"default"` | Bar thickness: `default` is 8px, `thin` is 4px |
| `value` | Optional | `number \| null` | - | How far along, from 0 to `max`. `null` (or omitted) shows an indeterminate bar, as does a value that is not a finite number (`done / total` with `total` 0) |
<!-- END GENERATED: props -->

## Example

```tsx
import { Progress } from '@tetherto/mdk-react-devkit'

<Progress value={60} aria-label="Firmware update" />

// Out of a total other than 100, thinner
<Progress value={uploaded} max={total} size="thin" aria-label="Upload" />

// The amount is unknown
<Progress value={null} aria-label="Loading" />
```

## Notes

- The fill is drawn by the component; pass `value`, never a `style`. Values are clamped to the range from 0 to `max`:
  values below 0 leave the track empty, and values above `max` fill it completely
- A `value` that is not a finite number (`done / total` with `total` 0) or a `max` not above 0 shows the indeterminate
  bar, as Radix reports it, rather than a full or empty one
- Give the bar an accessible name with `aria-label` (or `aria-labelledby`), since it has no visible label of its own
- `value={null}` (the default) is indeterminate: a segment slides along the track. For users who prefer reduced
  motion it is a still, dimmed full-width bar instead, so pair it with a label that says the work is ongoing
- Style the indeterminate state off Radix's `[data-state='indeterminate']` on `.mdk-progress`
- The track is `--mdk-color-white-alpha-024` and the fill `--mdk-color-primary`, as the Slider's rail and range. Override
  `.mdk-progress` / `.mdk-progress__indicator` in `@layer app` to recolour it
- `Progress.Root` and `Progress.Indicator` are the unstyled Radix parts, for a bar laid out by hand
