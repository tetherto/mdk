import { ArcElement, Chart as ChartJS, Legend, Tooltip } from 'chart.js'
import { forwardRef } from 'react'
import type { ComponentProps, ComponentRef, ForwardRefExoticComponent, RefAttributes } from 'react'
import { Doughnut } from 'react-chartjs-2'
import { canvasLabel } from '../../utils/chart-options'

// Engine-bound leaf for DoughnutChart. Isolated in its own module so the
// chart.js + react-chartjs-2 runtime is code-split into a lazy chunk and only
// loaded when a doughnut chart actually renders (see `index.tsx`).
ChartJS.register(ArcElement, Tooltip, Legend)

export type DoughnutCanvasProps = Pick<ComponentProps<typeof Doughnut>, 'data' | 'options'> & {
  /** Names the canvas as an image for assistive technology (see `DoughnutChart`'s `ariaLabel`). */
  ariaLabel?: string
}

export const DoughnutCanvas: ForwardRefExoticComponent<
  DoughnutCanvasProps & RefAttributes<ComponentRef<typeof Doughnut>>
> = forwardRef<ComponentRef<typeof Doughnut>, DoughnutCanvasProps>(
  ({ ariaLabel, ...props }, ref) => <Doughnut ref={ref} {...props} {...canvasLabel(ariaLabel)} />,
)
DoughnutCanvas.displayName = 'DoughnutCanvas'

export default DoughnutCanvas
