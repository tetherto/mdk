import { createIcon } from './create-icon'

/**
 * A cross in a circle, drawn as a line. `CoreAlert` uses it for the error type.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const ErrorCircleIcon = createIcon({
  displayName: 'ErrorCircleIcon',
  viewBox: '0 0 24 24',
  path: ({ color }) => (
    <>
      <circle cx="12" cy="12" r="10" stroke={color} strokeWidth="2" />
      <path
        d="m15 9-6 6M9 9l6 6"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
})
