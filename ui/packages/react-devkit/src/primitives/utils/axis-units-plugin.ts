import type { Chart, LayoutItem, Plugin } from 'chart.js'
import { layouts } from 'chart.js'

import { CHART_COLORS } from '../constants/colors'
import type { AxisUnitsOptions } from './chart-options'

// Imported only by the lazy chart canvases: `layouts` is chart.js runtime, which must stay out of
// a consumer's initial bundle.

/** Size of the unit text, in px */
const AXIS_UNITS_FONT_SIZE = 12
/**
 * Space between the unit text and the plot, in px. The top tick label is centered on the plot's
 * top edge, so half of it (about 7px) rises into this space; the rest keeps the unit clear of it.
 */
const AXIS_UNITS_GAP = 18
/** Height of the units row: the text at its top, the gap below it */
const AXIS_UNITS_ROW = AXIS_UNITS_FONT_SIZE + AXIS_UNITS_GAP

const axisUnitsOf = (chart: Chart): AxisUnitsOptions | undefined => {
  const units = (chart.options.plugins as Record<string, unknown> | undefined)?.axisUnits as
    AxisUnitsOptions | undefined
  return units?.left || units?.right ? units : undefined
}

/**
 * Chart.js plugin that writes each value axis's unit once, level, above the plot: the left
 * axis's at the top left, the right axis's at the top right. It takes a row of its own between
 * a top legend and the plot. Reads `options.plugins.axisUnits` ({@link AxisUnitsOptions}), which
 * `buildBarChartOptions` sets for `yUnitPlacement: 'top'`; takes no room without it.
 */
export const axisUnitsPlugin: Plugin<any> = {
  id: 'axisUnits',
  /* v8 ignore next 44 -- Chart.js layout and draw hooks; need a canvas, not available in unit tests */
  beforeInit(chart: Chart) {
    const box = {
      // Nearest the plot: higher weights (the legend's 1000, a title's 2000) sit further out
      position: 'top' as const,
      weight: 0,
      fullSize: true,
      // Read by the layout for stacking; the row stacks with nothing
      options: {},
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      isHorizontal: () => true,
      // Chart.js draws a box through the layers it lists, not by calling `draw` itself
      _layers: () => [{ z: 0, draw: () => box.draw() }],
      update(maxWidth: number) {
        box.width = maxWidth
        box.height = axisUnitsOf(chart) ? AXIS_UNITS_ROW : 0
      },
      draw() {
        const units = axisUnitsOf(chart)
        if (!units) return
        const { ctx, scales } = chart
        ctx.save()
        ctx.font = `${AXIS_UNITS_FONT_SIZE}px ${getComputedStyle(chart.canvas).fontFamily || 'sans-serif'}`
        ctx.fillStyle = CHART_COLORS.axisTicks
        ctx.textBaseline = 'top'
        const y = box.top
        if (units.left) {
          ctx.textAlign = 'left'
          ctx.fillText(units.left, scales.y?.left ?? box.left, y)
        }
        if (units.right) {
          ctx.textAlign = 'right'
          ctx.fillText(units.right, scales.y1?.right ?? box.right, y)
        }
        ctx.restore()
      },
    }
    layouts.addBox(chart, box as unknown as LayoutItem)
  },
}
