/**
 * Runnable example for SocketLegend.
 */
import { SocketLegend, socketStateCountsOf } from '@tetherto/mdk-react-devkit'
import { exampleRack } from '../container-fixtures.example'

export const SocketLegendExample = () => (
  <SocketLegend
    stateCounts={socketStateCountsOf([exampleRack])}
    caption="Sockets show the miner's hash rate in TH/s."
  />
)
