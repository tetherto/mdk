import { describe, expect, it } from 'vitest'
import {
  formatCount,
  formatEfficiency,
  formatHashratePhs,
  formatHashrateThs,
  formatPercent,
  formatPowerKw,
  formatPowerMw,
  formatPowerW,
  formatTemperatureC,
  roundTo,
  thsToPhs,
  toEfficiencyWPerThs,
  wToKw,
  wToMw,
} from '../device-utils'

describe('unit conversions', () => {
  it('converts to the display units', () => {
    expect(thsToPhs(2_000)).toBe(2)
    expect(wToKw(60_000)).toBe(60)
    expect(wToMw(2_500_000)).toBe(2.5)
  })
})

describe('toEfficiencyWPerThs', () => {
  it('is watts per TH/s', () => {
    expect(toEfficiencyWPerThs(3_000, 100)).toBe(30)
  })

  it('is undefined without hashrate, rather than dividing by zero', () => {
    expect(toEfficiencyWPerThs(3_000, 0)).toBeUndefined()
  })
})

describe('roundTo', () => {
  it('rounds to the decimals shown, so float noise compares equal', () => {
    expect(roundTo(0.1 + 0.2, 2)).toBe(0.3)
    expect(roundTo(2.345, 1)).toBe(2.3)
  })
})

describe('fixed-unit formatters', () => {
  it('pin one unit and one number of decimals, so a column compares down', () => {
    expect(formatPowerKw(1_234.6)).toBe('1,235 kW')
    expect(formatPowerMw(2.5)).toBe('2.500 MW')
    expect(formatPowerW(3_248)).toBe('3,248 W')
    expect(formatHashratePhs(2)).toBe('2.00 PH/s')
    expect(formatHashrateThs(101.839)).toBe('101.84 TH/s')
    expect(formatTemperatureC(34.75)).toBe('34.8 °C')
  })

  it('keeps a small value in its unit instead of rescaling it', () => {
    expect(formatHashratePhs(0.004)).toBe('0.00 PH/s')
  })
})

describe('formatEfficiency', () => {
  it('shows watts per terahash with the card unit by default', () => {
    expect(formatEfficiency(30)).toBe('30.00 W/TH')
  })

  it('takes another unit when the page shows one', () => {
    expect(formatEfficiency(30, 'W/TH/s')).toBe('30.00 W/TH/s')
  })

  it('shows the fallback when there is no hashrate to divide by', () => {
    expect(formatEfficiency(undefined)).toBe('-')
  })
})

describe('formatPercent', () => {
  it('is a whole percentage with no space before the sign', () => {
    expect(formatPercent(80)).toBe('80%')
    expect(formatPercent(72.6)).toBe('73%')
  })
})

describe('non-finite input', () => {
  it('falls back to a bare "-", never a half-formatted string', () => {
    expect(formatPowerKw(Number.NaN)).toBe('-')
    expect(formatHashratePhs(Number.POSITIVE_INFINITY)).toBe('-')
    // These two append to the formatted number, so without a guard of their
    // own they would read "-%" and "- miners".
    expect(formatPercent(Number.NaN)).toBe('-')
    expect(formatCount(Number.NaN, 'miner')).toBe('-')
  })

  it('normalises negative zero, so a rounded-down reading is not "-0 kW"', () => {
    expect(formatPowerKw(-0)).toBe('0 kW')
  })
})

describe('formatCount', () => {
  it('is singular for exactly one', () => {
    expect(formatCount(1, 'container')).toBe('1 container')
    expect(formatCount(4, 'container')).toBe('4 containers')
    expect(formatCount(0, 'container')).toBe('0 containers')
  })

  it('takes an irregular plural', () => {
    expect(formatCount(2, 'rack', 'racks')).toBe('2 racks')
  })
})
