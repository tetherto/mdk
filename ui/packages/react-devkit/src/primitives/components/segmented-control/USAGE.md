# SegmentedControl

A row of buttons for one choice among a few: a page's views, a unit, a currency. `value` and `onChange` are typed as
the options' own string union, so a handler needs no check. `BitcoinUnitToggle` is the same control preset to BTC /
Sats.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

### `BitcoinUnitToggle` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `onChange` | Required | `(unit: BitcoinUnit) => void` | - | Called with the picked unit |
| `value` | Required | `"sats" \| "BTC"` | - | The selected unit |
| `className` | Optional | `string` | - | Additional class for the toggle |
| `label` | Optional | `string` | - | Names the toggle above it, in a `ControlGroup` (e.g. "Bitcoin Unit"). Without it the toggle stands alone |

### `SegmentedControl` props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `onChange` | Required | `(value: T) => void` | - | Called with the picked option's value |
| `options` | Required | `readonly (T \| SegmentedControlOption<T>)[]` | - | The options, in order: each a value, or a value with its label |
| `value` | Required | `T` | - | The selected option's value |
| `className` | Optional | `string` | - | Additional class for the root element |
| `fullWidth` | Optional | `boolean` | `false` | Stretch to the container's width, the options sharing it evenly (a tab bar) |
| `itemAriaLabel` | Optional | `(label: string) => string` | - | Each option's accessible name, from its label (defaults to the label) |
| `wrap` | Optional | `boolean` | `true` | Wrap the options onto more lines when they don't fit on one (a narrow card), instead of running off it. On one line it looks the same either way; pass `false` to keep a single fixed-height line |

### `SegmentedControlOption`

| Field | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `value` | Required | `T` | - | Option value, the one `onChange` reports |
| `disabled` | Optional | `boolean` | - | Disables this option |
| `disabledReason` | Optional | `string` | - | Why the option is disabled, shown in a tooltip on hover and focus. The option is then marked `aria-disabled` instead of `disabled`, so it still receives pointer and focus events |
| `label` | Optional | `string` | - | What the option shows (defaults to `value`) |
<!-- END GENERATED: props -->

## Example

```tsx
import { BitcoinUnitToggle, SegmentedControl } from '@tetherto/mdk-react-devkit'

const VIEWS = [
  { value: 'site', label: 'Site View' },
  { value: 'type', label: 'Miner Type View' },
] as const

const [view, setView] = useState<(typeof VIEWS)[number]['value']>('site')

// A page's views as a full-width tab bar
<SegmentedControl
  fullWidth
  options={VIEWS}
  value={view}
  onChange={setView}
  itemAriaLabel={(label) => `Show ${label}`}
/>

// BTC / Sats under a label, matching formatBitcoin's units
<BitcoinUnitToggle label="Bitcoin Unit" value={unit} onChange={setUnit} />
```

## Notes

- Options can be plain values (`['USD', 'BTC']`), each its own label, or `{ value, label, disabled, disabledReason }`
- Each button carries `aria-pressed`, so a screen reader says which option is on. Its accessible name is its label;
  pass `itemAriaLabel` to word it differently ("Show Site View")
- It is `CurrencyToggler` underneath, so it looks and sizes the same, and is as tall as `Select` and the secondary
  `Button` beside it in a toolbar. That holds while the options fit on one line; by default they wrap and it grows (`wrap={false}` keeps one line)
- `BitcoinUnitToggle` takes its options from `BITCOIN_UNIT_LIST` and `BITCOIN_UNIT_LABELS`; with `label` it sits in a
  `ControlGroup`
