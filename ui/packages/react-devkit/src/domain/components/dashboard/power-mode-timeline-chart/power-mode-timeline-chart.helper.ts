import { getTimezoneOffset } from 'date-fns-tz'
import _flatten from 'lodash/flatten'
import _isUndefined from 'lodash/isUndefined'
import _keys from 'lodash/keys'
import _reduce from 'lodash/reduce'
import _values from 'lodash/values'

import { PowerModeColors } from '../../../utils/device-utils'
import { MinerStatusColors } from '../../miners-activity-chart/miners-activity-chart.const'
import type { TimelineChartData } from '../../timeline-chart'

export type PowerModeTimelineEntry = {
  /** Sample time (epoch ms); consecutive samples with the same mode merge into one bar */
  ts?: number
  /** Power mode keyed by miner; takes precedence over the miner's status for the bar's mode */
  power_mode_group_aggr?: Record<string, string>
  /** Status keyed by miner; its keys decide which miners get a row, and an entry without it adds nothing */
  status_group_aggr?: Record<string, string>
  [key: string]: unknown
}

export type MinerPowerModeTimeline = {
  ts?: number
  miner?: string
  powerMode?: string
  data?: {
    from?: number
    to?: number
  }
}

export type PowerModeTimelineDataset = {
  label: string
  data: Array<{ x: [number, number]; y: string | undefined }>
  color: string
}

export type PowerModeTimelineChartData = {
  labels: string[]
  datasets: PowerModeTimelineDataset[]
}

/**
 * The string a map holds for exactly this key, or nothing.
 *
 * Every map read in this file is a plain object keyed by fleet data — a miner
 * name or a power mode — so indexing one directly walks `Object.prototype`. A
 * miner named `constructor` reads back the `Object` function and `__proto__`
 * reads back the prototype itself; both are truthy, so neither `||` nor `??`
 * falls through to the intended default, and the value travels on as if it
 * were a mode, a label or a color.
 */
const ownString = (
  map: Record<string, string | undefined> | undefined,
  key: string,
): string | undefined => {
  if (map === undefined || !Object.hasOwn(map, key)) return undefined
  const value = map[key]
  return typeof value === 'string' ? value : undefined
}

export const getCombinedPowerModeTimelineByMiner = (
  data: PowerModeTimelineEntry[],
): Record<string, MinerPowerModeTimeline[]> =>
  _reduce(
    data,
    (acc: Record<string, MinerPowerModeTimeline[]>, entry: PowerModeTimelineEntry) => {
      const { ts, power_mode_group_aggr, status_group_aggr } = entry || {}

      const statusGroup = status_group_aggr as Record<string, string> | undefined
      const powerModeGroup = power_mode_group_aggr as Record<string, string> | undefined

      if (statusGroup) {
        for (const miner in statusGroup) {
          if (!acc[miner]) {
            acc[miner] = []
          }
          /* `||`, not `??`: an empty mode falls through to the status, which is
           * what this did before the lookups were guarded. */
          const powerMode = ownString(powerModeGroup, miner) || ownString(statusGroup, miner)
          const lastIndex = acc[miner].length - 1
          const lastEntry = acc[miner][lastIndex]

          if (lastEntry && lastEntry.powerMode === powerMode && lastEntry?.data?.to) {
            if (lastEntry.data) {
              lastEntry.data.to = ts
            }
          } else {
            acc[miner].push({
              ts,
              miner,
              powerMode,
              data: { from: ts, to: ts },
            })
          }
        }
      }

      return acc
    },
    /* Null-prototype, not `{}`: the keys are miner names straight off the
     * fleet, so `acc['constructor']` on a plain object is the `Object`
     * function — truthy, so the array below is never created and the `push`
     * throws, taking the whole chart down. A site naming a unit `constructor`
     * or `toString` is a naming accident, not an attack, and it should not be
     * able to do that. */
    Object.create(null) as Record<string, MinerPowerModeTimeline[]>,
  )

const getTimezoneTs = (x: number | undefined, timezone: string): number => {
  if (_isUndefined(x)) return 0
  const offset = getTimezoneOffset(timezone)

  return x + offset
}

const getPowerModeColor = (powerMode: string): string =>
  ownString(PowerModeColors, powerMode)
  ?? ownString(MinerStatusColors, powerMode)
  ?? 'var(--mdk-color-gray-500)'

export const getPowerModeTimelineDatasetObject = (
  combinedPowerModeTimelineByMiner: Record<string, MinerPowerModeTimeline[]>,
  timezone: string,
): Record<string, PowerModeTimelineDataset> =>
  _reduce(
    _flatten(_values(combinedPowerModeTimelineByMiner)),
    (
      acc: Record<string, PowerModeTimelineDataset>,
      minerPowerModeTimeline: MinerPowerModeTimeline,
    ) => {
      const powerMode = minerPowerModeTimeline.powerMode || ''
      if (!acc[powerMode]) {
        acc[powerMode] = {
          label: powerMode,
          data: [],
          color: getPowerModeColor(powerMode),
        }
      }
      acc[powerMode].data.push({
        x: [
          getTimezoneTs(minerPowerModeTimeline.data?.from, timezone),
          getTimezoneTs(minerPowerModeTimeline.data?.to, timezone),
        ],
        y: minerPowerModeTimeline.miner,
      })
      return acc
    },
    /* Same reason as above, keyed on the power mode rather than the miner. */
    Object.create(null) as Record<string, PowerModeTimelineDataset>,
  )

export const getPowerModeTimelineChartData = (
  data: PowerModeTimelineEntry[] | undefined,
  timezone: string,
): PowerModeTimelineChartData => {
  if (!data) {
    return {
      labels: [],
      datasets: [],
    }
  }
  const combinedPowerModeTimelineByMiner = getCombinedPowerModeTimelineByMiner(data)
  const powerModeTimelineDatasetObject = getPowerModeTimelineDatasetObject(
    combinedPowerModeTimelineByMiner,
    timezone,
  )
  return {
    labels: _keys(combinedPowerModeTimelineByMiner),
    datasets: _values(powerModeTimelineDatasetObject),
  }
}

export const transformToTimelineChartData = (
  helperData: PowerModeTimelineChartData,
): TimelineChartData => ({
  labels: helperData.labels,
  datasets: helperData.datasets.map((dataset: PowerModeTimelineDataset) => ({
    label: dataset.label,
    data: dataset.data,
    color: dataset.color,
  })),
})
