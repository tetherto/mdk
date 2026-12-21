import { createIcon } from './create-icon'

/**
 * Collapse glyph: four corners pointing in. Pairs with `ExpandIcon` on a button that toggles a panel's size.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const CollapseIcon = createIcon({
  displayName: 'CollapseIcon',
  viewBox: '0 0 16 16',
  defaultWidth: 16,
  defaultHeight: 16,
  path: ({ color }) => (
    <path
      d="M6 2V6H2M10 2V6H14M14 10H10V14M2 10H6V14"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
})
