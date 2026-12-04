# `PowerCommandControls`

"Set Power Mode" and "Set Power %" for a container or a set of miners, each
pick confirmed before anything is sent.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `command` | Required | `PowerCommand` | - | How to dispatch the command. The devkit owns no transport |
| `commandsEnabled` | Required | `boolean \| undefined` | - | Whether this site accepts commands at all. `undefined` means not known yet — treated as off, so the controls never look live before the answer arrives and then reject the first pick |
| `currentMode` | Required | `null \| "high" \| "low" \| "normal" \| "sleep"` | - | The target's mode now; null when its miners are mixed |
| `currentPct` | Required | `number \| null` | - | The target's percentage now; null when mixed or unknown |
| `supportedPowerModes` | Required | `ContainerPowerMode[]` | - | Only these modes are offered: vendors differ |
| `targetName` | Required | `string` | - | How the operator knows the target, e.g. "Container 1" |
| `className` | Optional | `string` | - | Additional class names |
| `controlsSupported` | Optional | `boolean` | `true` | Whether this kind of unit has power controls at all. `false` renders the reason in their place rather than disabled selects — see the note in USAGE.md on why that is not the same as `commandsEnabled: false` |
| `target` | Optional | `PowerTarget` | `{ kind: 'container' }` | What a pick acts on — a whole container, or miners picked one by one. Handed back to `command.send`, so the consumer dispatches to exactly what the confirmation named |
| `unitNoun` | Optional | `string` | `"container"` | What the operator calls this unit, for the unsupported message |
| `withPct` | Optional | `boolean` | `true` | Offer "Set Power %" alongside the mode. Turn it off where the view sets percentages some other way — a power-adjustment panel with a slider — so the operator is not given two controls for one setting that disagree |
<!-- END GENERATED: props -->

## Notes

- **`withPct` drops the percentage select.** Turn it off where the view sets
  percentages some other way — a `PowerAdjustmentPanel` with a slider — so the
  operator is not handed two controls for one setting that can disagree about
  what is staged:

  ```tsx
  <PowerCommandControls withPct={false} … />
  ```


- **The devkit owns the state machine, never the transport.** Pass `command`
  wired to your own client:

  ```tsx
  const command = usePowerCommand({ containerId: id }, name)  // yours
  <PowerCommandControls command={command} commandsEnabled={config?.commandsEnabled} ... />
  ```

- **The target travels with the choice.** `send` is called as
  `send(choice, target)`, where `target` is the `target` prop — a whole
  container by default, or `{ kind: "miners", minerIds }`. Dispatch to that,
  not to a set you closed over: the confirmation named this one, and whatever
  your component captured may have moved on between the pick and the Apply.

- **`controlsSupported={false}` hides the controls; `commandsEnabled={false}` disables
  them.** The two look similar and mean different things. Commands being off is a setting
  that the next config poll may reverse, so its controls stay on screen, greyed, with the
  reason attached. A unit that has no controls — a mining group rather than a container —
  will never gain them, and two permanently dead selects on every card read as a site-wide
  outage. So that case renders the reason in their place instead:

  ```tsx
  <PowerCommandControls controlsSupported={false} unitNoun="group" ... />
  // → "Controls are not supported on this group."
  ```

  When both are false only the unsupported message is shown, since "commands are off" would
  suggest that waiting might help.

- **`unitNoun` is a free string, not a union.** A deployment may group miners into pods or
  shelters; the devkit owns the wording and the consumer owns the noun.

- **`commandsEnabled: undefined` means "not known yet" and is treated as off.**
  A site config usually arrives a tick after the page renders; if unknown read
  as _enabled_, the controls would look live and then reject the operator's
  first pick.

- **Disabled controls are explained, not just greyed.** When commands are off
  the wrapper carries a `title` for the mouse and a visually hidden hint
  referenced by `aria-describedby` for everyone else — a greyed select with no
  reason is a dead end.

- **`cursor: not-allowed` lives on the wrapper, deliberately.** A disabled
  Radix trigger sets `pointer-events: none`, so any cursor _it_ declares never
  applies; the pointer lands on the wrapper instead. Styling the trigger looks
  correct and does nothing.

- **The selects pick a command, they do not hold a value.** They always show
  their placeholder and mark the current setting "(current)" in the list, so
  the control reads as an action rather than a form field that silently
  disagrees with the device.

- **`supportedPowerModes` is per target.** An empty list disables the mode
  select on its own — vendors differ, and offering a mode the miner will
  reject is worse than not offering it.
