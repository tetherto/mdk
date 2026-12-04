import { forwardRef, type ForwardedRef, type ReactElement } from 'react'

import { cn } from '../../utils'
import { BITCOIN_UNIT_LABELS, BITCOIN_UNIT_LIST } from '../../utils/format'
import type { BitcoinUnit } from '../../utils/format'
import { ControlGroup } from '../control-group'
import { CurrencyToggler } from '../currency-toggler'

export type SegmentedControlOption<T extends string = string> = {
  /** Option value, the one `onChange` reports */
  value: T
  /** What the option shows (defaults to `value`) */
  label?: string
  /** Disables this option */
  disabled?: boolean
  /**
   * Why the option is disabled, shown in a tooltip on hover and focus. The option is then
   * marked `aria-disabled` instead of `disabled`, so it still receives pointer and focus events
   */
  disabledReason?: string
}

export type SegmentedControlProps<T extends string = string> = {
  /** The options, in order: each a value, or a value with its label */
  options: readonly (T | SegmentedControlOption<T>)[]
  /** The selected option's value */
  value: T
  /** Called with the picked option's value */
  onChange: (value: T) => void
  /**
   * Stretch to the container's width, the options sharing it evenly (a tab bar)
   * @default false
   */
  fullWidth?: boolean
  /**
   * Wrap the options onto more lines when they don't fit on one (a narrow card), instead of
   * running off it. On one line it looks the same either way; pass `false` to keep a single
   * fixed-height line
   * @default true
   */
  wrap?: boolean
  /** Each option's accessible name, from its label (defaults to the label) */
  itemAriaLabel?: (label: string) => string
  /** Additional class for the root element */
  className?: string
}

const ownLabel = (label: string): string => label

const SegmentedControlInner = <T extends string>(
  {
    options,
    value,
    onChange,
    fullWidth = false,
    wrap = true,
    itemAriaLabel = ownLabel,
    className,
  }: SegmentedControlProps<T>,
  ref: ForwardedRef<HTMLDivElement>,
): ReactElement => {
  const items = options.map((o) => (typeof o === 'string' ? { value: o } : o))
  return (
    <CurrencyToggler
      ref={ref}
      className={cn('mdk-segmented-control', className)}
      currencies={items}
      value={value}
      fullWidth={fullWidth}
      wrap={wrap}
      itemAriaLabel={itemAriaLabel}
      onChange={(picked) => {
        const item = items.find((i) => i.value === picked)
        if (item) onChange(item.value)
      }}
    />
  )
}

/**
 * A row of buttons for one choice among a few: a view, a unit, a currency. The value is typed
 * as the options' own string union, so `onChange` needs no check. `CurrencyToggler` is the same
 * control with currency wording.
 *
 * @example
 * ```tsx
 * <SegmentedControl
 *   options={[{ value: 'site', label: 'Site' }, { value: 'unit', label: 'Per unit' }]}
 *   value={view}
 *   onChange={setView}
 * />
 * ```
 *
 * @category forms
 * @domain generic
 * @tier agent-ready
 */
export const SegmentedControl = forwardRef(SegmentedControlInner) as (<T extends string>(
  props: SegmentedControlProps<T> & { ref?: ForwardedRef<HTMLDivElement> },
) => ReactElement) & { displayName?: string }
SegmentedControl.displayName = 'SegmentedControl'

export type BitcoinUnitToggleProps = {
  /** The selected unit */
  value: BitcoinUnit
  /** Called with the picked unit */
  onChange: (unit: BitcoinUnit) => void
  /** Names the toggle above it, in a `ControlGroup` (e.g. "Bitcoin Unit"). Without it the toggle stands alone */
  label?: string
  /** Additional class for the toggle */
  className?: string
}

/**
 * BTC / Sats, for a page or chart whose bitcoin figures can be shown in either unit. The
 * options are `BITCOIN_UNIT_LIST` with `BITCOIN_UNIT_LABELS`, so they match `formatBitcoin`.
 *
 * @example
 * ```tsx
 * <BitcoinUnitToggle label="Bitcoin Unit" value={unit} onChange={setUnit} />
 * ```
 *
 * @category forms
 * @domain generic
 * @tier agent-ready
 */
export const BitcoinUnitToggle = forwardRef<HTMLDivElement, BitcoinUnitToggleProps>(
  ({ value, onChange, label, className }, ref) => {
    const toggle = (
      <SegmentedControl
        ref={ref}
        className={className}
        options={BITCOIN_UNIT_LIST.map((u) => ({ value: u, label: BITCOIN_UNIT_LABELS[u] }))}
        value={value}
        onChange={onChange}
      />
    )
    return label === undefined ? toggle : <ControlGroup label={label}>{toggle}</ControlGroup>
  },
)
BitcoinUnitToggle.displayName = 'BitcoinUnitToggle'
