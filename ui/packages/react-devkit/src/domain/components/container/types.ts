/** One rack row of a container card, in display units. */
export type RackRow = {
  id: string
  name: string
  /** W per TH/s; undefined while the rack has no hashrate. */
  efficiencyWPerThs: number | undefined
  powerKw: number
  hashratePhs: number
}

/**
 * Miner counts keyed the way `MinersActivityChart` reads them: it calls an
 * empty socket `disconnected` and labels it "Empty".
 */
export type StatusTileCounts = {
  offline: number
  error: number
  sleep: number
  low: number
  normal: number
  high: number
  disconnected: number
}

/** A container card on a site overview, in display units. */
export type ContainerCardData = {
  id: string
  name: string
  model: string
  powerKw: number
  /** W per TH/s; undefined while the container has no hashrate. */
  efficiencyWPerThs: number | undefined
  hashratePhs: number
  racks: RackRow[]
  statusCounts: StatusTileCounts
}
