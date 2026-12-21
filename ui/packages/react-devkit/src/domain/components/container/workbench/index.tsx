import { Button, cn, UNITS } from '@primitives'
import { type ReactNode, useState } from 'react'
import type { ContainerMiner, LayoutView } from '../../../utils/container-layout'
import { formatEfficiency } from '../../../utils/device-utils'
import type { SocketFace, SocketGridProps } from '../socket-grid'
import { SocketGrid } from '../socket-grid'
import { DEFAULT_ZOOM, type Zoom, ZOOM_LEVELS } from '../socket-zoom-controls'

import './styles.scss'

/** Title case, because it heads a label rather than finishing a sentence. */
const DEFAULT_UNIT_LABEL = 'Container'

export type WorkbenchProps<TMiner extends ContainerMiner = ContainerMiner> = Pick<
  SocketGridProps<TMiner>,
  'isSelected' | 'onSelect' | 'onSelectEmpty' | 'isEmptySelected'
> & {
  /** The container the grid draws. */
  layout: LayoutView<TMiner>
  /** What a tile shows; the view decides. */
  faceOf: (socket: LayoutView<TMiner>['racks'][number]['sockets'][number]) => SocketFace | undefined
  /** Controls opposite the container's efficiency — Select all, a metric picker. */
  actions?: ReactNode
  /** The key under the grid. */
  legend?: ReactNode
  /**
   * What the operator calls this unit, for the efficiency label. A site that
   * groups its miners into pods or sheds reads "Pod Efficiency".
   * @default 'Container'
   */
  unitNoun?: string
  /**
   * Called for the Export tool. Omitted hides it: the devkit builds no files
   * and reaches for no `window`, so a consumer that cannot export should not
   * be offered the button.
   */
  onExport?: VoidFunction
  /** Called for the Print tool. Omitted hides it, for the same reason. */
  onPrint?: VoidFunction
  /** Additional class names. */
  className?: string
}

/**
 * The working surface of a container view: the container's efficiency, the
 * grid's tools, the socket grid itself and its key.
 *
 * Zoom and ordered view are the workbench's own state — they change nothing
 * outside the grid, so making every view hold them would be ceremony. Export
 * and print are *not*: they produce a file or drive the browser, which is the
 * consumer's business, so they arrive as callbacks and their buttons appear
 * only when a consumer passes one.
 *
 * @category layout
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const Workbench = <TMiner extends ContainerMiner = ContainerMiner>({
  layout,
  actions,
  legend,
  unitNoun = DEFAULT_UNIT_LABEL,
  onExport,
  onPrint,
  className,
  ...grid
}: WorkbenchProps<TMiner>) => {
  const [zoom, setZoom] = useState<Zoom>(DEFAULT_ZOOM)
  const [ordered, setOrdered] = useState(false)
  const index = ZOOM_LEVELS.indexOf(zoom)
  const smaller = ZOOM_LEVELS[index - 1]
  const larger = ZOOM_LEVELS[index + 1]

  return (
    <div className={cn('mdk-workbench', className)}>
      <div className="mdk-workbench__head">
        <div className="mdk-workbench__efficiency">
          <span className="mdk-workbench__label">{unitNoun} Efficiency</span>
          <span className="mdk-workbench__value">
            {formatEfficiency(layout.container.efficiencyWPerThs, UNITS.EFFICIENCY_W_PER_TH_S)}
          </span>
        </div>
        {actions === undefined ? null : <div className="mdk-workbench__actions">{actions}</div>}
      </div>

      <div className="mdk-workbench__tools" role="toolbar" aria-label="Grid tools">
        <Button
          variant="secondary"
          className="mdk-workbench__tool"
          disabled={larger === undefined}
          onClick={() => larger !== undefined && setZoom(larger)}
        >
          Zoom In
        </Button>
        <Button
          variant="secondary"
          className="mdk-workbench__tool"
          disabled={smaller === undefined}
          onClick={() => smaller !== undefined && setZoom(smaller)}
        >
          Zoom Out
        </Button>
        <Button
          variant="secondary"
          className="mdk-workbench__tool"
          disabled={zoom === DEFAULT_ZOOM}
          onClick={() => setZoom(DEFAULT_ZOOM)}
        >
          Reset
        </Button>
        {onPrint === undefined ? null : (
          <Button variant="secondary" className="mdk-workbench__tool" onClick={onPrint}>
            Print
          </Button>
        )}
        {/* `aria-pressed`, not a second button: it is one control with two
            states, and a screen reader should hear which one it is in. */}
        <Button
          variant="secondary"
          className="mdk-workbench__tool"
          aria-pressed={ordered}
          onClick={() => setOrdered((current) => !current)}
        >
          Ordered View
        </Button>
        {onExport === undefined ? null : (
          <Button variant="secondary" className="mdk-workbench__tool" onClick={onExport}>
            Export
          </Button>
        )}
      </div>

      <div className="mdk-workbench__grid">
        <SocketGrid layout={layout} zoom={zoom} ordered={ordered} {...grid} />
      </div>
      {legend === undefined ? null : <div className="mdk-workbench__legend">{legend}</div>}
    </div>
  )
}

Workbench.displayName = 'Workbench'
