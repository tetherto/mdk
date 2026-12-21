# `ContainerCard`

One container on a site overview: consumption in the header, optional power
controls, efficiency and hash rate, a `RackTable` and the miner status tiles.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `card` | Required | `ContainerCardData` | - | The container, already in display units (kW, PH/s, W/TH/s) |
| `className` | Optional | `string` | - | Additional class names |
| `controls` | Optional | `React.ReactNode` | - | Power controls for the whole container, shown above the metrics |
| `href` | Optional | `string` | - | Where the title links to. The devkit carries no router, so the consumer builds the URL; `titleAs` lets it swap in a router `Link` |
| `onOpen` | Optional | `VoidFunction` | - | Called for a click on the card surface, outside any link or control |
| `rackHeader` | Optional | `string` | `"Rack"` | Heading of the rack table's first column, for a unit whose subdivisions are not called racks |
| `titleAs` | Optional | `"a" \| ((props: { className: string; children: React.ReactNode }) => React.ReactNode)` | `"a"` | Rendered as the title's anchor. Defaults to `'a'` |
<!-- END GENERATED: props -->

## Notes

- **`rackHeader` relabels the rack table's first column,** for a unit whose subdivisions are
  not called racks. The card forwards it to `RackTable`. Pair it
  with `controlsSupported` / `unitNoun` on whatever goes in the `controls` slot so the whole
  card speaks the deployment's vocabulary.

- **The card is router-agnostic.** The devkit carries no router, so the
  consumer builds the URL. Pass `href` for a plain anchor, or `titleAs` to
  render your router's `Link` instead:

  ```tsx
  <ContainerCard
    card={card}
    titleAs={({ className, children }) => (
      <Link className={className} to={detailPath}>
        {children}
      </Link>
    )}
    onOpen={() => navigate(detailPath)}
  />
  ```

- **The title link is the accessible path; `onOpen` is a mouse convenience.**
  Keyboard and screen reader users reach the detail page through the title.
  `onOpen` fires only for a click on the card _surface_ — not on a link, a
  button, or a `[role="combobox"]`. React re-parents portalled content (a
  confirmation dialog, a select's listbox) under the card in the event tree, so
  without that guard, dismissing a dialog would navigate away.

- **`controls` is a slot, not a dependency.** Power commands need an app's
  transport, so the card renders whatever node you pass rather than reaching
  for a client. Pair it with `PowerCommandControls`.

- **Shape the data before you pass it.** `ContainerCardData` is in display
  units — kW, PH/s, W/TH/s — not the base units a plugin serves. Convert in your
  query hook with `wToKw`, `thsToPhs` and `toEfficiencyWPerThs`, so the
  component stays pure presentation.

- **`statusCounts` uses `disconnected`, not `empty`,** because that is the key
  `MinersActivityChart` reads for a socket with no miner; it labels it "Empty".
