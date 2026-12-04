import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HEATMAP_METRIC,
  HEAT_INK_RGB,
  HEAT_RAMP,
  heatColorOf,
  heatScaleOf,
  heatTicksOf,
  NO_METRIC,
  socketHeatOf,
} from '../container-heat'
import { createMiner, rackOf } from './container-fixtures'

const scaleOf = (...inlets: number[]) =>
  heatScaleOf([rackOf(inlets.map((inletTempC) => createMiner({ inletTempC })))], 'inletTempC')

describe('heatScaleOf', () => {
  it('spans the readings of the working miners only', () => {
    const racks = [
      rackOf([
        createMiner({ inletTempC: 28 }),
        createMiner({ inletTempC: 32 }),
        createMiner({ inletTempC: 36 }),
        // Offline, sleeping and erroring miners read zero or stale; one of
        // them would drag the low end down and push the rest to the hot end.
        createMiner({ status: 'offline', inletTempC: 0 }),
        createMiner({ status: 'sleep', inletTempC: 5 }),
        null,
      ]),
    ]

    expect(heatScaleOf(racks, 'inletTempC')).toEqual({ low: 28, median: 32, high: 36 })
  })

  it('takes the mean of the middle two for an even count', () => {
    expect(scaleOf(10, 20, 30, 40)?.median).toBe(25)
  })

  it('is undefined when nothing reports', () => {
    expect(heatScaleOf([rackOf([createMiner({ status: 'offline' }), null])], 'inletTempC')).toBe(
      undefined,
    )
  })

  it('ignores a non-finite reading instead of letting it void the whole scale', () => {
    // `ContainerMiner` is structural, so a half-parsed response can carry a
    // NaN. One in the set would make every end NaN and strip the colour off
    // the entire grid.
    expect(scaleOf(28, Number.NaN, 36)).toEqual({ low: 28, median: 32, high: 36 })
  })
})

describe('heatColorOf', () => {
  const scale = { low: 20, median: 30, high: 40 }

  it('puts the median at the middle of the ramp, whatever it is', () => {
    // The anchor is the median, not the midpoint between the ends: one miner
    // running away must not push every other socket into one colour.
    const lopsided = { low: 20, median: 21, high: 90 }

    expect(heatColorOf(21, lopsided)).toEqual(heatColorOf(30, scale))
  })

  it('reads cool at the low end and hot at the high end', () => {
    expect(heatColorOf(20, scale)).toMatchObject({ fill: '#3b82f6' })
    expect(heatColorOf(40, scale)).toMatchObject({ fill: '#f7931a' })
  })

  it('picks the ink that keeps a value legible on its own fill', () => {
    // The point of carrying `ink` at all: the hot end is light enough that
    // light text on it would be unreadable, the cool end is not.
    expect(heatColorOf(40, scale)).toMatchObject({ ink: 'dark' })
    expect(heatColorOf(30, scale)).toMatchObject({ ink: 'light' })
  })

  it('meets AA everywhere along the ramp, not just at its ends', () => {
    // A tile label is 10px, so 4.5:1 applies. The first cut picked the ink by
    // a luminance threshold, which left light text on the coolest blue at
    // about 3.3:1 — a reading an operator could not read.
    const linear = (channel: number) => {
      const c = channel / 255
      return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const luminance = ([r, g, b]: readonly number[]) =>
      0.2126 * linear(r ?? 0) + 0.7152 * linear(g ?? 0) + 0.0722 * linear(b ?? 0)
    const ratio = (a: readonly number[], b: readonly number[]) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
      return (hi + 0.05) / (lo + 0.05)
    }
    const channels = (hex: string) =>
      [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))

    const worst = Array.from({ length: 101 }, (_, step) => {
      const colour = heatColorOf(20 + step * 0.2, scale)
      if (colour === 'none') throw new Error('a reading on the scale must have a colour')
      return ratio(channels(colour.fill), HEAT_INK_RGB[colour.ink])
    }).reduce((low, next) => Math.min(low, next))

    expect(worst).toBeGreaterThanOrEqual(4.5)
  })

  it('never leaves the ramp, whatever the reading', () => {
    // A reading outside the scale — a miner that changed between the scale
    // being taken and the tile being drawn — clamps rather than extrapolating
    // into a colour the legend does not show.
    expect(heatColorOf(-100, scale)).toEqual(heatColorOf(20, scale))
    expect(heatColorOf(1000, scale)).toEqual(heatColorOf(40, scale))
  })
})

describe('HEAT_RAMP', () => {
  it('is a gradient the legend can paint, through the same three colours', () => {
    expect(HEAT_RAMP).toBe('linear-gradient(to right, #3b82f6, #3a3531 50%, #f7931a)')
  })
})

describe('socketHeatOf', () => {
  const scale = { low: 20, median: 30, high: 40 }

  it("colours a reporting miner and labels it in the metric's own short form", () => {
    const heat = socketHeatOf(createMiner({ inletTempC: 30 }), 'inletTempC', scale)

    expect(heat.label).toBe('30°')
    expect(heat.color).not.toBe('none')
  })

  it('shows no metric for a miner that is not reporting', () => {
    const heat = socketHeatOf(createMiner({ status: 'offline' }), 'inletTempC', scale)

    expect(heat).toEqual({ color: 'none', label: NO_METRIC })
  })

  it('shows no metric when there is no scale at all', () => {
    expect(socketHeatOf(createMiner(), DEFAULT_HEATMAP_METRIC, undefined)).toEqual({
      color: 'none',
      label: NO_METRIC,
    })
  })

  it('shows no metric rather than a colour for an unusable reading', () => {
    expect(socketHeatOf(createMiner({ inletTempC: Number.NaN }), 'inletTempC', scale)).toEqual({
      color: 'none',
      label: NO_METRIC,
    })
  })
})

describe('heatTicksOf', () => {
  it("names the ends in the metric's own vocabulary", () => {
    expect(heatTicksOf('inletTempC', { low: 38, median: 41, high: 43 })).toEqual({
      low: '38° coolest',
      median: '41° median',
      high: '43° hottest',
    })
  })

  it('calls an amount lowest and highest, not coolest and hottest', () => {
    expect(heatTicksOf('hashrateThs', { low: 90, median: 95, high: 101 })?.low).toBe('90 lowest')
  })

  it('has nothing to label when no miner reports', () => {
    expect(heatTicksOf('inletTempC', undefined)).toBe(undefined)
  })
})
