import { UNITS } from '@primitives'
import _isNumber from 'lodash/isNumber'
import { TH_PER_PH } from '../../utils/device-utils'

/**
 * Shapes raw site figures into the values the header stat boxes show. The
 * boxes render what they are given; call these where the data is read, and
 * pass the results in.
 */

const ONE_PH_S = 1

/** A hashrate figure and the unit it reads best in. */
export type HeaderHashrateReading = { value: number | undefined; unit: string }

/**
 * A PH/s reading in the unit that reads best: EH/s from 1,000 PH/s, TH/s below
 * 1 PH/s, so a small pool shows `103.000 TH/s` rather than `0.103 PH/s`. A
 * missing value and 0 stay in PH/s.
 */
export const scaleHashrate = (phs: number | undefined): HeaderHashrateReading => {
  if (!_isNumber(phs) || phs === 0) return { value: phs, unit: UNITS.HASHRATE_PH_S }

  const magnitude = Math.abs(phs)

  if (magnitude >= TH_PER_PH) return { value: phs / TH_PER_PH, unit: UNITS.HASHRATE_EH_S }
  if (magnitude < ONE_PH_S) return { value: phs * TH_PER_PH, unit: UNITS.HASHRATE_TH_S }

  return { value: phs, unit: UNITS.HASHRATE_PH_S }
}

/**
 * The site's power bands, in the same unit as the value (MW by default). Below
 * `low` the reading is plain; each band above it takes its own color.
 */
export type HeaderConsumptionLevels = {
  low: number
  medium: number
  high: number
  critical: number
}

/** Which color band a consumption reading falls in. */
export type HeaderConsumptionLevel = 'normal' | 'low' | 'medium' | 'high' | 'critical'

/**
 * The band `value` falls in: plain below `low`
 * (or with no bands, or no reading), then orange, yellow, green, and red from
 * `critical` up.
 */
export const consumptionLevelOf = (
  value: number | undefined,
  levels: HeaderConsumptionLevels | undefined,
): HeaderConsumptionLevel => {
  if (!levels || !value || value < levels.low) return 'normal'
  if (value < levels.medium) return 'low'
  if (value < levels.high) return 'medium'
  if (value < levels.critical) return 'high'
  return 'critical'
}

/**
 * Workers the pool sees as inactive, when the pool reports only its total and
 * active counts: total minus active, never below 0.
 */
export const poolInactiveOf = (
  poolTotal: number | undefined,
  poolOnline: number | undefined,
): number | undefined => {
  if (!_isNumber(poolTotal) || !_isNumber(poolOnline)) return undefined
  return Math.max(0, poolTotal - poolOnline)
}
