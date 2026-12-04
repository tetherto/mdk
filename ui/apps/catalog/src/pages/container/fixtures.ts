import type {
  ContainerCardData,
  ContainerMiner,
  LayoutRack,
  LayoutView,
} from '@tetherto/mdk-react-devkit/domain'
import {
  socketPowerOf,
  socketStateCountsOf,
  socketStateOf,
} from '@tetherto/mdk-react-devkit/domain'

const miner = (overrides: Partial<ContainerMiner> = {}): ContainerMiner => ({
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

const statusAt = (index: number): ContainerMiner['status'] => {
  if (index === 4) return 'error'
  if (index === 7) return 'sleep'
  if (index === 9) return 'offline'
  return 'normal'
}

/** Twenty sockets: one erroring, one sleeping, one offline, two empty. */
const rackOf = (row: number): LayoutRack => ({
  id: `rack-${row}`,
  name: `Rack ${row}`,
  sockets: Array.from({ length: 20 }, (_, index) => {
    const position = `1-${row}-${index + 1}`
    const current =
      index >= 18
        ? null
        : miner({
            id: `miner-${row}-${index + 1}`,
            serial: `WM1${row}${String(index + 1).padStart(2, '0')}`,
            position,
            status: statusAt(index),
            hashrateThs: statusAt(index) === 'normal' ? 95 + index : 0,
            inletTempC: 32 + index * 0.4,
          })
    return {
      position,
      state: socketStateOf(current),
      // The PDU reports every socket but the last two, which are mapped to none.
      power: socketPowerOf(index >= 18 ? null : current !== null),
      currentA: current === null ? null : 12.4 + index * 0.2,
      miner: current,
    }
  }),
})

export const exampleRack: LayoutRack = rackOf(1)

const exampleRacks: LayoutRack[] = [exampleRack, rackOf(2)]

export const exampleMiner = exampleRack.sockets[0]?.miner ?? miner()

export const exampleCard: ContainerCardData = {
  id: 'container-1',
  name: 'Container 1',
  model: 'Whatsminer M56S',
  powerKw: 1_248,
  efficiencyWPerThs: 31.9,
  hashratePhs: 39.12,
  racks: [
    { id: 'rack-1', name: 'Rack 1', efficiencyWPerThs: 31.4, powerKw: 418, hashratePhs: 13.3 },
    { id: 'rack-2', name: 'Rack 2', efficiencyWPerThs: 32.1, powerKw: 415, hashratePhs: 12.9 },
    { id: 'rack-3', name: 'Rack 3', efficiencyWPerThs: undefined, powerKw: 415, hashratePhs: 12.9 },
  ],
  statusCounts: {
    offline: 2,
    error: 1,
    sleep: 1,
    low: 4,
    normal: 70,
    high: 2,
    disconnected: 0,
  },
}

/**
 * Both racks as a full layout, for the components that take one. Two, not one:
 * a view that groups by rack — the power panel's selection breakdown — shows
 * nothing of what it does against a single-rack container.
 */
export const exampleLayout: LayoutView = {
  container: {
    id: 'container-1',
    name: 'Container 1',
    model: 'Whatsminer M56S',
    hashratePhs: 39.12,
    powerKw: 1_248,
    efficiencyWPerThs: 31.9,
  },
  racks: exampleRacks,
  stateCounts: socketStateCountsOf(exampleRacks),
}
