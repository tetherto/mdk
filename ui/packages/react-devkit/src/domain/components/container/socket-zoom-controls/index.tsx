import { Button, cn } from '@primitives'

import './styles.scss'

/**
 * Socket size multipliers the zoom steps through, smallest first. Four fixed
 * levels rather than free zoom: a socket carries text that stops being legible
 * below the first and wraps badly above the last.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const ZOOM_LEVELS = [0.75, 1, 1.25, 1.5] as const
export type Zoom = (typeof ZOOM_LEVELS)[number]
export const DEFAULT_ZOOM: Zoom = 1

export type SocketZoomControlsProps = {
  /** The current zoom level; hold it in the page so the grid cannot disagree. */
  zoom: Zoom
  /** Called with the next level when a button is pressed. */
  onZoomChange: (zoom: Zoom) => void
  /** Additional class names. */
  className?: string
}

/**
 * Zoom out, in and reset for a `SocketGrid`, one level at a time. Each button
 * disables itself at the end of its range, so the operator can see there is
 * nothing further rather than clicking into a no-op.
 *
 * @category actions
 * @domain mining-operations
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const SocketZoomControls = ({ zoom, onZoomChange, className }: SocketZoomControlsProps) => {
  const index = ZOOM_LEVELS.indexOf(zoom)
  const smaller = ZOOM_LEVELS[index - 1]
  const larger = ZOOM_LEVELS[index + 1]

  return (
    <div className={cn('mdk-socket-zoom', className)} role="group" aria-label="Zoom">
      <Button
        variant="secondary"
        size="sm"
        aria-label="Zoom out"
        disabled={smaller === undefined}
        onClick={() => smaller !== undefined && onZoomChange(smaller)}
      >
        -
      </Button>
      <Button
        variant="secondary"
        size="sm"
        aria-label="Zoom in"
        disabled={larger === undefined}
        onClick={() => larger !== undefined && onZoomChange(larger)}
      >
        +
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={zoom === DEFAULT_ZOOM}
        onClick={() => onZoomChange(DEFAULT_ZOOM)}
      >
        Reset
      </Button>
    </div>
  )
}

SocketZoomControls.displayName = 'SocketZoomControls'
