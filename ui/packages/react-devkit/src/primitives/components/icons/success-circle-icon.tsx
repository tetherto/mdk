import { createIcon } from './create-icon'

/**
 * A check in a circle, drawn as a line like `InfoCircleIcon` and `ErrorCircleIcon`. `Toast` uses it for the success
 * variant.
 *
 * @category media
 * @domain generic
 * @tier advanced
 */
export const SuccessCircleIcon = createIcon({
  displayName: 'SuccessCircleIcon',
  viewBox: '0 0 24 24',
  path: ({ color }) => (
    <>
      <circle cx="12" cy="12" r="10" stroke={color} strokeWidth="2" />
      <path
        d="m9 12 2 2 4-4"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
})
