/**
 * Runnable example for Progress.
 */
import { Progress } from '@tetherto/mdk-react-devkit'

export const ProgressExample = () => (
  <div className="mdk-example-col">
    <Progress value={65} aria-label="Firmware update" />
    <Progress value={30} size="thin" aria-label="Sync" />
    <Progress value={12} max={40} aria-label="Miners rebooted" />
    <Progress value={null} aria-label="Loading" />
  </div>
)
