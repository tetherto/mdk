# ControlGroup

One labeled set of controls in a toolbar: a small label over a row of controls, such as a select, a toggle, or a date
picker. Renders a `<div role="group">` named by its `label`.

## Example

```tsx
import { ControlGroup, Select } from '@tetherto/mdk-react-devkit'

<ControlGroup label="Miner type">
  <Select value={model} onValueChange={setModel}>…</Select>
</ControlGroup>
```

## Notes

- [`PeriodControl`](../../../domain/components/timeframe/period-control/USAGE.md) lays out its Period and Buckets in a
  `ControlGroup` each. Wrap a page's own filters beside them in one too, so their labels line up.
- `label` (required) names the controls above them and is also the group's accessible name, so a screen reader announces
  the controls as one set. `children` are the controls, laid out in a row; `className` goes on the root.
- Takes a `ref` to the root `div`
- Style the label through `mdk-control-group__label` and the row of controls through `mdk-control-group__row`
