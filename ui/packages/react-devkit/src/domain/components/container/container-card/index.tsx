import { Card, cn, Typography } from '@primitives'
import type { MouseEvent, ReactNode } from 'react'
import { formatEfficiency, formatHashratePhs, formatPowerKw } from '../../../utils/device-utils'
import { MinersActivityChart } from '../../miners-activity-chart/miners-activity-chart'
import { RackTable } from '../rack-table'
import type { ContainerCardData } from '../types'

import './styles.scss'

type MetricProps = { label: string; value: string }

const Metric = ({ label, value }: MetricProps) => (
  <div className="mdk-container-card__metric">
    <Typography variant="secondary" className="mdk-container-card__metric-label">
      {label}
    </Typography>
    <Typography className="mdk-container-card__metric-value">{value}</Typography>
  </div>
)

/**
 * Anything the card must not treat as a click on its own surface.
 *
 * The whole `controls` region is listed, not just the elements we happen to
 * know about: it is an open slot, so a consumer can put any widget in it — a
 * number field, a slider, a label — and opening the detail page out from under
 * someone mid-edit is the worst failure this component has.
 */
const NON_SURFACE = [
  '.mdk-container-card__controls',
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  "[role='combobox']",
  "[role='slider']",
  "[role='checkbox']",
  "[role='menuitem']",
].join(', ')

/**
 * Clicks the card handles itself: on the card, not on a link (it navigates on
 * its own) or a control. React passes clicks in portals (a confirmation
 * dialog, a select's list) up through the card too, so the `contains` check
 * leaves those out.
 */
const isCardSurfaceClick = (event: MouseEvent<HTMLElement>): boolean =>
  event.target instanceof Element &&
  event.currentTarget.contains(event.target) &&
  event.target.closest(NON_SURFACE) === null

export type ContainerCardProps = {
  /** The container, already in display units (kW, PH/s, W/TH/s). */
  card: ContainerCardData
  /**
   * Where the title links to. The devkit carries no router, so the consumer
   * builds the URL; `titleAs` lets it swap in a router `Link`.
   */
  href?: string
  /**
   * Rendered as the title's anchor. Defaults to `'a'`.
   * @default 'a'
   */
  titleAs?: 'a' | ((props: { className: string; children: ReactNode }) => ReactNode)
  /** Called for a click on the card surface, outside any link or control. */
  onOpen?: VoidFunction
  /** Power controls for the whole container, shown above the metrics. */
  controls?: ReactNode
  /**
   * Heading of the rack table's first column, for a unit whose subdivisions
   * are not called racks.
   * @default 'Rack'
   */
  rackHeader?: string
  /** Additional class names. */
  className?: string
}

/**
 * One container on a site overview: consumption, efficiency and hash rate,
 * optional power controls, a rack table and the miner status tiles. The title
 * is the keyboard and screen reader path to the detail page; a click anywhere
 * else on the card is a larger mouse target for the same link.
 *
 * @category cards
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const ContainerCard = ({
  card,
  href,
  titleAs,
  onOpen,
  controls,
  rackHeader,
  className,
}: ContainerCardProps) => {
  const handleCardClick = (event: MouseEvent<HTMLElement>) => {
    if (isCardSurfaceClick(event)) onOpen?.()
  }

  const titleText = <Typography className="mdk-container-card__name">{card.name}</Typography>
  const title =
    typeof titleAs === 'function' ? (
      titleAs({ className: 'mdk-container-card__title', children: titleText })
    ) : (
      <a className="mdk-container-card__title" href={href}>
        {titleText}
      </a>
    )

  return (
    <Card className={cn('mdk-container-card', className)} onClick={handleCardClick}>
      <Card.Header className="mdk-container-card__header">
        <div>
          {title}
          <Typography variant="secondary" className="mdk-container-card__model">
            {card.model}
          </Typography>
        </div>
        <Typography color="primary" className="mdk-container-card__consumption">
          {formatPowerKw(card.powerKw)}
        </Typography>
      </Card.Header>
      <Card.Body className="mdk-container-card__body">
        {controls === undefined ? null : (
          <div className="mdk-container-card__controls">{controls}</div>
        )}
        <div className="mdk-container-card__metrics">
          <Metric label="Efficiency" value={formatEfficiency(card.efficiencyWPerThs)} />
          <Metric label="Hash rate" value={formatHashratePhs(card.hashratePhs)} />
        </div>
        <div className="mdk-container-card__racks">
          <RackTable racks={card.racks} rackHeader={rackHeader} />
        </div>
        <div className="mdk-container-card__status">
          <MinersActivityChart data={card.statusCounts} variant="tiles" />
        </div>
      </Card.Body>
    </Card>
  )
}

ContainerCard.displayName = 'ContainerCard'
