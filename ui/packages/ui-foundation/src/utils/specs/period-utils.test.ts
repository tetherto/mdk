import { describe, expect, it } from 'vitest'

import {
  allowedGranularities,
  granularityDisabledReason,
  periodRange,
  periodSearchParams,
  presetGranularity,
  shiftDay,
  zonedDayOf,
  zonedDayStart,
} from '../period-utils'

const DAY = 86_400_000

describe('shiftDay', () => {
  it('moves a day by whole calendar days, across months, years and leap days', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftDay('2024-03-01', -1)).toBe('2024-02-29')
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDay('2026-10-23', 0)).toBe('2026-10-23')
  })
})

describe('zonedDayStart / zonedDayOf', () => {
  it("gives the instant of a day's local midnight", () => {
    expect(zonedDayStart('2026-03-01', 'UTC')).toBe(Date.UTC(2026, 2, 1))
    expect(zonedDayStart('2026-03-01', 'Europe/Paris')).toBe(Date.UTC(2026, 1, 28, 23))
    expect(zonedDayStart('2026-03-01', 'America/New_York')).toBe(Date.UTC(2026, 2, 1, 5))
  })

  it('follows daylight saving time', () => {
    // Paris moves to UTC+2 on 2026-03-29.
    expect(zonedDayStart('2026-03-30', 'Europe/Paris')).toBe(Date.UTC(2026, 2, 29, 22))
  })

  it('names the local day an instant falls on', () => {
    expect(zonedDayOf(Date.UTC(2026, 1, 28, 23, 30), 'Europe/Paris')).toBe('2026-03-01')
    expect(zonedDayOf(Date.UTC(2026, 1, 28, 23, 30), 'UTC')).toBe('2026-02-28')
  })
})

describe('periodRange', () => {
  const now = Date.UTC(2026, 9, 23, 12, 30, 15)
  const endOfMinute = Date.UTC(2026, 9, 23, 12, 31)

  it('ends a rolling preset at now, rounded up to the minute', () => {
    expect(periodRange({ preset: '24h', granularity: 'hour' }, 'UTC', now)).toEqual({
      start: endOfMinute - DAY,
      end: endOfMinute,
    })
    expect(periodRange({ preset: '30d', granularity: 'day' }, 'UTC', now).end).toBe(endOfMinute)
  })

  it('starts a preset counted in days at midnight of its first whole day, today included', () => {
    const start = (preset: '7d' | '30d' | '90d' | '12m', timezone = 'UTC') =>
      periodRange({ preset, granularity: 'day' }, timezone, now).start
    // Last 7 days on Oct 23 is Oct 17 to 23
    expect(start('7d')).toBe(Date.UTC(2026, 9, 17))
    expect(start('30d')).toBe(Date.UTC(2026, 8, 24))
    expect(start('90d')).toBe(Date.UTC(2026, 6, 26))
    expect(start('12m')).toBe(Date.UTC(2025, 9, 24))
    // Midnight in the site's timezone, not UTC
    expect(start('7d', 'Europe/Paris')).toBe(Date.UTC(2026, 9, 16, 22))
  })

  it('starts year to date at local January 1', () => {
    expect(periodRange({ preset: 'ytd', granularity: 'month' }, 'Europe/Paris', now).start).toBe(
      Date.UTC(2025, 11, 31, 23),
    )
  })

  it('covers a custom range through the end of its last day', () => {
    expect(
      periodRange(
        { preset: 'custom', from: '2026-10-01', to: '2026-10-07', granularity: 'day' },
        'UTC',
        now,
      ),
    ).toEqual({ start: Date.UTC(2026, 9, 1), end: Date.UTC(2026, 9, 8) })
  })

  it('reads a custom range given the wrong way round', () => {
    expect(
      periodRange(
        { preset: 'custom', from: '2026-10-07', to: '2026-10-01', granularity: 'day' },
        'UTC',
        now,
      ),
    ).toEqual({ start: Date.UTC(2026, 9, 1), end: Date.UTC(2026, 9, 8) })
  })

  it('defaults a custom range with no days to the last 30 days', () => {
    const { start, end } = periodRange({ preset: 'custom', granularity: 'day' }, 'UTC', now)
    // Sep 24 to Oct 23: the same 30 days as the 30d preset
    expect(start).toBe(Date.UTC(2026, 8, 24))
    expect(end).toBe(Date.UTC(2026, 9, 24))
  })
})

describe('periodSearchParams', () => {
  it('writes a period query as the search params a report route reads', () => {
    const start = Date.UTC(2026, 9, 1)
    const end = Date.UTC(2026, 10, 1)
    const params = periodSearchParams({ start, end, granularity: 'day' })
    expect(params.toString()).toBe(`start=${start}&end=${end}&granularity=day`)
  })
})

describe('allowedGranularities', () => {
  it('fits the buckets to the range', () => {
    expect(allowedGranularities(DAY)).toEqual(['hour', 'day'])
    expect(allowedGranularities(14 * DAY)).toEqual(['hour', 'day', 'week'])
    expect(allowedGranularities(60 * DAY)).toEqual(['day', 'week', 'month'])
    expect(allowedGranularities(4 * 366 * DAY)).toEqual(['week', 'month'])
  })
})

describe('granularityDisabledReason', () => {
  it('says which limit a granularity misses', () => {
    expect(granularityDisabledReason('hour', 32 * DAY)).toBe(
      'Hourly buckets need a period of 31 days or less',
    )
    expect(granularityDisabledReason('day', 4 * 366 * DAY)).toBe(
      'Daily buckets need a period of 3 years or less',
    )
    expect(granularityDisabledReason('week', 7 * DAY)).toBe(
      'Weekly buckets need a period of 14 days or more',
    )
    expect(granularityDisabledReason('month', 30 * DAY)).toBe(
      'Monthly buckets need a period of 60 days or more',
    )
  })

  it('is undefined for every allowed granularity', () => {
    for (const ms of [DAY, 14 * DAY, 31 * DAY, 60 * DAY, 4 * 366 * DAY]) {
      for (const g of allowedGranularities(ms)) {
        expect(granularityDisabledReason(g, ms)).toBeUndefined()
      }
    }
  })
})

describe('presetGranularity', () => {
  it('opens each preset with its own buckets', () => {
    expect(presetGranularity('24h')).toBe('hour')
    expect(presetGranularity('90d')).toBe('week')
    expect(presetGranularity('ytd')).toBe('month')
  })
})
