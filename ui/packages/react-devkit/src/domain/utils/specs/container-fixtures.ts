import type { ContainerMiner, LayoutRack, LayoutView } from '../container-layout'
import { socketStateCountsOf, socketStateOf } from '../container-layout'

/**
 * A miner carrying fields beyond `ContainerMiner`, as a consumer's own contract
 * type does. Keeping the extras here is the point: it proves the container
 * utilities stay structural and never narrow what they are handed.
 */
export type TestMiner = ContainerMiner & {
  containerId: string
  rackId: string
  supportedPowerModes: string[]
  frequencyMhz: number
  uptimeS: number
  lastUpdate: number
}

export const createMiner = (overrides: Partial<TestMiner> = {}): TestMiner => ({
  id: 'miner-1',
  serial: 'WM1101',
  ip: '10.1.1.21',
  containerId: 'container-1',
  rackId: 'container-1-rack-1',
  position: '1-1-1',
  status: 'normal',
  powerMode: 'normal',
  powerPct: 100,
  supportedPowerModes: ['normal'],
  hashrateThs: 100,
  powerW: 3_250,
  frequencyMhz: 600,
  inletTempC: 30,
  chipTempC: 80,
  envTempC: 28,
  uptimeS: 1,
  lastUpdate: 0,
  ...overrides,
})

/**
 * One rack of the given miners, positioned `1-1-1`, `1-1-2`, … unless a miner
 * carries its own position (null is an empty socket). The PDU reports every
 * socket, so `power` is set: a fixture that left it out would exercise the
 * `unknown` path everywhere by accident.
 */
export const rackOf = (
  miners: (TestMiner | null)[],
  rack: { id?: string; name?: string } = {},
): LayoutRack<TestMiner> => ({
  id: rack.id ?? 'c1-r1',
  name: rack.name ?? 'Rack 1',
  sockets: miners.map((miner, index) => {
    const position = miner?.position ?? `1-1-${index + 1}`
    return {
      position,
      state: socketStateOf(miner),
      power: miner === null ? 'off' : 'on',
      currentA: miner === null ? null : 12.4,
      miner,
    }
  }),
})

/** A layout over the given racks, the shape a consumer's converter would produce. */
export const layoutOfRacks = (racks: LayoutRack<TestMiner>[]): LayoutView<TestMiner> => ({
  container: {
    id: 'c1',
    name: 'Container 1',
    model: 'M56S',
    hashratePhs: 0,
    powerKw: 0,
    efficiencyWPerThs: undefined,
  },
  racks,
  stateCounts: socketStateCountsOf(racks),
})

/** A one-rack layout, the shape a consumer's contract converter would produce. */
export const layoutOf = (miners: (TestMiner | null)[]): LayoutView<TestMiner> => {
  const racks = [rackOf(miners)]
  return {
    container: {
      id: 'c1',
      name: 'Container 1',
      model: 'M56S',
      hashratePhs: 0,
      powerKw: 0,
      efficiencyWPerThs: undefined,
    },
    racks,
    stateCounts: socketStateCountsOf(racks),
  }
}
