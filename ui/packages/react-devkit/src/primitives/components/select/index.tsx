import { CheckIcon, Cross2Icon } from '@radix-ui/react-icons'
import * as SelectPrimitive from '@radix-ui/react-select'

import type { ComponentSize } from '../../types'
import { cn, hexToRgba } from '../../utils'
import {
  type ComponentPropsWithoutRef,
  type ComponentRef,
  createContext,
  type CSSProperties,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'

const ChevronDownIcon = ({ className }: { className?: string }) => (
  <svg
    className={className}
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6.27592 8.65219C6.44783 8.48679 6.67838 8.39641 6.91689 8.40091C7.1554 8.40541 7.38237 8.50442 7.54792 8.67619L11.9999 13.4018L16.4519 8.67619C16.5328 8.58697 16.6309 8.51491 16.7401 8.46427C16.8494 8.41363 16.9678 8.38544 17.0881 8.38137C17.2085 8.37731 17.3285 8.39744 17.4409 8.44059C17.5534 8.48374 17.6561 8.54902 17.7428 8.63257C17.8296 8.71612 17.8987 8.81623 17.946 8.92698C17.9934 9.03772 18.0181 9.15685 18.0185 9.2773C18.019 9.39775 17.9953 9.51706 17.9488 9.62818C17.9023 9.7393 17.834 9.83996 17.7479 9.92419L12.6479 15.3242C12.564 15.4113 12.4633 15.4806 12.352 15.5279C12.2406 15.5752 12.1209 15.5996 11.9999 15.5996C11.8789 15.5996 11.7592 15.5752 11.6479 15.5279C11.5365 15.4806 11.4359 15.4113 11.3519 15.3242L6.25192 9.92419C6.08653 9.75228 5.99615 9.52173 6.00065 9.28322C6.00515 9.04471 6.10416 8.81774 6.27592 8.65219Z"
      fill="currentColor"
    />
  </svg>
)

type SelectContextValue = Partial<{
  value: string
  allowClear: boolean
  onClear: VoidFunction
}>

const SelectContext = createContext<SelectContextValue>({})

/**
 * The value `<SelectClearItem>` carries inside Radix, whose items cannot have an empty value.
 * `Select` never reports it: picking that item reports `''`.
 */
const CLEAR_ITEM_VALUE = '__mdk-select-clear__'

type SelectRootProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Root>
export type SelectProps = SelectRootProps & {
  // Key controlled-state props re-declared from the Radix root so they surface in
  // the generated docs (types reuse Radix's via indexed access — cannot drift).
  /** Controlled value */
  value?: SelectRootProps['value']
  /** Uncontrolled initial value */
  defaultValue?: SelectRootProps['defaultValue']
  /** Setter for the value */
  onValueChange?: SelectRootProps['onValueChange']
  /**
   * Show a clear button when a value is selected
   * @default false
   */
  allowClear?: boolean
}

export type SelectSize = ComponentSize
export type SelectVariant = 'default' | 'colored'

const SelectGroup = SelectPrimitive.Group

/**
 * The selected option's text inside `<SelectTrigger>` (or `placeholder` while none is picked),
 * in a `mdk-select__value` span that the trigger cuts short with an ellipsis and measures for
 * its hover title. The class sits on a wrapper because Radix's Value drops any `className`.
 * @category forms
 * @domain generic
 * @tier advanced
 */
const SelectValue = forwardRef<
  ComponentRef<typeof SelectPrimitive.Value>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Value>
>(({ className, ...props }, ref) => (
  <span className={cn('mdk-select__value', className)}>
    <SelectPrimitive.Value ref={ref} {...props} />
  </span>
))
SelectValue.displayName = SelectPrimitive.Value.displayName

/**
 * Dropdown select built on Radix UI. Supports `default` and `colored`
 * variants, multiple sizes, and full keyboard navigation.
 *
 * @category forms
 * @domain generic
 * @tier agent-ready
 */
const Select = (allProps: SelectProps) => {
  const { allowClear, onValueChange, value, defaultValue, children, ...props } = allProps
  const [internalValue, setInternalValue] = useState<string | undefined>(defaultValue)
  const isControlled = 'value' in allProps
  const currentValue = isControlled ? value : internalValue
  /**
   * Radix treats `value={undefined}` as uncontrolled (`prop === undefined`) and then shows the last
   * value it held itself, so "no value" is always passed as ''. That also holds when this select is
   * uncontrolled: its value lives in `internalValue`, and a cleared one must not bring Radix's back.
   */
  const radixValue = currentValue ?? ''

  const handleClear = () => {
    if (!isControlled) setInternalValue(undefined)
    onValueChange?.('')
  }

  const handleValueChange = (next: string) => {
    if (next === CLEAR_ITEM_VALUE) {
      handleClear()
      return
    }
    if (!isControlled) setInternalValue(next)
    onValueChange?.(next)
  }

  return (
    <SelectContext.Provider value={{ value: currentValue, onClear: handleClear, allowClear }}>
      <SelectPrimitive.Root value={radixValue} onValueChange={handleValueChange} {...props}>
        {children}
      </SelectPrimitive.Root>
    </SelectContext.Provider>
  )
}

export type SelectTriggerProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
  /**
   * Size of the select trigger
   * - `sm`: Small (32px height)
   * - `md`: Medium (36px height)
   * - `lg`: Large/Big (40px height)
   * @default 'lg'
   */
  size?: SelectSize
  /**
   * Visual variant
   * - `default`: Standard border style
   * - `colored`: Colored background (10% opacity) with colored text
   * @default 'default'
   */
  variant?: SelectVariant
  /**
   * Custom color for the colored variant (hex color)
   * Only applies when variant="colored"
   * @example "#72F59E"
   */
  color?: string
}

/**
 * The selected value's full text while the trigger cuts it short with an ellipsis, for the
 * trigger's hover title; `undefined` while it fits. Radix writes the value into the trigger
 * after render, and a resize can cut it, so the trigger is watched for both.
 */
const useCutValueTitle = (
  triggerRef: { current: HTMLButtonElement | null },
  enabled: boolean,
): string | undefined => {
  const [cutValue, setCutValue] = useState<string | undefined>(undefined)

  useEffect(() => {
    const trigger = triggerRef.current
    if (!enabled || !trigger) {
      setCutValue(undefined)
      return undefined
    }
    const update = () => {
      const valueEl = trigger.querySelector<HTMLElement>('.mdk-select__value')
      const isCut = valueEl !== null && valueEl.scrollWidth > valueEl.clientWidth
      setCutValue(isCut ? (valueEl.textContent ?? undefined) : undefined)
    }
    update()
    const mutations = new MutationObserver(update)
    mutations.observe(trigger, { subtree: true, childList: true, characterData: true })
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    resizes?.observe(trigger)
    return () => {
      mutations.disconnect()
      resizes?.disconnect()
    }
  }, [triggerRef, enabled])

  return cutValue
}

/**
 * SelectTrigger - The button that toggles the select dropdown
 * @category forms
 * @domain generic
 * @tier advanced
 */
const SelectTrigger = forwardRef<ComponentRef<typeof SelectPrimitive.Trigger>, SelectTriggerProps>(
  (
    { className, children, size = 'lg', variant = 'default', color, style, title, ...props },
    ref,
  ) => {
    const { value, onClear, allowClear } = useContext(SelectContext)
    const triggerRef = useRef<HTMLButtonElement>(null)
    useImperativeHandle(ref, () => triggerRef.current as HTMLButtonElement)
    const valueTitle = useCutValueTitle(triggerRef, title === undefined)

    const hasValue = Boolean(value)
    const showClear = allowClear && hasValue

    let coloredStyle = style
    if (variant === 'colored' && color) {
      coloredStyle = {
        '--select-color': color,
        '--select-bg': hexToRgba(color, 0.1),
        '--select-bg-hover': hexToRgba(color, 0.15),
        ...style,
      } as CSSProperties
    }

    return (
      <SelectPrimitive.Trigger
        className={cn(
          'mdk-select__trigger',
          `mdk-select__trigger--${size}`,
          variant === 'colored' && 'mdk-select__trigger--colored',
          className,
        )}
        style={coloredStyle}
        title={title ?? valueTitle}
        {...props}
        ref={triggerRef}
      >
        {children}

        {showClear ? (
          <span
            className="mdk-select__clear"
            role="button"
            aria-label="Clear selection"
            onPointerDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onClear?.()
            }}
          >
            <Cross2Icon />
          </span>
        ) : (
          <SelectPrimitive.Icon asChild>
            <ChevronDownIcon className="mdk-select__icon" />
          </SelectPrimitive.Icon>
        )}
      </SelectPrimitive.Trigger>
    )
  },
)
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName

/**
 * Floating dropdown panel inside `<Select>` that hosts the list of `<SelectItem>`s.
 * @category forms
 * @domain generic
 * @tier advanced
 */
const SelectContent = forwardRef<
  ComponentRef<typeof SelectPrimitive.Content>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(
  (
    { className, children, position = 'popper', sideOffset = 8, collisionPadding = 16, ...props },
    ref,
  ) => (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        className={cn('mdk-select__content', className)}
        position={position}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        {...props}
      >
        <SelectPrimitive.Viewport
          className={cn(
            position === 'popper' && 'mdk-select__viewport mdk-select__viewport--popper',
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  ),
)
SelectContent.displayName = SelectPrimitive.Content.displayName

/**
 * SelectLabel - Label for a group of items
 * @category forms
 * @domain generic
 * @tier internal
 */
const SelectLabel = forwardRef<
  ComponentRef<typeof SelectPrimitive.Label>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label ref={ref} className={cn('mdk-select__label', className)} {...props} />
))
SelectLabel.displayName = SelectPrimitive.Label.displayName

/**
 * Single selectable option rendered inside `<SelectContent>` — pass `value` for the option key and children for the label.
 * @category forms
 * @domain generic
 * @tier advanced
 */
const SelectItem = forwardRef<
  ComponentRef<typeof SelectPrimitive.Item>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item ref={ref} className={cn('mdk-select__item', className)} {...props}>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator className="mdk-select__item-indicator">
      <CheckIcon />
    </SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>
))
SelectItem.displayName = SelectPrimitive.Item.displayName

/**
 * An option that clears the selection, for an "All" or "None" entry at the top of a filter:
 * picking it reports `''` through `onValueChange` and the trigger goes back to its placeholder.
 * It needs no `value`, and never shows the selected tick.
 * @category forms
 * @domain generic
 * @tier advanced
 */
const SelectClearItem = forwardRef<
  ComponentRef<typeof SelectPrimitive.Item>,
  Omit<ComponentPropsWithoutRef<typeof SelectPrimitive.Item>, 'value'>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn('mdk-select__item', className)}
    {...props}
    value={CLEAR_ITEM_VALUE}
  >
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
))
SelectClearItem.displayName = 'SelectClearItem'

/**
 * SelectSeparator - Visual separator between items
 * @category forms
 * @domain generic
 * @tier internal
 */
const SelectSeparator = forwardRef<
  ComponentRef<typeof SelectPrimitive.Separator>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator
    ref={ref}
    className={cn('mdk-select__separator', className)}
    {...props}
  />
))
SelectSeparator.displayName = SelectPrimitive.Separator.displayName

export {
  Select,
  SelectClearItem,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
