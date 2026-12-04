# Tag

A small inline label used to display categories, statuses, or metadata. Renders as a `<span>` with a color variant modifier.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Optional | `React.ReactNode` | - | Children content |
| `className` | Optional | `string` | - | Custom className for the root element |
| `color` | Optional | `string` | `"dark"` | A colour variant, filled with white text; or any CSS colour (`#72f59e`, `var(--mdk-color-primary)`), which tints the tag: text in that colour on a faint fill of it, inside a light border of it |
<!-- END GENERATED: props -->

## Example

```tsx
import { Tag } from "@tetherto/mdk-react-devkit"

<Tag>Default</Tag>
<Tag color="green">Active</Tag>
<Tag color="red">Error</Tag>
<Tag color="amber">Warning</Tag>
<Tag color="blue">Info</Tag>
```

## Notes

- `color` takes a variant name, or any CSS colour, which tints the tag: `<Tag color="#72f59e">1,204</Tag>` draws the
  text in that colour on an 18% fill of it, inside a 35% border.
