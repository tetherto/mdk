import { createIcon } from './create-icon'

/**
 * Check mark, drawn as a line. `CoreAlert` uses it for the success type.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const CheckMarkIcon = createIcon({
  displayName: 'CheckMarkIcon',
  viewBox: '0 0 24 24',
  path: ({ color }) => (
    <path
      d="M20 6 9 17l-5-5"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
})
