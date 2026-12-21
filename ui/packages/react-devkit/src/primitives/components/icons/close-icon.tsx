import { createIcon } from './create-icon'

/**
 * A cross, for a button that closes or dismisses something (`CoreAlert`'s ✕).
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const CloseIcon = createIcon({
  displayName: 'CloseIcon',
  viewBox: '0 0 24 24',
  path: ({ color }) => (
    <path
      d="M18 6 6 18M6 6l12 12"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
})
