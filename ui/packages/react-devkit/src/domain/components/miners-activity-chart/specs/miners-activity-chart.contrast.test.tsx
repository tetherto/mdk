import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  MINERS_ACTIVITY_TILE_TINT,
  MinersActivityTileColors,
  MinersActivityTileTints,
} from '../miners-activity-chart.const'

/**
 * WCAG 2.1 minimum for text below 18.66px bold / 24px regular. Tile labels are
 * 10px, and 9px under 475px, so this is the applicable threshold, not the 3:1
 * allowed for large text.
 */
const AA_MIN_RATIO = 4.5

/**
 * Statuses the site overview design paints below AA: grey, red and blue text on
 * their own 20% tint measure 3.26, 4.12 and 4.13. They follow the design, which
 * is the authority for these tiles, and are listed here so the shortfall stays
 * visible; they still must clear the 3:1 large-text / non-text floor.
 */
const DESIGN_BELOW_AA = new Set(['offline', 'error', 'sleep'])
const FLOOR_RATIO = 3

/** `--mdk-color-surface` (#0f0f0f), the card surface every tile is painted on. */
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

const tintOf = (status: string): number =>
  MinersActivityTileTints[status as keyof typeof MinersActivityTileTints] ??
  MINERS_ACTIVITY_TILE_TINT

const ratioOf = (status: string, color: string): number => {
  const label = channelsOf(color)
  return contrastRatio(label, composite(label, CARD_BACKGROUND, tintOf(status)))
}

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

const STYLESHEET = read('../miners-activity-chart.scss')
const TOKENS = read('../../../../primitives/styles/_colors.scss')

/** The value a `name: value;` declaration gives `name` in `source`. */
const declaredIn = (source: string, name: string): string => {
  const start = source.indexOf(`${name}:`)
  if (start === -1) throw new Error(`No ${name} declaration`)
  return source.slice(start + name.length + 1, source.indexOf(';', start)).trim()
}

/** The colour a tile declaration resolves to: a Sass value, or a token holding a triple or a hex. */
const resolveColor = (declared: string): number[] => {
  const sassName = /#\{(\$[\w-]+)\}/.exec(declared)
  if (sassName !== null) return channelsOf(declaredIn(STYLESHEET, sassName[1] as string))
  const token = /var\((--[\w-]+)\)/.exec(declared)
  if (token === null) throw new Error(`Unreadable tile colour: ${declared}`)
  const value = declaredIn(TOKENS, token[1] as string)
  return channelsOf(value.startsWith('#') ? value : `rgb(${value})`)
}

const percentOf = (sassName: string): number =>
  Number.parseFloat(declaredIn(STYLESHEET, sassName)) / 100

type TileRule = { color: number[]; tint: number }

/** Every status modifier of the tile stylesheet, with the colour and tint it sets. */
const tileRules = (): Record<string, TileRule> => {
  const rules: Record<string, TileRule> = {}
  const blocks = STYLESHEET.matchAll(
    /((?:&--[a-z]+,?\s*)+)\{\s*--mdk-miners-activity-tile-color:\s*([^;]+);(?:\s*--mdk-miners-activity-tile-tint:\s*#\{(\$[\w-]+)\};)?/g,
  )
  for (const [, selectors, color, tintName] of blocks) {
    const rule = {
      color: resolveColor(color as string),
      tint: percentOf(tintName ?? '$_tile-tint'),
    }
    for (const [, status] of (selectors as string).matchAll(/&--([a-z]+)/g)) {
      rules[status as string] = rule
    }
  }
  return rules
}

describe('MinersActivityChart tile palette', () => {
  // The tiles are painted by the stylesheet; the contrast checks below read
  // `MinersActivityTileColors`. This holds the two together, so a colour or a
  // tint changed in the stylesheet alone fails here instead of passing unseen.
  it('is the palette the stylesheet paints', () => {
    const mirrored = Object.fromEntries(
      Object.entries(MinersActivityTileColors).map(([status, color]) => [
        status,
        { color: channelsOf(color), tint: tintOf(status) },
      ]),
    )

    expect(tileRules()).toEqual(mirrored)
  })
})

describe('MinersActivityChart tile label contrast', () => {
  it('paints every status label legibly on its own tint', () => {
    const failures = Object.entries(MinersActivityTileColors)
      .map(([status, color]) => ({
        status,
        color,
        ratio: Number(ratioOf(status, color).toFixed(2)),
      }))
      .filter(({ status, ratio }) =>
        DESIGN_BELOW_AA.has(status) ? ratio < FLOOR_RATIO : ratio < AA_MIN_RATIO,
      )

    // Asserting the ratio rather than the hex: a future palette change that
    // darkens a tile still fails here.
    expect(failures).toEqual([])
  })

  it('gives the high-power label real headroom, not a hairline pass', () => {
    expect(ratioOf('high', MinersActivityTileColors.high)).toBeGreaterThan(5.5)
  })
})
