# Button

Primary action button with variants, sizes, loading state, icon placement, and
full-width layout. Forwards refs and all native `<button>` attributes. With `asChild`, it renders a link instead.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `asChild` | Optional | `boolean` | `false` | Render the one child element (e.g. a router `Link` or an `<a>`) as the button, with the button's classes and content, instead of a `<button>`: a button that opens a page then is a real link, so middle-click and "open in new tab" work. `ref` and handlers are then typed for the link. `type` doesn't apply; `disabled` or `loading` marks it `aria-disabled`, takes it out of the tab order, and blocks its clicks (Enter included); `loading` shows the content (a link has no spinner state) |
| `contentClassName` | Optional | `string` | - | Class names applied to the inner content wrapper |
| `disabled` | Optional | `boolean` | `false` | Disable the button |
| `fullWidth` | Optional | `boolean` | `false` | Make the button stretch to fill its container |
| `icon` | Optional | `React.ReactNode` | - | Icon node rendered alongside `children` |
| `iconPosition` | Optional | `"left" \| "right"` | `"left"` | Icon placement relative to children |
| `loading` | Optional | `boolean` | `false` | Show a spinner instead of the content and disable the button |
| `size` | Optional | `"sm" \| "md" \| "lg"` | - | Size token (`sm`, `md`, `lg`) |
| `type` | Optional | `"button" \| "submit" \| "reset"` | `"button"` | Native button type |
| `variant` | Optional | `"icon" \| "link" \| "primary" \| "danger" \| "secondary" \| "tertiary" \| "nav-link" \| "outline" \| "ghost"` | `"secondary"` | Visual variant (e.g. `primary`, `secondary`, `ghost`) |
<!-- END GENERATED: props -->

## Example

```tsx
<Button variant="primary" onClick={handleSave}>Save</Button>
<Button loading>Submitting…</Button>

// A button that opens a page: a real link, styled as the button
<Button asChild variant="secondary">
  <Link to="../costs">Set Monthly Cost</Link>
</Button>

// A text link: orange, no box, underlined on hover
<Button asChild variant="link">
  <Link to={reportsPath}>Open the reports</Link>
</Button>
```

## Data contracts

`ButtonVariant` and `ComponentSize` are exported from [`core/types`](../../types/index.ts).

## Notes

- `aria-busy` is set when `loading` is true
- When `loading` is true the inner spinner is the only child; `icon` and
  `children` are hidden.
- `variant="ghost"` is bare: no box, padding or control height, light text that turns orange on hover. An icon-only
  ghost button is the icon itself, at 16px, e.g. an expand toggle in a `ChartContainer` header.
- Use `asChild` when a button only opens a page. The child (a router `Link` or an `<a>`) becomes the rendered element,
  so the browser treats it as a link: middle-click, "open in new tab", and the link's URL on hover all work. Don't nest
  a link inside a plain `Button`; that puts an `<a>` inside a `<button>`, which isn't valid HTML.
- `asChild` takes exactly one element child; with text or several children it renders a `<button>` as usual. The
  child's own content goes inside the button's content wrapper, so `icon` and `iconPosition` still apply.
- An `<a>` has no `disabled` attribute, so a disabled or loading `asChild` link gets `aria-disabled="true"` and
  `tabindex="-1"`, and its clicks are canceled before its own `onClick` runs. That covers a mouse click and Enter on a
  link that had focus before it was disabled. A `loading` link is marked `aria-busy` but keeps its content, because a
  link has no spinner state.
- With `asChild`, `ref` and event handlers are typed for the link (`HTMLAnchorElement`), not a `<button>`.
- `variant="link"` and `variant="tertiary"` center vertically in a flex row of taller controls (`margin-block: auto`), rather
  than sitting at the top of it
