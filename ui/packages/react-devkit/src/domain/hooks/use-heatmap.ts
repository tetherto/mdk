import { useState } from 'react'
import type { SocketFace } from '../components/container/socket-grid'
import type { HeatmapMetric, HeatScale } from '../utils/container-heat'
import { DEFAULT_HEATMAP_METRIC, heatScaleOf, socketHeatOf } from '../utils/container-heat'
import type { ContainerMiner, LayoutSocket, LayoutView } from '../utils/container-layout'

/**
 * Named apart from the devkit's existing `Heatmap`, which is a different
 * thing entirely — this is one container's grid state, not that.
 */
export type HeatmapState<TMiner extends ContainerMiner = ContainerMiner> = {
  /** Which reading the grid is coloured by. */
  metric: HeatmapMetric
  onMetricChange: (metric: HeatmapMetric) => void
  /** The container's spread for that metric; `undefined` while nothing reports. */
  scale: HeatScale
  /** Each socket's colour and value, ready to hand to `SocketGrid` or `Workbench`. */
  faceOf: (socket: LayoutSocket<TMiner>) => SocketFace | undefined
}

/**
 * The heatmap's metric and the colour scale its readings fall on.
 *
 * The scale is recomputed from the container on every render rather than
 * stored, so it follows a refetch — a scale held in state would keep colouring
 * new readings against an old spread.
 *
 * An empty socket gets no face at all. `socketHeatOf` would answer "no metric"
 * for it, which is true of a miner that has not reported but not of a socket
 * that holds no miner — and the legend lists those as two separate keys.
 *
 * @category data-display
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const useHeatmap = <TMiner extends ContainerMiner>(
  layout: LayoutView<TMiner>,
): HeatmapState<TMiner> => {
  const [metric, setMetric] = useState<HeatmapMetric>(DEFAULT_HEATMAP_METRIC)
  const scale = heatScaleOf(layout.racks, metric)

  return {
    metric,
    onMetricChange: setMetric,
    scale,
    faceOf: ({ miner }) => {
      if (miner === null) return undefined
      const heat = socketHeatOf(miner, metric, scale)
      return { lines: [heat.label], heat: heat.color }
    },
  }
}
