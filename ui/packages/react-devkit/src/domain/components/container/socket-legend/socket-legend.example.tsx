/**
 * Runnable example for SocketLegend. `stateLabels` renames a key for a site
 * that words a state its own way; the keys it leaves out keep their labels.
 */
import { SocketLegend, socketStateCountsOf } from '@tetherto/mdk-react-devkit'
import { exampleRack } from '../container-fixtures.example'

export const SocketLegendExample = () => (
  <SocketLegend
    stateCounts={socketStateCountsOf([exampleRack])}
    stateLabels={{ sleep: 'Sleeping' }}
    caption="Sockets show the miner's hash rate in TH/s."
  />
)
