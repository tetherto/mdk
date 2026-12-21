# `HeaderActions`

Top-bar buttons designed to live in the `actions` slot of `<AppHeader>`:
`AlarmsBellButton` and `ProfileMenu`.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

### `AlarmsBellButton` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `className` | Optional | `string` | - | Additional class names |
| `counts` | Optional | `AlarmsBellButtonCounts` | `{}` | Severity-bucketed alarm counts for the 2×2 grid. Give any of them and all four cells show, a missing one as `0`; give none and the grid is dropped, unless `loading` is set |
| `label` | Optional | `string` | `"Active alarms"` | Accessible label. Defaults to "Active alarms" |
| `loading` | Optional | `boolean` | - | Counts are being fetched: every cell shows `-` instead of a stale number |
| `onClick` | Optional | `(event: React.MouseEvent<HTMLButtonElement, MouseEvent>) => void` | - | Click handler — typically opens an alerts panel or routes to /alerts |
| `onSeverityClick` | Optional | `(severity: AlarmSeverity, event: React.MouseEvent<HTMLButtonElement, MouseEvent>) => void` | - | Click handler for an individual severity count. When provided, each cell becomes its own button so an operator can jump straight to the alerts page filtered by that severity (e.g. `/alerts?severity=critical`). When omitted, the counts render as plain (non-interactive) text |

### `ProfileMenu` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `items` | Required | `ProfileMenuItem[]` | - | Items rendered in the dropdown, top-to-bottom |
| `className` | Optional | `string` | - | Additional class names |
| `footer` | Optional | `React.ReactNode` | - | Optional content rendered at the bottom of the dropdown, under a separator (e.g. the app's version and build). Choosing it runs nothing |
| `footerDetails` | Optional | `React.ReactNode` | - | Optional detail shown in a tooltip beside the footer (e.g. branch, commit and build time). With it, the footer joins the menu's arrow-key order, so keyboard users can reach it and read the tooltip; choosing it keeps the menu open |
| `icon` | Optional | `React.ReactNode` | `<UserAvatarIcon />` | Override the trigger icon — defaults to the user-avatar icon |
| `identity` | Optional | `ProfileMenuIdentity` | - | Signed-in identity rendered as the menu's first row: the avatar icon, then the name, email and role lines. It is information only, so it is not a menu item and takes no focus. Wins over `user` when both are given |
| `label` | Optional | `string` | `"Profile menu"` | Accessible label for the trigger button |
| `user` | Optional | `React.ReactNode` | - | Optional user label rendered at the top of the dropdown (e.g. an email) |

### `AlarmsBellButtonCounts`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `critical` | Optional | `number` | - | Critical alarm count (red, top left). Blinks while above 0 |
| `high` | Optional | `number` | - | High alarm count (orange, top right) |
| `medium` | Optional | `number` | - | Medium alarm count (amber, bottom left) |
| `warning` | Optional | `number` | - | Warning count (yellow, bottom right) |

### `ProfileMenuItem`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `label` | Required | `string` | - | Item text; also used as the React key, so keep it unique within `items` |
| `onSelect` | Required | `() => void` | - | Called when the item is chosen by click or keyboard |
| `danger` | Optional | `boolean` | - | Render as a destructive action (red) |
| `description` | Optional | `React.ReactNode` | - | Optional secondary line under the label (e.g. "Current: Europe/Podgorica") |
| `disabled` | Optional | `boolean` | - | Disable the menu item |
| `icon` | Optional | `React.ReactNode` | - | Optional leading icon |
| `overline` | Optional | `React.ReactNode` | - | Optional small line above the label, naming what the label shows (e.g. "Timezone" over "America/Campo_Grande"). The label is then the emphasized line |

### `ProfileMenuIdentity`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `icon` | Optional | `React.ReactNode` | `<UserAvatarIcon />` | Override the row's leading icon |
| `name` | Optional | `React.ReactNode` | - | Display name, shown first in the muted color |
| `primary` | Optional | `React.ReactNode` | - | The emphasized line, e.g. the signed-in email or login |
| `role` | Optional | `React.ReactNode` | - | Role label, shown last in the muted color |
<!-- END GENERATED: props -->

## `AlarmsBellButton`

Renders a bell icon with a 2×2 severity grid on its left:
critical and high on top, medium and warning below, each on a tint of its
color. Counts are caller-provided — bucket the rows your alerts route
returns. The critical count blinks while it is above 0.

```tsx
import { AlarmsBellButton } from '@tetherto/mdk-react-devkit'

// `incidents` comes from your own alerts route.
const counts = (incidents ?? []).reduce(
  (acc, row) => ({
    ...acc,
    [row.severity]: (acc[row.severity] ?? 0) + 1,
  }),
  { critical: 0, high: 0, medium: 0, warning: 0 },
)

<AlarmsBellButton counts={counts} loading={incidents === undefined} onClick={() => navigate('/alerts')} />
```

## `ProfileMenu`

A dropdown wrapping the core `DropdownMenu`. The trigger renders the
user-avatar icon (override via `icon`). The `items` array drives the menu
surface — keep it short.

```tsx
import { ProfileMenu, authStore } from '@tetherto/mdk-react-devkit'

;<ProfileMenu
  user={currentUserEmail}
  items={[
    {
      label: 'Sign out',
      onSelect: () => {
        authStore.getState().reset()
        navigate('/signin')
      },
      danger: true,
    },
  ]}
/>
```

`footer` adds a line under the items, behind a separator, such as the app's version; `footerDetails` shows more in a
tooltip on hover or keyboard focus. The [shell template's user menu](../../../../../../../examples/mdk-ui-shell-template/src/components/UserMenu.tsx)
uses both for its build version:

```tsx
<ProfileMenu
  user={currentUserEmail}
  footer={<span>v0.15.0 · 1a2b3c4</span>}
  footerDetails={<div>Branch: main · Built: 2026-11-23T10:00:00Z</div>}
  items={items}
/>
```

`identity` puts the signed-in name, a primary line such as the email, and the role in the menu's first row, in place of
`user`. An item's `overline` adds a small line above its label, as in the shell template's timezone item:

```tsx
<ProfileMenu
  identity={{ name: 'Operator', primary: currentUserEmail, role: 'Admin' }}
  items={[{ overline: 'Timezone', label: timezone, onSelect: openTimezoneDialog }]}
/>
```

## Notes

- Both buttons own their styles in cascade layer `mdk`; consumer overrides
  in `app` win without specificity hacks
- Give the bell any count and all four cells show, a missing one as `0`, so
  an empty cell never reads as missing data. Give none and the grid is dropped, unless `loading` is set.
  Pass `loading` to show `-` in every cell while counts are fetched.
- Each cell shows `<severity>: <count>` on hover, or just the severity while `loading`. Without `onSeverityClick` the grid is hidden from assistive tech,
  so put the counts in `label` if screen-reader users need them.
