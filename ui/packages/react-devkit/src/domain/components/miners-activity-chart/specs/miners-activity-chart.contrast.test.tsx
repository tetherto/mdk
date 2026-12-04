import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { MinersActivityTileColors } from '../miners-activity-chart.const'
import { MinersActivityChart } from '../miners-activity-chart'

/**
 * WCAG 2.1 minimum for text below 18.66px bold / 24px regular. Tile labels are
 * 11px, and 9px under 475px, so this is the applicable threshold — not the 3:1
 * allowed for large text.
 */
const AA_MIN_RATIO = 4.5

/** `--card: 0 0% 6%`, the surface every tile is painted on. */
const CARD_BACKGROUND = [15, 15, 15]

const channelsOf = (color: string): number[] => {
  const rgba = /rgba?\(([^)]+)\)/.exec(color)
  if (rgba !== null) {
    return (rgba[1] as string)
      .split(',')
      .slice(0, 3)
      .map((part) => Number(part.trim()))
  }
  const hex = color.replace('#', '')
  return [0, 2, 4].map((index) => Number.parseInt(hex.slice(index, index + 2), 16))
}

const alphaOf = (color: string): number => {
  const parts = /rgba\(([^)]+)\)/.exec(color)
  if (parts === null) throw new Error(`expected an rgba() tint, got ${color}`)
  return Number((parts[1] as string).split(',')[3]?.trim())
}

const relativeLuminance = (channels: number[]): number => {
  const [r, g, b] = channels.map((channel) => {
    const sRgb = channel / 255
    return sRgb <= 0.03928 ? sRgb / 12.92 : ((sRgb + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrastRatio = (a: number[], b: number[]): number => {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ]
  return (light + 0.05) / (dark + 0.05)
}

const composite = (fg: number[], bg: number[], alpha: number): number[] =>
  fg.map((channel, index) => Math.round(channel * alpha + (bg[index] as number) * (1 - alpha)))

const renderTiles = () =>
  render(
    <MinersActivityChart
      variant="tiles"
      showLabel
      data={{ offline: 2, error: 1, sleep: 1, low: 4, normal: 70, high: 2, disconnected: 0 }}
    />,
  )

describe('MinersActivityChart tile label contrast', () => {
  it('paints every status label legibly on its own tint', () => {
    // The tint alpha is read off a real tile rather than restated here, so the
    // threshold is checked against what the component actually renders.
    const { container } = renderTiles()
    const tile = container.querySelector<HTMLElement>('.mdk-miners-activity-chart__tile')
    expect(tile).not.toBeNull()
    const alpha = alphaOf((tile as HTMLElement).style.backgroundColor)

    const failures = Object.entries(MinersActivityTileColors)
      .map(([status, color]) => {
        const label = channelsOf(color)
        const ratio = contrastRatio(label, composite(label, CARD_BACKGROUND, alpha))
        return { status, color, ratio: Number(ratio.toFixed(2)) }
      })
      .filter(({ ratio }) => ratio < AA_MIN_RATIO)

    // Asserting the ratio rather than the hex: a future palette change that
    // happens to keep #A78BFA elsewhere but darkens a tile still fails here.
    expect(failures).toEqual([])
  })

  it('gives the high-power label real headroom, not a hairline pass', () => {
    // #8B5CF6 sat at 4.06 and failed; it is also the purple Indicator, which
    // paints the same text-on-tint pattern, so the token moved rather than
    // this one mapping.
    const { container } = renderTiles()
    const tile = container.querySelector<HTMLElement>('.mdk-miners-activity-chart__tile')
    const alpha = alphaOf((tile as HTMLElement).style.backgroundColor)

    const high = channelsOf(MinersActivityTileColors.high)
    expect(contrastRatio(high, composite(high, CARD_BACKGROUND, alpha))).toBeGreaterThan(5.5)
  })
})
