import * as ProgressPrimitive from '@radix-ui/react-progress'
import {
  type ComponentPropsWithoutRef,
  type ComponentRef,
  forwardRef,
  type ForwardRefExoticComponent,
  type RefAttributes,
} from 'react'

import { cn } from '../../utils'

export type ProgressSize = 'default' | 'thin'

export type ProgressProps = Omit<
  ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>,
  'children' | 'value' | 'max'
> & {
  /**
   * How far along, from 0 to `max`. `null` (or omitted) shows an indeterminate bar, as does a
   * value that is not a finite number (`done / total` with `total` 0)
   */
  value?: number | null
  /**
   * The value that fills the bar. Not above 0 (a total that hasn't arrived), the bar is
   * indeterminate
   * @default 100
   */
  max?: number
  /**
   * Bar thickness: `default` is 8px, `thin` is 4px
   * @default 'default'
   */
  size?: ProgressSize
  /** Additional class for the root element */
  className?: string
}

export type ProgressComponent = ForwardRefExoticComponent<
  ProgressProps & RefAttributes<ComponentRef<typeof ProgressPrimitive.Root>>
> & {
  /** The unstyled Radix root, for a bar laid out by hand */
  Root: typeof ProgressPrimitive.Root
  /** The unstyled Radix indicator, for a bar laid out by hand */
  Indicator: typeof ProgressPrimitive.Indicator
}

const isValidMax = (max: number): boolean => Number.isFinite(max) && max > 0

/**
 * `value` kept inside 0 to `max`, or `null` when the bar can't show an amount: no value, a value
 * that is not a finite number, or no positive `max`. Both Radix's `aria-value*` and the drawn fill
 * come from this one number, so the two always agree
 */
const toBarValue = (value: number | null, max: number): number | null =>
  value === null || !Number.isFinite(value) || !isValidMax(max)
    ? null
    : Math.min(Math.max(value, 0), max)

// The registry reads a component's props through `forwardRef` / `memo` only, so the parts are
// attached after the cast rather than through `Object.assign`, which would hide them
/**
 * An accessible progress bar: a track filled to `value / max`, or a moving bar while the
 * amount is unknown (`value={null}`). Built on Radix Progress, which sets
 * `role="progressbar"` and the `aria-value*` attributes.
 *
 * @example
 * ```tsx
 * <Progress value={60} />
 * <Progress value={uploaded} max={total} size="thin" aria-label="Upload" />
 * <Progress value={null} aria-label="Loading" />
 * ```
 *
 * @category feedback
 * @domain generic
 * @tier agent-ready
 */
export const Progress = forwardRef<ComponentRef<typeof ProgressPrimitive.Root>, ProgressProps>(
  ({ value = null, max = 100, size = 'default', className, ...props }, ref) => {
    const barValue = toBarValue(value, max)
    return (
      <ProgressPrimitive.Root
        ref={ref}
        value={barValue}
        // An invalid `max` is left to Radix's default, so it reports no error
        max={isValidMax(max) ? max : undefined}
        className={cn('mdk-progress', size === 'thin' && 'mdk-progress--thin', className)}
        {...props}
      >
        <ProgressPrimitive.Indicator
          className="mdk-progress__indicator"
          // The fill follows `value`, a runtime number, so it is set here once rather than in
          // every consumer; an indeterminate bar (Radix's `data-state`) is moved by the stylesheet
          style={
            barValue === null
              ? undefined
              : { transform: `translateX(-${100 - (barValue / max) * 100}%)` }
          }
        />
      </ProgressPrimitive.Root>
    )
  },
) as ProgressComponent

Progress.displayName = 'Progress'
Progress.Root = ProgressPrimitive.Root
Progress.Indicator = ProgressPrimitive.Indicator
