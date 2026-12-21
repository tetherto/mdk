# Toast / toaster

Transient notifications shown in a corner of the viewport, built on Radix UI.
The simplest path is `<Toaster>` (Provider + Viewport in one) wrapping a
list of `<Toast>` elements.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

### `Toast` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `title` | Required | `string` | - | Title shown at the top of the toast |
| `description` | Optional | `string` | - | Body text |
| `duration` | Optional | `number` | - | Auto-dismiss after N ms |
| `icon` | Optional | `React.JSX.Element` | - | Override the default variant icon |
| `onOpenChange` | Optional | `(open: boolean) => void` | - | Open-state change handler |
| `open` | Optional | `boolean` | - | Controlled open state |
| `variant` | Optional | `"success" \| "info" \| "warning" \| "error"` | `"info"` | Determines the icon and accent |

### `Toaster` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Required | `React.ReactNode` | - | The `<Toast>` elements to render |
| `position` | Optional | `"top-left" \| "top-right" \| "bottom-left" \| "bottom-right" \| "top-center" \| "bottom-center"` | `"top-left"` | Where the viewport is anchored |
<!-- END GENERATED: props -->

## Example

```tsx
<Toaster position="bottom-right">
  <Toast title="Saved" description="Your changes were saved." variant="success" />
</Toaster>
```

In practice, raise toasts with `useNotification`, which mounts its own `<Toaster>`:

```tsx
const { notifySuccess } = useNotification()

notifySuccess('Saved', 'Pool settings updated')
```

## Notes

- The compound parts (`ToastProvider`, `ToastViewport`) are available for
  fine-grained control; most code should stick to `<Toaster>`
- Mount a `<Toaster>` only when you render `<Toast>` yourself; `useNotification` mounts its own
- Each `variant` draws a devkit icon in its color: `SuccessCircleIcon` in green for `success`, `ErrorCircleIcon` in
  red for `error`, `WarningTriangleIcon` in amber for `warning`, `InfoCircleIcon` in blue for `info`. The root gets
  `mdk_toast--<variant>`, and the icon takes the color through `currentColor`. An `icon` you pass in takes it too only
  if it draws in `currentColor`, as the four variant icons do; an icon with its own fill keeps it.
- The close button is announced as "Close"
