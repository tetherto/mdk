# `EmptyState`

Placeholder shown when a list, table or panel has no data to display.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `description` | Required | `React.ReactNode` | - | Description text or ReactNode displayed below the image |
| `action` | Optional | `React.ReactNode` | - | What to do about it, e.g. a link to where a source is set up: shown under the description |
| `className` | Optional | `string` | - | Additional CSS class name |
| `image` | Optional | `EmptyStateImage` | `"default"` | Image to display. Use "default" for the standard illustration, "simple" for a minimal icon, or pass a custom ReactNode |
| `layout` | Optional | `"inline" \| "block"` | `"block"` | `block` centres the image over the description, to fill a panel or chart; `inline` puts a small image beside the description and the action under them, aligned left, for a tile or a line of text |
| `size` | Optional | `"sm" \| "md" \| "lg"` | `"md"` | Size variant controlling spacing and icon dimensions |
<!-- END GENERATED: props -->

## Example

```tsx
<EmptyState description="No miners found" />
<EmptyState description="No alerts in the selected range" image="simple" size="sm" />
<EmptyState
  description={<span>No data &mdash; try a different filter.</span>}
/>
```

## Notes

- Use inside the body of tables and cards, not as the root of a page
- Pass a custom `image` (e.g. a brand illustration) to replace the icon
- `action` sits under the description, e.g. a link to where the missing source is set up.
- `layout="inline"` puts a small (14px) image beside the description and the action under them, aligned left, for
  a tile or a line of text. `size` then sets only the description's font size.
