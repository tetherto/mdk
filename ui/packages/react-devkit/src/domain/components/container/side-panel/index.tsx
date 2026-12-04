import { cn } from '@primitives'
import type { ReactNode } from 'react'
import type { MetricRow } from '../../../utils/container-layout'

import './styles.scss'

/**
 * The panel's subtitle while nothing is selected — a prompt rather than a
 * blank, so the panel reads as waiting rather than broken.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const NO_SOCKET_SELECTED = 'Select a socket'

export type SidePanelProps = {
  /** The container's name: the panel is about the container, whatever is selected in it. */
  title: string
  /**
   * Where the selection sits — a miner's rack and socket, a count of picked
   * sockets, or {@link NO_SOCKET_SELECTED}.
   */
  subtitle: string
  /** Sections, usually `PanelSection`. */
  children: ReactNode
  /** Additional class names. */
  className?: string
}

/**
 * The column beside a socket grid: the container, where the current selection
 * sits, and then whatever sections the view puts in it.
 *
 * It stays on screen with nothing selected rather than appearing and
 * disappearing — a panel that comes and goes reflows the grid under the
 * operator's cursor every time they click.
 *
 * @category cards
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const SidePanel = ({ title, subtitle, children, className }: SidePanelProps) => (
  <aside className={cn('mdk-side-panel', className)} aria-label={title}>
    <div className="mdk-side-panel__head">
      <span className="mdk-side-panel__title">{title}</span>
      <span className="mdk-side-panel__subtitle">{subtitle}</span>
    </div>
    {children}
  </aside>
)

SidePanel.displayName = 'SidePanel'

export type PanelSectionProps = {
  title: string
  children: ReactNode
  /** Additional class names. */
  className?: string
}

/**
 * One titled block inside a `SidePanel` — the readings of a miner, the power
 * controls, a download. Labelled rather than merely spaced, so a screen reader
 * can skip between them.
 *
 * @category cards
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const PanelSection = ({ title, children, className }: PanelSectionProps) => (
  <section className={cn('mdk-side-panel__section', className)} aria-label={title}>
    <h3 className="mdk-side-panel__section-title">{title}</h3>
    {children}
  </section>
)

PanelSection.displayName = 'PanelSection'

export type MetricGridProps = {
  rows: MetricRow[]
  /** Additional class names. */
  className?: string
}

/**
 * Readings in two columns, label over value. A row carrying a `state` is drawn
 * in that socket state's colour, so a status in the panel and its tile in the
 * grid agree at a glance.
 *
 * @category data-display
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const MetricGrid = ({ rows, className }: MetricGridProps) => (
  <dl className={cn('mdk-metric-grid', className)}>
    {rows.map(({ label, value, state }) => (
      <div key={label} className="mdk-metric-grid__item">
        <dt>{label}</dt>
        <dd data-state={state}>{value}</dd>
      </div>
    ))}
  </dl>
)

MetricGrid.displayName = 'MetricGrid'

/**
 * What a section says while it is waiting for a selection, instead of sitting
 * empty and looking broken.
 *
 * @category feedback
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const PanelHint = ({ children }: { children: ReactNode }) => (
  <p className="mdk-side-panel__hint">{children}</p>
)

PanelHint.displayName = 'PanelHint'
