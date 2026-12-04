/**
 * Runnable example for HeatScaleLegend: the scale a heatmap grid is painted
 * from, read off the same container the grid shows.
 */
import { HeatScaleLegend, heatScaleOf } from '@tetherto/mdk-react-devkit'
import { exampleLayout } from '../container-fixtures.example'

const METRIC = 'inletTempC'

export const HeatScaleLegendExample = () => (
  <HeatScaleLegend metric={METRIC} scale={heatScaleOf(exampleLayout.racks, METRIC)} />
)
