# `AppHeader`

A generic slotted top-bar. The `logo`, `start`, `children` (middle), and
`actions` slots accept any ReactNode — the component owns no domain.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `actions` | Optional | `React.ReactNode` | - | Right-edge action cluster — e.g. alarms bell, profile menu, or sign-out |
| `children` | Optional | `React.ReactNode` | - | Middle slot — e.g. the dashboard stats strip or page title |
| `className` | Optional | `string` | - | Optional class hook for the outer `<header>` element |
| `logo` | Optional | `React.ReactNode` | - | Left-most slot — typically the app's brand lockup / logo |
| `menu` | Optional | `AppHeaderMenu` | - | The phone menu's button. On phones and tablets (1024px wide or less) the header leads with a menu button that shows a cross while the menu is open; wider, it shows nothing. Left out, the header shows the button by itself whenever a `Sidebar` is on the page, and the sidebar is the menu it opens; pass `usePhoneMenu()`, or your own state, to drive it yourself |
| `start` | Optional | `React.ReactNode` | - | Left-edge content — e.g. a sidebar collapse toggle or brand wordmark |
| `sticky` | Optional | `boolean` | `true` | Render the header sticky to the top of its scroll container |

### `AppHeaderMenu`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `onToggle` | Required | `() => void` | - | Called when the button is pressed |
| `open` | Required | `boolean` | - | The menu is open: the button shows a cross |
<!-- END GENERATED: props -->

## When to use

- You're building an app shell with a persistent header.
- You want sticky-to-top behavior without writing layout CSS.
- You'd otherwise hand-roll a `<header>` with flex columns.

## Example

```tsx
import { AppHeader, AlarmsBellButton, ProfileMenu } from '@tetherto/mdk-react-devkit'

<AppHeader
  start={<button onClick={toggleSidebar}>≡</button>}
  actions={
    <>
      <AlarmsBellButton counts={{ critical: 2 }} />
      <ProfileMenu items={[{ label: 'Sign out', onSelect: signOut, danger: true }]} />
    </>
  }
>
  <HeaderStatsBar>…</HeaderStatsBar>
</AppHeader>
```

## Phone menu

At 1024px wide or less (phones and tablets) the sidebar leaves the page and
opens as a full-width menu under the header's top row. With an
`AppHeader` and a `Sidebar` on the page this needs nothing from the app: the
header shows a menu button (three lines, a cross while open), the sidebar is the
menu it opens, and picking a page, Escape or the cross closes it. Leaving the
phone layout closes it too.

To drive it yourself (to move focus, say, or make the page behind it inert),
call `usePhoneMenu()` and pass it on:

```tsx
import { AppHeader, Sidebar, usePhoneMenu } from '@tetherto/mdk-react-devkit'

const menu = usePhoneMenu()

<AppHeader logo={logo} actions={actions} menu={menu}>…</AppHeader>
<Sidebar
  items={items}
  onItemClick={(item) => {
    navigate(item.id)
    menu.close()
  }}
  overlay={menu.isPhone}
  visible={!menu.isPhone || menu.open}
  onClose={menu.close}
/>
```

A `Sidebar` given `overlay` is left to the app, and `overlay={false}` keeps it
in the page on every screen.

## Notes

- Sticky positioning is on by default. Pass `sticky={false}` to disable.
- With a `logo`, the bottom line starts where the sidebar's corner cut ends:
  the sidebar's width plus the cut, following the sidebar in when it collapses.
  This works when the header, or an element wrapping it, comes before the
  sidebar (or the element that holds it) among its siblings. A shell with a different structure or its own
  geometry sets `--mdk-app-header-line-inset` on the header or an ancestor to
  place the start itself; `--mdk-shell-sidebar-width` changes only the
  expanded width.
- The component sets `position: sticky; top: 0`; the outer scroll container
  must be a scrollable ancestor for the sticky behavior to engage.
- On phones and tablets (1024px or less) the menu button, when shown, leads the top row, then the `start` slot, the logo, and the
  actions, and the middle slot drops to a full-width row of its own beneath them. The lines run edge to edge in the divider color.
