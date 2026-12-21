import type { UnknownRecord } from '@primitives'
import {
  FALLBACK,
  formatHashrateUnit,
  formatNumber,
  formatValueUnit,
  HASHRATE_LABEL_DIVISOR,
  UNITS,
} from '@primitives'
import {
  appendContainerToTag,
  appendIdToTag,
  appendIdToTags,
  isAntminer,
  isAvalon,
  isContainer,
  isMiner,
  isWhatsminer,
  removeContainerPrefix,
} from '@tetherto/mdk-ui-foundation'
import _capitalize from 'lodash/capitalize'
import _find from 'lodash/find'
import _isBoolean from 'lodash/isBoolean'
import _isEmpty from 'lodash/isEmpty'
import _isFinite from 'lodash/isFinite'
import _map from 'lodash/map'
import _orderBy from 'lodash/orderBy'
import _round from 'lodash/round'
import _slice from 'lodash/slice'
import _toUpper from 'lodash/toUpper'
import { MINER_MODEL_TO_TYPE_MAP, MinerStatuses } from '../constants/device-constants'
import type { Device, DeviceData } from '../types/device'
import { MINER_POWER_MODE } from './status-utils'

const FLOAT_PRECISION = 2

const DEVICE_NOT_FOUND_MESSAGE = 'Device Not Found'

export const separateByHyphenRegExp = /^([^_]+)-([^_-]+)$/

export const separateByTwoHyphensRegExp = /^([^_]+)-([^_-]+)-([^_-]+)$/

const allUnits = _orderBy(
  _map(HASHRATE_LABEL_DIVISOR, (value, unit) => ({ unit, value })),
  ['value'],
  ['desc'],
)

export const getMinerName = (type: string): string => {
  const [, name, id] = _slice(type.match(separateByTwoHyphensRegExp), 1)
  return `${_capitalize(MINER_MODEL_TO_TYPE_MAP[name as keyof typeof MINER_MODEL_TO_TYPE_MAP])} ${_toUpper(id)}`
}

const getLast = (data: UnknownRecord): UnknownRecord => (data?.last as UnknownRecord) || {}

const getSnap = (data: UnknownRecord): UnknownRecord => (getLast(data)?.snap as UnknownRecord) || {}

const getStats = (data: UnknownRecord): UnknownRecord =>
  (getSnap(data)?.stats as UnknownRecord) || {}

const getConfig = (data: UnknownRecord): UnknownRecord =>
  (getSnap(data)?.config as UnknownRecord) || {}

export { removeContainerPrefix }

export const isMinerOffline = (device: UnknownRecord): boolean => {
  const stats = getStats(device)
  const isEmptyStats = _isEmpty(stats)
  const isEmptyConfig = _isEmpty(getConfig(device))
  const isOffline = (stats as UnknownRecord)?.status === MinerStatuses.OFFLINE
  return (isEmptyStats && isEmptyConfig) || isOffline
}

export const PowerModeColors: Record<
  (typeof MINER_POWER_MODE)[keyof typeof MINER_POWER_MODE],
  string
> = {
  [MINER_POWER_MODE.SLEEP]: 'rgb(var(--mdk-power-mode-sleep-color))',
  [MINER_POWER_MODE.LOW]: 'var(--mdk-power-mode-low-color)',
  [MINER_POWER_MODE.NORMAL]: 'var(--mdk-power-mode-normal-color)',
  [MINER_POWER_MODE.HIGH]: 'var(--mdk-power-mode-high-color)',
} as const

export const getPowerModeColor = (powerMode: keyof typeof PowerModeColors): string =>
  PowerModeColors[powerMode]

/**
 * Scales a power reading in watts to W / kW / MW, picking the unit from the
 * magnitude unless one is forced. The power counterpart of `getHashrateUnit`:
 * pass `forceUnit` to hold a whole chart axis on one unit.
 *
 * @param powerW - the reading, in watts
 * @param forceUnit - a `UNITS` power unit to convert to instead of auto-selecting
 */
export const formatPowerConsumption = (
  powerW: number,
  forceUnit: string | null = null,
): { value: number | null; unit: string; realValue: number } => {
  if (!_isFinite(powerW)) {
    return { value: null, unit: '', realValue: powerW }
  }

  // If a unit is forced, use it
  if (forceUnit === UNITS.ENERGY_MW) {
    return { value: powerW / 1e6, unit: UNITS.ENERGY_MW, realValue: powerW }
  }
  if (forceUnit === UNITS.POWER_KW) {
    return { value: powerW / 1e3, unit: UNITS.POWER_KW, realValue: powerW }
  }
  if (forceUnit === UNITS.POWER_W) {
    return { value: powerW, unit: UNITS.POWER_W, realValue: powerW }
  }

  // Default behavior: auto-select unit based on magnitude
  if (Math.abs(powerW) >= 1e6) {
    return { value: powerW / 1e6, unit: UNITS.ENERGY_MW, realValue: powerW }
  }
  if (Math.abs(powerW) >= 1e3) {
    return { value: powerW / 1e3, unit: UNITS.POWER_KW, realValue: powerW }
  }
  return { value: powerW, unit: UNITS.POWER_W, realValue: powerW }
}

export const getHashrateUnit = (
  hashRateMHS: number,
  decimal = FLOAT_PRECISION,
  forceUnit: string | null = null,
  treatZeroAsNoData = false,
): {
  value: number | null
  unit: string
  realValue: number
} => {
  if (!_isFinite(hashRateMHS) || (treatZeroAsNoData && hashRateMHS === 0)) {
    return { value: null, unit: '', realValue: hashRateMHS }
  }

  // If a unit is forced, use it
  if (forceUnit) {
    const divisor = HASHRATE_LABEL_DIVISOR[forceUnit as keyof typeof HASHRATE_LABEL_DIVISOR]
    if (divisor !== undefined) {
      return {
        value: _round(hashRateMHS / divisor, decimal),
        unit: forceUnit,
        realValue: hashRateMHS,
      }
    }
  }

  // Default behavior: auto-select unit based on magnitude
  const absHash = Math.abs(hashRateMHS)
  const unitToUse = _find(allUnits, (item) => absHash >= item.value) || {
    unit: UNITS.HASHRATE_MH_S,
    value: 1,
  }

  return {
    value: _round(hashRateMHS / unitToUse.value, decimal),
    unit: unitToUse.unit,
    realValue: hashRateMHS,
  }
}

export const getHashrateString = (value: number, treatZeroAsNoData = false): string =>
  formatHashrateUnit(getHashrateUnit(value, FLOAT_PRECISION, null, treatZeroAsNoData))

export const getOnOffText = (isOn: unknown, fallback = FALLBACK): string => {
  if (!_isBoolean(isOn)) {
    return fallback
  }
  if (isOn) {
    return 'On'
  }
  return 'Off'
}

/**
 * Extract and normalize device data from a Device object
 *
 * @param device - Device object to extract data from
 * @returns Tuple of [error, deviceData]
 *
 * @example
 * ```ts
 * const [error, deviceData] = getDeviceData(device)
 * if (error) {
 *   console.error('Device error:', error)
 * }
 * if (deviceData) {
 *   console.log('Device stats:', deviceData.snap.stats)
 * }
 * ```
 */
export const getDeviceData = (
  device: Device | null | undefined,
): [error: string | undefined | null, data: DeviceData | undefined] => {
  if (!device) {
    return [DEVICE_NOT_FOUND_MESSAGE, undefined]
  }

  const { id, type, tags, last, info, address } = device

  // If no last data, return error with empty snap
  if (!last) {
    return [
      undefined,
      {
        id,
        type,
        tags,
        info,
        address,
        snap: { stats: {}, config: {} },
        err: 'Last Device info not found',
      },
    ]
  }

  const { err, snap, alerts } = last

  return [
    err,
    {
      id,
      type,
      tags,
      snap: snap ?? { stats: {}, config: {} },
      alerts,
      info,
      address,
      err,
    },
  ]
}
export { appendContainerToTag }
export { isContainer, isMiner }
export { appendIdToTag, appendIdToTags }
export { isAntminer, isAvalon, isWhatsminer }

export const getMinerShortCode = (
  code: string | undefined,
  tags: string[] | undefined,
  defaultValue = 'N/A',
): string => {
  if (code) return code

  const codeTag = tags?.find((tag) => tag.startsWith('code-') && !tag.endsWith('undefined'))

  return codeTag ? codeTag.replace('code-', '') : defaultValue
}

// ============================================================================
// Fixed-unit display
//
// `getHashrateString` above picks a unit from the magnitude, which is right for
// a header stat but wrong for a table: a column whose unit changes per row
// cannot be compared down. The formatters below pin one unit and one number of
// decimals, so a container card, a rack table and a socket tile all read the
// same. They are thin wrappers over the `@primitives` formatters — the rounding
// and the locale stay in one place.
// ============================================================================

export const TH_PER_PH = 1000
export const W_PER_KW = 1000
export const W_PER_MW = 1_000_000

export const thsToPhs = (ths: number): number => ths / TH_PER_PH
export const wToKw = (w: number): number => w / W_PER_KW
export const wToMw = (w: number): number => w / W_PER_MW

/** W per TH/s; undefined without hashrate, so the UI shows the fallback instead of dividing by zero. */
export const toEfficiencyWPerThs = (powerW: number, hashrateThs: number): number | undefined =>
  hashrateThs > 0 ? powerW / hashrateThs : undefined

/**
 * How many decimals each fixed-unit formatter shows. Reach for these when
 * formatting a value by hand — a socket tile, say — so it matches the cards
 * and tables around it instead of picking its own precision.
 *
 * @category display
 * @domain mining-operations
 * @tier advanced
 */
export const DISPLAY_FRACTION_DIGITS = {
  HASHRATE_PH: 2,
  HASHRATE_TH: 2,
  /** A miner's hash rate on a socket tile, where there is room for whole TH/s only. */
  HASHRATE_TH_SOCKET: 0,
  /** A miner's power on a socket tile, in kW. */
  POWER_KW_SOCKET: 1,
  POWER_MW: 3,
  POWER_W: 0,
  POWER_KW: 0,
  /** One miner's power in kW, where a whole number would hide the difference. */
  POWER_KW_MINER: 2,
  FREQUENCY: 0,
  /** A socket's current, from its PDU. */
  CURRENT: 1,
  EFFICIENCY: 2,
  TEMPERATURE: 1,
  /** A consumption breakdown: kW and shares to two decimals. */
  BREAKDOWN: 2,
} as const

/** Fixed decimals, with thousands separators, in the shared locale. */
export const formatFixed = (value: number, fractionDigits: number): string =>
  formatNumber(value, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })

/**
 * Rounds to the decimals shown, so values that differ only past them (float
 * noise in summed readings) compare equal: a chart of them draws a flat line.
 */
export const roundTo = (value: number, fractionDigits: number): number => {
  const scale = 10 ** fractionDigits
  return Math.round(value * scale) / scale
}

const withFixedUnit = (value: number, fractionDigits: number, unit: string): string =>
  formatValueUnit(value, unit, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })

/** Efficiency with its unit, or the fallback when there is no hashrate to divide by. */
export const formatEfficiency = (
  wPerThs: number | undefined,
  unit: string = UNITS.EFFICIENCY_W_PER_TH_S,
): string =>
  wPerThs === undefined
    ? FALLBACK
    : withFixedUnit(wPerThs, DISPLAY_FRACTION_DIGITS.EFFICIENCY, unit)

export const formatPowerMw = (mw: number): string =>
  withFixedUnit(mw, DISPLAY_FRACTION_DIGITS.POWER_MW, UNITS.POWER_MW)

export const formatPowerKw = (kw: number): string =>
  withFixedUnit(kw, DISPLAY_FRACTION_DIGITS.POWER_KW, UNITS.POWER_KW)

export const formatPowerW = (w: number): string =>
  withFixedUnit(w, DISPLAY_FRACTION_DIGITS.POWER_W, UNITS.POWER_W)

/**
 * One miner's power, in kW: "8.12 kW". Two decimals, unlike a container's — a
 * whole number would show every miner in a rack drawing the same 3 kW.
 */
export const formatMinerPowerKw = (w: number): string =>
  withFixedUnit(wToKw(w), DISPLAY_FRACTION_DIGITS.POWER_KW_MINER, UNITS.POWER_KW)

export const formatFrequencyMhz = (mhz: number): string =>
  withFixedUnit(mhz, DISPLAY_FRACTION_DIGITS.FREQUENCY, UNITS.FREQUENCY_MHZ)

/** A socket's current from its PDU, in A. */
export const formatCurrentA = (amps: number): string =>
  withFixedUnit(amps, DISPLAY_FRACTION_DIGITS.CURRENT, UNITS.AMPERE)

export const formatHashratePhs = (phs: number): string =>
  withFixedUnit(phs, DISPLAY_FRACTION_DIGITS.HASHRATE_PH, UNITS.HASHRATE_PH_S)

export const formatHashrateThs = (ths: number): string =>
  withFixedUnit(ths, DISPLAY_FRACTION_DIGITS.HASHRATE_TH, UNITS.HASHRATE_TH_S)

export const formatTemperatureC = (celsius: number): string =>
  withFixedUnit(celsius, DISPLAY_FRACTION_DIGITS.TEMPERATURE, UNITS.TEMPERATURE_C)

/**
 * A whole percentage, with no space before the sign: "80%". Takes the
 * percentage itself, not a 0-1 fraction — unlike `getPercentFormattedNumber`.
 *
 * Non-finite input gives the bare fallback: these two formatters append to the
 * formatted number, and `formatFixed` already falls back to `-`, so without
 * the guard they would read "-%" and "- miners".
 */
export const formatPercent = (pct: number): string =>
  Number.isFinite(pct) ? `${formatFixed(pct, 0)}${UNITS.PERCENT}` : FALLBACK

/** A count with its noun, singular for exactly one: "1 container", "4 containers". */
export const formatCount = (count: number, singular: string, plural = `${singular}s`): string =>
  Number.isFinite(count) ? `${formatFixed(count, 0)} ${count === 1 ? singular : plural}` : FALLBACK
