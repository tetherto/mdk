import { createIcon } from './create-icon'

/**
 * Angled chevron divider rendered between cells of `<HeaderStatsBar>`.
 *
 * The angled divider between header stat cells.
 * Stroke color resolves from `color` (defaults to `currentColor`), so
 * consumers can theme it via the surrounding text color. Drawn at the
 * size it renders (24 x 72, the header's height) with both legs at 45
 * degrees, so the lower leg ends on the bottom-left corner and carries on
 * the sidebar's 45-degree corner cut as one straight line. Internal —
 * HeaderStatsBar wires it in automatically; consumers shouldn't pick
 * this directly.
 *
 * @category misc
 * @domain generic
 * @tier internal
 */
export const HeaderStatDividerIcon = createIcon({
  displayName: 'HeaderStatDividerIcon',
  viewBox: '0 0 24 72',
  defaultWidth: 24,
  defaultHeight: 72,
  path: ({ color }) => (
    <path
      d="M25 -1L12 12V60L-1 73"
      stroke={color}
      strokeWidth="0.5"
      strokeLinecap="square"
      fill="none"
    />
  ),
})
