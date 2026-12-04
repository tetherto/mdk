import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { HEAT_RAMP, heatScaleOf } from '../../../utils/container-heat'
import { createMiner, layoutOf } from '../../../utils/specs/container-fixtures'
import { HeatScaleLegend } from '../heat-scale-legend'

const layout = layoutOf([
  createMiner({ id: 'a', inletTempC: 20 }),
  createMiner({ id: 'b', inletTempC: 30 }),
  createMiner({ id: 'c', inletTempC: 40 }),
])

describe('HeatScaleLegend', () => {
  it('names what the grid is coloured by', () => {
    render(<HeatScaleLegend metric="inletTempC" scale={heatScaleOf(layout.racks, 'inletTempC')} />)

    expect(screen.getByText('Inlet temperature')).toBeInTheDocument()
  })

  it("reads the container's own coolest, median and hottest", () => {
    render(<HeatScaleLegend metric="inletTempC" scale={heatScaleOf(layout.racks, 'inletTempC')} />)

    expect(screen.getByText(/20.*coolest/i)).toBeInTheDocument()
    expect(screen.getByText(/30.*median/i)).toBeInTheDocument()
    expect(screen.getByText(/40.*hottest/i)).toBeInTheDocument()
  })

  it('keeps the keys a ramp cannot carry', () => {
    // A socket with no reading and a socket with no miner are not points on
    // the scale, so the ramp alone cannot explain either colour.
    render(<HeatScaleLegend metric="inletTempC" scale={heatScaleOf(layout.racks, 'inletTempC')} />)

    expect(screen.getByText('No metric')).toBeInTheDocument()
    expect(screen.getByText('Vacant')).toBeInTheDocument()
  })

  it('shows no readings rather than inventing them on a silent container', () => {
    const silent = layoutOf([createMiner({ id: 'a', inletTempC: null })])

    render(<HeatScaleLegend metric="inletTempC" scale={heatScaleOf(silent.racks, 'inletTempC')} />)

    expect(screen.queryByText(/median/i)).not.toBeInTheDocument()
    // The scale itself stays on screen, so the legend does not jump as a
    // container goes quiet and comes back.
    expect(screen.getByLabelText('Colour scale')).toBeInTheDocument()
  })
})

describe("the legend's ramp", () => {
  it('is the gradient the tiles are painted from', () => {
    // The bar is a gradient of three fixed endpoints, so the stylesheet holds
    // it rather than the component carrying an inline style. This is what
    // keeps the two in step: change the channels in `container-heat.ts` and
    // this fails, pointing at the stylesheet that still shows the old scale.
    const styles = readFileSync(
      join(import.meta.dirname, '../heat-scale-legend/styles.scss'),
      'utf8',
    )

    expect(styles).toContain(HEAT_RAMP)
  })
})
