import { createIcon } from './create-icon'

/**
 * Expand glyph: four corners pointing out. Pairs with `CollapseIcon` on a button that toggles a panel's size.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const ExpandIcon = createIcon({
  displayName: 'ExpandIcon',
  viewBox: '0 0 16 16',
  defaultWidth: 16,
  defaultHeight: 16,
  path: ({ color }) => (
    <path
      d="M2 6V2H6M10 2H14V6M14 10V14H10M6 14H2V10"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
})
