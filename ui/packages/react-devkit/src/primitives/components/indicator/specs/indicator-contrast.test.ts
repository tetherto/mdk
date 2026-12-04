import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * WCAG 2.1 minimum for text below 18.66px bold / 24px regular. An indicator's
 * label is ordinary body text, so this is the applicable threshold.
 */
const AA_MIN_RATIO = 4.5

/** `--card: 0 0% 6%`, the surface an indicator sits on. */
const CARD_BACKGROUND = [15, 15, 15]

/**
 * Variants known to fail, so a new one cannot slip in unnoticed. This is a
 * ratchet, not an exemption: the spec below also asserts the list is exactly
 * this, so fixing `slate` fails here until it is removed from the list.
 *
 * `slate` (`--mdk-color-grey-idle`, 3.64:1) predates the contrast work in this
 * PR and is a token shared with other components, so it is recorded rather
 * than changed here.
 */
const KNOWN_FAILURES = ['slate']

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

type Variant = { name: string; label: string; tint: string; alpha: number }

/** Every `&--name { background-color: rgba(var(--t), a); color: rgb(var(--t)); }` rule. */
const variantsOf = (stylesheet: string): Variant[] =>
  [
    ...stylesheet.matchAll(
      /&--([a-z]+)\s*\{\s*background-color:\s*rgba\(var\((--[\w-]+)\),\s*([\d.]+)\);\s*color:\s*rgb\(var\((--[\w-]+)\)\);/g,
    ),
  ].map(([, name, tint, alpha, label]) => ({
    name: name as string,
    label: label as string,
    tint: tint as string,
    alpha: Number(alpha),
  }))

const channelsOf = (token: string, colors: string): number[] => {
  const declared = new RegExp(`${token}:\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)\\s*;`).exec(colors)
  if (declared === null) throw new Error(`${token} is not declared as an RGB triplet`)
  return declared.slice(1, 4).map(Number)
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

const ratios = (): { name: string; ratio: number }[] => {
  const colors = read('../../../styles/_colors.scss')
  return variantsOf(read('../styles.scss')).map(({ name, label, tint, alpha }) => {
    const text = channelsOf(label, colors)
    const background = composite(channelsOf(tint, colors), CARD_BACKGROUND, alpha)
    return { name, ratio: Number(contrastRatio(text, background).toFixed(2)) }
  })
}

describe('Indicator label contrast', () => {
  it('reads every variant out of the stylesheet, so none is missed', () => {
    // The rules are the source. A variant added without a matching rule shape
    // would otherwise be silently skipped rather than checked.
    expect(
      ratios()
        .map(({ name }) => name)
        .sort(),
    ).toEqual(['amber', 'blue', 'gray', 'green', 'purple', 'red', 'slate', 'yellow'])
  })

  it('paints every label legibly on its own tint', () => {
    const failures = ratios()
      .filter(({ ratio }) => ratio < AA_MIN_RATIO)
      .map(({ name }) => name)

    expect(failures).toEqual(KNOWN_FAILURES)
  })

  it('keeps the high-power purple above the threshold here too', () => {
    // The token is read as text by both the Indicator and the
    // MinersActivityChart tiles; each guards it, so neither can regress alone.
    const purple = ratios().find(({ name }) => name === 'purple')

    expect(purple?.ratio).toBeGreaterThan(5.5)
  })
})
