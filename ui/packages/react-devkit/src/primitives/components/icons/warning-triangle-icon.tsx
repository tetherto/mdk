import { createIcon } from './create-icon'

/**
 * An exclamation mark in a triangle, drawn as a line. `CoreAlert` uses it for the warning type; `AlertTriangleIcon` is the filled one.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const WarningTriangleIcon = createIcon({
  displayName: 'WarningTriangleIcon',
  viewBox: '0 0 24 24',
  path: ({ color }) => (
    <path
      d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
})
