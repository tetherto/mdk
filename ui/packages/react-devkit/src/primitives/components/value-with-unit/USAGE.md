# `ValueWithUnit`

A headline figure: the value large and bold, with its unit small and dimmed beside it on one line. `MeterCard` uses it
for its headline reading.

## Example

```tsx
import { ValueWithUnit } from '@tetherto/mdk-react-devkit'

<ValueWithUnit value="21.44" unit="W/TH/s" />
```

## Notes

- `value` is a string the caller has already formatted. The component does no arithmetic and no rounding.
- The figure takes the text color of its parent. Set `color` through `className` to change it. The unit stays a dimmed
  white, so the pair suits a dark surface.
- The root is an inline-flex `<span>`, baseline-aligned, that does not wrap. Style its parts through `mdk-value-with-unit__value` and
  `mdk-value-with-unit__unit`.
- Without `unit`, only the figure renders
