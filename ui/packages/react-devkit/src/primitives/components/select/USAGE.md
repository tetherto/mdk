# Select

Compound Radix-based select with `Select`, `SelectTrigger`, `SelectContent`,
`SelectItem`, `SelectClearItem`, `SelectValue`, and `SelectGroup` pieces.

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
| `SelectItem` with `value=""`            | Radix throws: an item value can't be an empty string        | Use `SelectClearItem` for an "All" or "None" option                         |
| Controlled `value` is `""` or `undefined` | Nothing is selected and the trigger shows `SelectValue`'s `placeholder` | Expected; it's also the state after `SelectClearItem` or the `allowClear` button fires `onValueChange("")` |

`SelectClearItem` is an option that clears the selection. It takes no `value`: picking it reports `""` through
`onValueChange`, and the trigger goes back to its placeholder.

```tsx
<Select value={filter ?? ""} onValueChange={(v) => setFilter(v === "" ? undefined : v)}>
  <SelectTrigger>
    <SelectValue placeholder="Container" />
  </SelectTrigger>
  <SelectContent>
    <SelectClearItem>All containers</SelectClearItem>
    <SelectItem value="cont-A">Container A</SelectItem>
  </SelectContent>
</Select>
```

To keep "All containers" showing in the trigger as the selected option, give it a value of its own instead
(`<SelectItem value="all">`) and map that value to "no filter" in `onValueChange`.

## Notes

- The menu is as wide as its longest option, at least the trigger's width, and at most 360px or the room to the
  screen's edge; an option wider than that ends in an ellipsis. Set `--mdk-select-menu-max-width` on the content (or
  any ancestor) to change the cap.
- Give the trigger a fixed width (a filter in a toolbar, say) and a selected value too long for it ends in an
  ellipsis; while it is cut short, hovering the trigger shows it whole. A `title` you pass on `SelectTrigger` is kept
  instead
