import { render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it } from 'vitest'

import { Heatmap, HeatmapLegend } from '../index'

const data = [
  [{ value: 20 }, { value: 45 }],
  [{ value: 70 }, { value: null }],
]

describe('heatmap', () => {
  it('renders an accessible grid with one cell per matrix entry', () => {
    const { container } = render(<Heatmap data={data} ariaLabel="Temps" />)
    expect(screen.getByRole('img', { name: 'Temps' })).toBeInTheDocument()
    expect(container.querySelectorAll('.mdk-heatmap__cell')).toHaveLength(4)
  })

  it('renders values when showValues is on and leaves null cells empty', () => {
    render(<Heatmap data={data} showValues />)
    expect(screen.getByText('20')).toBeInTheDocument()
    expect(screen.getByText('70')).toBeInTheDocument()
    // The null cell renders no value text.
    expect(screen.queryByText('null')).not.toBeInTheDocument()
  })

  it('prefers a cell label over its numeric value', () => {
    render(<Heatmap data={[[{ value: 42, label: 'hot' }]]} showValues />)
    expect(screen.getByText('hot')).toBeInTheDocument()
    expect(screen.queryByText('42')).not.toBeInTheDocument()
  })

  it('colours cells from the gradient and null cells with the empty colour', () => {
    const { container } = render(<Heatmap data={data} emptyColor="#111111" />)
    const cells = container.querySelectorAll<HTMLElement>('.mdk-heatmap__cell')
    // Low value → first (cold) stop.
    expect(cells[0]?.style.backgroundColor).toBeTruthy()
    // Null cell → empty colour.
    expect(cells[3]?.style.backgroundColor).toBe('#111111')
  })

  it('uses renderCell to override cell content', () => {
    render(
      <Heatmap
        data={data}
        renderCell={(cell, ctx) => <span data-testid="custom">{`${ctx.row}:${cell.value}`}</span>}
      />,
    )
    expect(screen.getAllByTestId('custom')).toHaveLength(4)
    expect(screen.getByText('0:20')).toBeInTheDocument()
  })

  it('forwards ref to the root element', () => {
    const ref = createRef<HTMLDivElement>()
    render(<Heatmap ref={ref} data={data} />)
    expect(ref.current).toBeInstanceOf(HTMLElement)
    expect(ref.current).toHaveClass('mdk-heatmap')
  })
})

describe('HeatmapLegend variants', () => {
  it('still draws a single gradient bar by default', () => {
    const { container } = render(<HeatmapLegend min={20} max={85} unit="°C" />)

    // Regression guard: every existing caller passes no `variant`.
    expect(container.querySelector('.mdk-heatmap-legend__bar')).toBeInTheDocument()
    expect(container.querySelector('.mdk-heatmap-legend__steps')).not.toBeInTheDocument()
    expect(container.querySelector('.mdk-heatmap-legend')).toHaveClass(
      'mdk-heatmap-legend--gradient',
    )
    expect(screen.getByText('20 °C')).toBeInTheDocument()
    expect(screen.getByText('85 °C')).toBeInTheDocument()
  })

  it('draws discrete swatches when the scale is stepped', () => {
    const { container } = render(<HeatmapLegend variant="stepped" steps={5} min="38°" max="43°" />)

    expect(container.querySelectorAll('.mdk-heatmap-legend__step')).toHaveLength(5)
    expect(container.querySelector('.mdk-heatmap-legend__bar')).not.toBeInTheDocument()
  })

  it('keeps the swatches out of the accessibility tree: the labels already say it', () => {
    const { container } = render(<HeatmapLegend variant="stepped" min="38°" max="43°" />)

    expect(container.querySelector('.mdk-heatmap-legend__steps')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
  })

  it('falls back to one swatch per colour when no step count is given', () => {
    const { container } = render(
      <HeatmapLegend variant="stepped" colors={['#111', '#222', '#333']} min={0} max={9} />,
    )

    expect(container.querySelectorAll('.mdk-heatmap-legend__step')).toHaveLength(3)
  })

  it('samples the whole colour range, so fewer swatches never drop the hot end', () => {
    const colors = ['#0000ff', '#00ff00', '#ffff00', '#ff0000']
    const { container } = render(
      <HeatmapLegend variant="stepped" steps={2} colors={colors} min={0} max={9} />,
    )

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')].map(
      (el) => (el as HTMLElement).style.backgroundColor,
    )

    // Indexing by step would give blue and green and describe a different
    // scale than the heatmap it sits under.
    expect(swatches).toEqual(['#0000ff', '#ff0000'])
  })

  it('spans the ends when there are more swatches than colours', () => {
    const colors = ['#0000ff', '#00ff00', '#ff0000']
    const { container } = render(
      <HeatmapLegend variant="stepped" steps={5} colors={colors} min={0} max={9} />,
    )

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')].map(
      (el) => (el as HTMLElement).style.backgroundColor,
    )

    expect(swatches[0]).toBe('#0000ff')
    expect(swatches.at(-1)).toBe('#ff0000')
  })

  it('gives every swatch its own colour, so no two steps look like one', () => {
    // Five steps over the four default stops. Snapping each to the nearest
    // stop repeats yellow, and the legend then shows a step the heatmap beside
    // it never paints.
    const { container } = render(<HeatmapLegend variant="stepped" steps={5} min={0} max={9} />)

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')].map(
      (el) => (el as HTMLElement).style.backgroundColor,
    )

    expect(swatches).toHaveLength(5)
    expect(new Set(swatches).size).toBe(5)
  })

  it('uses a palette sized to the steps exactly, without blending it', () => {
    const colors = ['#0000ff', '#00ff00', '#ffff00', '#ff8800', '#ff0000']
    const { container } = render(
      <HeatmapLegend variant="stepped" steps={5} colors={colors} min={0} max={9} />,
    )

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')].map(
      (el) => (el as HTMLElement).style.backgroundColor,
    )

    // One colour per step is the case a socket grid is in: each swatch has to
    // be the colour that bucket actually gets, not an interpolation near it.
    expect(swatches).toEqual(colors)
  })

  it('snaps an eight-digit hex palette rather than blending it to black', () => {
    // `#RRGGBBAA` is valid CSS and starts with `#`, but `hexToRgb` reads only
    // `#RGB` and `#RRGGBB` — so blending these would have made the middle
    // swatch black while the ends survived the clamp.
    const colors = ['#ff000080', '#0000ff80']
    const { container } = render(
      <HeatmapLegend variant="stepped" steps={3} colors={colors} min={0} max={9} />,
    )

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')].map(
      (el) => (el as HTMLElement).style.backgroundColor,
    )

    // Snapped to the nearest stop: every swatch is one of the two given, and
    // none is the parser's black.
    expect(swatches).toEqual([colors[0], colors[1], colors[1]])
  })

  it('snaps rather than blends a palette whose channels it cannot read', () => {
    // `var()` and named colours have no channels to interpolate, and blending
    // them would hand back black for every swatch between the ends. Picking the
    // nearest stop at least shows a colour from the palette the caller gave.
    const colors = ['rgb(var(--mdk-color-sleep-blue))', 'rgb(var(--mdk-color-error))']
    const { container } = render(
      <HeatmapLegend variant="stepped" steps={3} colors={colors} min={0} max={9} />,
    )

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')].map((el) =>
      (el as HTMLElement).getAttribute('style'),
    )

    expect(swatches).toHaveLength(3)
    expect(swatches.every((style) => style?.includes('--mdk-color-'))).toBe(true)
    expect(swatches.some((style) => style?.includes('#000'))).toBe(false)
  })

  it('does not divide by zero with a single swatch', () => {
    const { container } = render(
      <HeatmapLegend variant="stepped" steps={1} colors={['#0000ff', '#ff0000']} min={0} max={9} />,
    )

    const swatches = [...container.querySelectorAll('.mdk-heatmap-legend__step')]
    expect(swatches).toHaveLength(1)
    expect((swatches[0] as HTMLElement).style.backgroundColor).toBe('#0000ff')
  })

  it('shows a mid-scale label between the ends when one means something', () => {
    render(<HeatmapLegend variant="stepped" min="38°" midLabel="41° median" max="43°" />)

    expect(screen.getByText('41° median')).toBeInTheDocument()
  })

  it('omits the mid label when there is none, rather than leaving a gap', () => {
    const { container } = render(<HeatmapLegend variant="stepped" min="38°" max="43°" />)

    expect(container.querySelector('.mdk-heatmap-legend__mid')).not.toBeInTheDocument()
  })
})
