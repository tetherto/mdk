import { COLOR } from '@primitives'
import { MinerStatuses } from '@tetherto/mdk-ui-foundation'
import { describe, expect, it } from 'vitest'
import { CHART_EMPTY_DESCRIPTION, CHART_TITLES, MINER_STATUS_CHART_COLORS } from '../charts'

describe('chart constants', () => {
  it('should have chart titles', () => {
    expect(CHART_TITLES.HASH_RATE).toBe('Hash Rate')
    expect(CHART_TITLES.POWER_CONSUMPTION).toBe('Power Consumption')
    expect(CHART_TITLES.POWER_CONSUMED).toBe('Power Consumed')
    expect(CHART_TITLES.REACTIVE_ENERGY).toBe('Reactive Energy')
    expect(CHART_TITLES.TANK_OIL_TEMP).toContain('Temperature')
    expect(CHART_TITLES.TANK_PRESSURE).toBe('Tank Pressure')
    expect(CHART_TITLES.SPOT_PRICE).toBe('Spot Price')
    expect(CHART_TITLES.EFFICIENCY).toBe('Efficiency')
    expect(CHART_TITLES.MINERS_ONLINE).toBe('Miners Online')
    expect(CHART_TITLES.REALTIME_CONSUMPTION).toBe('Realtime Consumption')
    expect(CHART_TITLES.HASH_RATE_BY_MINER_TYPE).toBe('Hash Rate By Miner Type')
  })

  it('should have empty state description', () => {
    expect(CHART_EMPTY_DESCRIPTION).toBe('No data available at the moment')
  })
})

describe('MINER_STATUS_CHART_COLORS', () => {
  it("colours each status as the operations dashboard's charts do", () => {
    expect(MINER_STATUS_CHART_COLORS).toEqual({
      [MinerStatuses.MINING]: COLOR.STRONG_GREEN,
      [MinerStatuses.ERROR]: COLOR.RED,
      [MinerStatuses.OFFLINE]: COLOR.WHITE,
      [MinerStatuses.SLEEPING]: COLOR.SLEEP_BLUE,
      [MinerStatuses.MAINTENANCE]: COLOR.ORANGE_WARNING,
      [MinerStatuses.NOT_MINING]: COLOR.GREY_IDLE,
      [MinerStatuses.ALERT]: COLOR.YELLOW,
    })
  })

  it('colours every status', () => {
    expect(Object.keys(MINER_STATUS_CHART_COLORS).sort()).toEqual(
      Object.values(MinerStatuses).sort(),
    )
  })

  it('gives every status its own colour', () => {
    const colors = Object.values(MINER_STATUS_CHART_COLORS)
    expect(new Set(colors).size).toBe(colors.length)
  })
})
