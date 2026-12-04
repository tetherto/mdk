import { EmptyState, ErrorCard, Loader } from '@tetherto/mdk-react-devkit'

import type { HottestView } from '../hooks/use-hottest'

export const HottestTable = ({ view }: { view: HottestView }) => {
  switch (view.status) {
    case 'loading':
      return <Loader />
    case 'error':
      return <ErrorCard title="Could not load the hottest miners" error={view.message} />
    case 'ready':
      if (view.rows.length === 0) return <EmptyState description="No miner is reporting a temperature." size="sm" />
      return (
        <table className="thermal-table">
          <thead>
            <tr><th>Miner</th><th>Temperature (°C)</th></tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <tr key={row.deviceId}><td>{row.deviceId}</td><td>{row.temperatureC.toFixed(1)}</td></tr>
            ))}
          </tbody>
        </table>
      )
  }
}
