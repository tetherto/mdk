import type { ContainerCardData, ContainerMiner, LayoutRack } from '../../../index'
import { socketStateOf } from '../../../utils/container-layout'

export const makeMiner = (overrides: Partial<ContainerMiner> = {}): ContainerMiner => ({
  id: 'miner-1',
  serial: 'WM1101',
  ip: '10.1.1.21',
  position: '1-1-1',
  status: 'normal',
  powerMode: 'normal',
  powerPct: 80,
  hashrateThs: 101.84,
  powerW: 3_248,
  inletTempC: 34.8,
  chipTempC: 78.2,
  ...overrides,
})

/** A rack of the given miners, positioned `1-1-1`, `1-1-2`, … (null is an empty socket). */
export const makeRack = (
  miners: (ContainerMiner | null)[],
  overrides: Partial<Pick<LayoutRack, 'id' | 'name'>> = {},
): LayoutRack => ({
  id: 'rack-1',
  name: 'Rack 1',
  ...overrides,
  sockets: miners.map((miner, index) => {
    const position = miner?.position ?? `1-1-${index + 1}`
    return {
      position,
      state: socketStateOf(miner),
      // The PDU reports every socket here: a fixture that left `power` out
      // would exercise the `unknown` path everywhere by accident.
      power: miner === null ? 'off' : 'on',
      currentA: miner === null ? null : 12.4,
      miner,
    }
  }),
})

export const makeCard = (overrides: Partial<ContainerCardData> = {}): ContainerCardData => ({
  id: 'container-1',
  name: 'Container 1',
  model: 'Whatsminer M56S',
  powerKw: 1_248,
  efficiencyWPerThs: 31.9,
  hashratePhs: 39.12,
  racks: [
    { id: 'rack-1', name: 'Rack 1', efficiencyWPerThs: 31.4, powerKw: 418, hashratePhs: 13.3 },
    { id: 'rack-2', name: 'Rack 2', efficiencyWPerThs: undefined, powerKw: 415, hashratePhs: 0 },
  ],
  statusCounts: { offline: 2, error: 1, sleep: 1, low: 4, normal: 70, high: 2, disconnected: 0 },
  ...overrides,
})
