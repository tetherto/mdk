import { WEBAPP_SHORT_NAME } from '../../constants'

// The pool sums every pool account, including mining units with no miners in the app (a
// container that only reports to the pool), so its figures are expected to sit above the app's.
const POOL_SCOPE = `Reported by the mining pool across every pool account, including mining units ${WEBAPP_SHORT_NAME} doesn't monitor (e.g. a container without ${WEBAPP_SHORT_NAME} miners).`

/** Hover text for the header boxes. */
export const HEADER_STAT_TOOLTIPS = {
  online: 'Miners online + minor errors',
  error: 'Miners having major errors',
  offline: 'Miners offline + sleep',
  ratio: 'Total active miners / Total miners capacity',
  poolMiners: `${POOL_SCOPE} This total can differ from ${WEBAPP_SHORT_NAME}'s — the pool counts its own registered workers on its own schedule, which isn't reconciled against ${WEBAPP_SHORT_NAME}'s miner list.`,
  poolOnline: 'Workers the pool currently sees as active',
  poolInactive:
    "Workers the pool currently sees as inactive (may include old/unused worker names the pool hasn't dropped)",
  poolHashrate: `${POOL_SCOPE} It is expected to differ from ${WEBAPP_SHORT_NAME}, which only counts its own miners.`,
} as const
