# Alert

Contextual feedback banner for success, info, warning, and error messages. Supports icons, close button, an action slot, and an optional full-width banner mode.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `action` | Optional | `React.ReactNode` | - | Action element rendered to the right |
| `banner` | Optional | `boolean` | `false` | Display as full-width banner (no border radius, no margin) |
| `className` | Optional | `string` | - | Custom className |
| `closable` | Optional | `boolean` | `false` | Shows an ✕ button; clicking it hides the alert |
| `description` | Optional | `React.ReactNode` | - | Secondary/detail content shown below the title |
| `icon` | Optional | `React.ReactNode` | - | Custom icon (used when showIcon is true) |
| `iconSize` | Optional | `number` | - | Icon width and height in px. Without it the icon is 16px, or 20px when there is a `description` |
| `onClose` | Optional | `React.MouseEventHandler<HTMLButtonElement>` | - | Called when close button is clicked |
| `role` | Optional | `"alert" \| "status" \| "none"` | `"alert"` | ARIA role for the wrapper, which decides whether screen readers announce it. `'alert'` is an assertive live region — it interrupts whatever the reader is saying. Right for a message that appears in response to something the user just did, wrong for a banner that is simply part of the page: that one is re-announced on every mount, so it interrupts on every navigation. `'status'` announces politely; `'none'` renders no live region at all (the attribute is omitted) |
| `showIcon` | Optional | `boolean` | `false` | Renders the type icon (or the `icon` override) before the content |
| `style` | Optional | `React.CSSProperties` | - | Custom styles |
| `title` | Optional | `React.ReactNode` | - | Main message |
| `type` | Optional | `"success" \| "info" \| "warning" \| "error" \| "accent"` | `"info"` | Controls the color scheme and default icon. `accent` is the brand orange, for a banner that draws the eye without meaning success, a warning or an error (a live data feed, say) |
<!-- END GENERATED: props -->

## Example

```tsx
import { CoreAlert } from '@tetherto/mdk-react-devkit'

<CoreAlert type="success" title="Saved successfully" showIcon />

<CoreAlert
  type="warning"
  title="Low hashrate detected"
  description="Average hashrate dropped below threshold."
  showIcon
  closable
/>

<CoreAlert
  type="error"
  title="Connection lost"
  action={<Button onClick={retry}>Retry</Button>}
/>

{/* The brand orange, for a banner that is neither good news nor a problem; a larger icon */}
<CoreAlert
  type="accent"
  role="status"
  title="Data Update Feed"
  description="Data as of 14:32 today"
  showIcon
  icon={<LiveIcon />}
  iconSize={26}
  action={<Button variant="tertiary" onClick={refresh}>Refresh</Button>}
/>

{/* Full-width banner that is part of the page, not a response to an action */}
<CoreAlert type="info" title="Maintenance window tonight" banner role="none" />
```

## Notes

- Once closed via the ✕ button, the component returns `null` and cannot be reopened without unmounting/remounting
- `type="accent"` uses the brand orange (`--mdk-color-primary`): for a banner that should draw the
  eye without meaning success, a warning or an error, such as a live data feed
- `iconSize` sets the icon's width and height in px (default 16px, 20px with a `description`), for
  an icon that is drawn larger than the text beside it
- Setting `description` automatically adds the `mdk-alert--with-description` modifier for extra spacing
- The alert is an assertive live region by default (`role="alert"`), so a screen reader interrupts
  itself to read it. That is right for a message that appears in response to something the user just
  did — a failed sign-in, a query that errored — and wrong for a banner that is simply part of the
  page: it is re-announced every time it mounts, so a per-page banner interrupts on every navigation.
  Pass `role="status"` to announce politely instead, or `role="none"` to render no live region at
  all. `role="none"` omits the attribute rather than emitting it, and changes nothing visually
