# `PowerAdjustmentPanel`

The power percentage of the sockets picked on a grid, as sections of a
`SidePanel`: a slider and a number field kept in step, Apply behind a
confirmation, and the picked sockets listed rack by rack.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `adjustment` | Required | `PowerAdjustment` | - | The panel's state, from `usePowerAdjustment` |
| `selection` | Required | `PowerSelection<TMiner>` | - | The miners picked on the grid, from `usePowerSelection` |
| `className` | Optional | `string` | - | Additional class names |
| `layout` | Optional | `LayoutView<TMiner>` | - | The container the picked sockets sit in. Given one, the panel lists the selection rack by rack — which is how an operator checks that what they are about to command is what they meant to pick |
| `unitNoun` | Optional | `string` | `"container"` | What the operator calls this unit, for the message shown when it has no controls. Whether it has any is `adjustment.controlsUnsupported`, which comes from the hook — the panel does not take that separately, so it cannot claim one thing while the hook does another |
<!-- END GENERATED: props -->

## Notes

- **It renders panel sections, so put it in a `SidePanel`.** It is not a card
  of its own and will look unframed anywhere else:

  ```tsx
  const selection = usePowerSelection(layout)
  const adjustment = usePowerAdjustment(selection, { commandsEnabled, command })

  <SidePanel
    title={layout.container.name}
    subtitle={selection.miners.length === 0 ? NO_SOCKET_SELECTED : adjustment.name}
  >
    <PowerAdjustmentPanel selection={selection} adjustment={adjustment} layout={layout} />
  </SidePanel>
  ```

  Fully controlled: pair it with `usePowerSelection` and `usePowerAdjustment`,
  and the panel holds no state and needs no transport.

- **Select all / Deselect all belong beside the grid, not here.** They act on
  the grid, so they go in the `Workbench`'s `actions`. Drop them on a unit with
  no controls, as below:

  ```tsx
  <Workbench
    layout={layout}
    actions={
      adjustment.controlsUnsupported ? undefined : (
        <>
          <Button
            variant="secondary"
            disabled={selection.miners.length === selection.selectableCount}
            onClick={selection.onSelectAll}
          >
            Select All
          </Button>
          <Button
            variant="secondary"
            disabled={selection.miners.length === 0}
            onClick={selection.onClear}
          >
            Deselect All
          </Button>
        </>
      )
    }
    …
  />
  ```

- **Pass `layout` to get the breakdown.** Without it the panel shows the
  controls alone: it cannot say which rack a socket is in, and a list of bare
  positions would be worse than none.

- **The ceiling comes from the `adjustment`,** not from a prop of this panel —
  the slider, the field and the tick marks all read `adjustment.maxPct`, so a
  slider cannot offer a value the hook would clamp away. Set it once, on the
  hook: `usePowerAdjustment(selection, { maxPct: 200, … })`.

- **The confirmed miners are handed to `send`.** `usePowerAdjustment` calls
  `command.send(choice, { kind: "miners", minerIds })` with the ids the
  confirmation counted, so a consumer never has to re-derive them. Apply is
  refused outright once that set is empty — a picked miner going offline
  drains the selection, including underneath a confirmation already on screen.

- **A unit with no controls loses the whole working surface.** Pass
  `controlsSupported: false` to `usePowerAdjustment`, not to the panel — the panel reads
  `adjustment.controlsUnsupported`, so what it renders and what the hook will dispatch cannot
  disagree. The slider, the field, Apply *and* Select all / Deselect all all go, because
  picking miners is only worth doing in order to command them. The heading stays, so the
  panel does not silently vanish from the layout, and `unitNoun` names the thing:

  ```tsx
  const adjustment = usePowerAdjustment(selection, {
    commandsEnabled,
    controlsSupported: false,
    command,
  })
  <PowerAdjustmentPanel selection={selection} adjustment={adjustment} unitNoun="group" />
  ```

  The refusal is not cosmetic: `canApply` is false and `onConfirm` will not call
  `command.send`, so a consumer holding the `adjustment` cannot dispatch past it.

- **Turn the selection off with it.** `usePowerSelection` takes the same flag, and needs it:
  the grid beside this panel still calls `onToggle`, and Deselect all is no longer
  rendered — so without it an operator can outline miners on a group and have no way to
  clear them.

  ```tsx
  const selection = usePowerSelection(layout, { enabled: controlsSupported })
  ```

  With `enabled: false` nothing can be picked, `miners` stays empty and `selectableCount`
  is 0, so `SocketGrid` can stay wired exactly as it is on a container.

- **Clearing the number field keeps the last value.** `parsePctInput` returns
  `undefined` for empty or half-typed text rather than 0, so backspacing to
  retype cannot leave 0% staged and then send it.

- **`adjustment.sharedPct` is `null` when the picked miners disagree.** The
  panel does not show it — each tile carries its own percentage, and the
  breakdown says which sockets are picked — but a consumer that wants a
  "current power" line should render the fallback rather than let one miner's
  figure stand in for all of them.

- **Offline miners cannot be picked,** so `selectableCount` is what Select all
  reaches — disable the button once the selection already covers it.

- **`--mdk-power-panel-thumb-bg: transparent` drops the handle, not the
  control.** Set on the panel or an ancestor, it leaves the fill alone marking
  the value, as the Op Center design draws it; the thumb is still there, so
  the slider can be dragged and keeps its focus ring. The track sits in the
  same place either way: the slider is the track's height and a drawn thumb
  overhangs it.
