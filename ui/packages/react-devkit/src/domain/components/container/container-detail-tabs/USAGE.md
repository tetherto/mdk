# `ContainerDetailTabs`

The tab strip of a container detail page — Layout, Power Adjustment, Charts,
Heatmap — and the panel below it.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `activeTab` | Required | `string` | - | The selected tab's id |
| `onTabChange` | Required | `(tabId: string) => void` | - | - |
| `tabs` | Required | `ContainerDetailTab[]` | - | - |
| `className` | Optional | `string` | - | Additional class names |

### `ContainerDetailTab`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `content` | Required | `React.ReactNode` | - | - |
| `id` | Required | `string` | - | Stable id; also what a consumer puts in the URL |
| `label` | Required | `string` | - | - |
| `disabled` | Optional | `boolean` | - | Shown but not selectable — for a tab the design calls for that this deployment cannot serve yet. Leaving it visible and off says "not here", where hiding it says "does not exist" |
<!-- END GENERATED: props -->

## Notes

- **Controlled and router-agnostic.** The devkit carries no router, so the
  consumer holds the active tab and decides whether it lives in the URL:

  ```tsx
  const { tab = 'layout' } = useParams()
  <ContainerDetailTabs
    tabs={tabs}
    activeTab={isKnownTab(tab) ? tab : 'layout'}
    onTabChange={(next) => navigate(pathFor(id, next), { replace: true })}
  />
  ```

  Prefer `replace` when the tab is in the URL — otherwise every glance at
  another tab becomes a Back step the operator has to walk out of.

- **Fall back to the first tab for an unknown id** rather than rendering an
  empty panel, so a stale bookmark to a tab that has since been removed still
  shows the page.

- **`disabled` keeps a tab visible but unselectable.** Use it for a tab the
  design calls for that this deployment cannot serve yet: leaving it visible
  and off says "not here", where hiding it says "does not exist".

- **Only the active tab's `content` is mounted,** but the page builds the
  `content` element of every tab. Keep each panel's data fetching inside its own
  component, so it runs only while that tab is open; a query in the page that
  builds `tabs` runs for every tab.

- **The strip's look is this wrapper's, not the `Tabs` primitive's.** The
  43px strip with its rule, the 16px labels and the orange underline on the
  active tab are scoped to `.mdk-container-detail-tabs`, so `Tabs` keeps its
  own look everywhere else. Every tab gets the same 16px padding; the content
  sits straight under the strip and brings its own spacing.
