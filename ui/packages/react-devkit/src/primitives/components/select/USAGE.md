# Select

Compound Radix-based select with `Select`, `SelectTrigger`, `SelectContent`,
`SelectItem`, `SelectValue`, and `SelectGroup` pieces.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `allowClear` | Optional | `boolean` | `false` | Show a clear button when a value is selected |
| `defaultValue` | Optional | `string` | - | Uncontrolled initial value |
| `onValueChange` | Optional | `(value: string) => void` | - | Setter for the value |
| `value` | Optional | `string` | - | Controlled value |
<!-- END GENERATED: props -->

## Example

```tsx
<Select value={value} onValueChange={setValue}>
  <SelectTrigger>
    <SelectValue placeholder="Select a container" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="cont-A">Container A</SelectItem>
    <SelectItem value="cont-B">Container B</SelectItem>
  </SelectContent>
</Select>
```

## Empty values

| Case                                    | Behavior                                                    | What to do                                                                 |
| --------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `SelectItem` with `value=""`            | Radix throws: an item value can't be an empty string        | Use a sentinel such as `"all"` and map it to "no filter" in `onValueChange` |
| Controlled `value` is `""` or `undefined` | Nothing is selected and the trigger shows `SelectValue`'s `placeholder` | Expected; it's also the state after the `allowClear` button fires `onValueChange("")` |

```tsx
const ALL = "all";

<Select value={filter ?? ALL} onValueChange={(v) => setFilter(v === ALL ? undefined : v)}>
  <SelectTrigger>
    <SelectValue placeholder="Container" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value={ALL}>All containers</SelectItem>
    <SelectItem value="cont-A">Container A</SelectItem>
  </SelectContent>
</Select>
```

## Notes

- The menu is as wide as its longest option, at least the trigger's width, and at most 360px or the room to the
  screen's edge; an option wider than that ends in an ellipsis. Set `--mdk-select-menu-max-width` on the content (or
  any ancestor) to change the cap.
- Give the trigger a fixed width (a filter in a toolbar, say) and a selected value too long for it ends in an
  ellipsis; while it is cut short, hovering the trigger shows it whole. A `title` you pass on `SelectTrigger` is kept
  instead
