# `ConfirmPowerDialog`

Asks before a power command, because it changes live miners right away.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `choice` | Required | `PowerChoice \| undefined` | - | The setting waiting for a yes; `undefined` keeps the dialog closed |
| `onCancel` | Required | `VoidFunction` | - | - |
| `onConfirm` | Required | `(choice: PowerChoice) => void` | - | - |
| `targetKind` | Required | `"container" \| "miners"` | - | A whole container, or the miners picked one by one: the dialog words each |
| `targetName` | Required | `string` | - | How the operator knows the target, e.g. "Container 1" or "6 miners" |
<!-- END GENERATED: props -->

## Notes

- **The wording names the target and the setting** — "Set Container 1 to 80%?"
  — so the operator confirms what they actually picked. An anonymous "Are you
  sure?" trains people to click through.

- **`targetKind` changes the consequence, not the decoration.** A container
  command reaches *every online miner in it that supports the setting*, which
  is a much larger blast radius than a hand-picked set, and the description
  says so.

- **`choice === undefined` is the closed state.** Hold the pending choice in
  the caller and clear it in `onCancel`; the dialog derives `open` from it, so
  there is no second source of truth about whether it is showing.
