import { createIcon } from './create-icon'

/**
 * An "i" in a circle, drawn as a line. `CoreAlert` uses it for the info and accent types.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const InfoCircleIcon = createIcon({
  displayName: 'InfoCircleIcon',
  viewBox: '0 0 24 24',
  path: ({ color }) => (
    <>
      <circle cx="12" cy="12" r="10" stroke={color} strokeWidth="2" />
      <path
        d="M12 16v-4M12 8h.01"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
})
