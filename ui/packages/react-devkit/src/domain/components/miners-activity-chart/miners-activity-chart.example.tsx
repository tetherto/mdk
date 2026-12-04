import { MinersActivityChart } from '@tetherto/mdk-react-devkit'

export const MinersActivityChartExample = () => (
  <div className="mdk-example-row">
    <MinersActivityChart
      data={{ offline: 4, error: 2, sleep: 1, low: 10, normal: 120, high: 8, disconnected: 3 }}
      large={false}
      isLoading={false}
      isError={false}
      error={null}
      showLabel={true}
      isDemoMode={true}
    />
  </div>
)
