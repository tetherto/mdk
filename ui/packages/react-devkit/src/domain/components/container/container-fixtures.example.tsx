/**
 * Shared sample data for the container examples, so each one shows the same
 * container from a different angle.
 */
import type {
  ContainerCardData,
  ContainerMiner,
  LayoutRack,
  LayoutView,
} from '@tetherto/mdk-react-devkit'
import {
  socketPowerOf,
    socketStateCountsOf,
  socketStateOf,
} from '@tetherto/mdk-react-devkit'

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

/**
 * One row of twelve sockets. Rack 1 runs ten miners with an error and a
 * sleeper among them and one socket empty; rack 2 carries an offline miner
 * too, which is what a power selection must refuse to pick.
 */
const rackOf = (row: 1 | 2): LayoutRack => ({
  id: `rack-${row}`,
  name: `Rack ${row}`,
  sockets: Array.from({ length: 12 }, (_, index) => {
    const position = `1-${row}-${index + 1}`
    const empty = index === 11
    const status =
      index === 4
        ? 'error'
        : index === 7
          ? 'sleep'
          : row === 2 && index === 2
            ? 'offline'
            : 'normal'
    const current = empty
      ? null
      : miner({
          id: `miner-${row}-${index + 1}`,
          serial: `WM1${row}${String(index + 1).padStart(2, '0')}`,
          position,
          status,
          hashrateThs: status === 'normal' ? 95 + index : 0,
          inletTempC: 32 + index * 0.4,
        })
    return {
      position,
      state: socketStateOf(current),
      // The PDU reports every socket but the last, which is mapped to none.
      power: socketPowerOf(empty ? null : current !== null),
      currentA: current === null ? null : 12.4 + index * 0.3,
      miner: current,
    }
  }),
})

export const exampleRack: LayoutRack = rackOf(1)

export const exampleRacks: LayoutRack[] = [exampleRack, rackOf(2)]

export const exampleMiner = exampleRack.sockets[0]?.miner ?? miner()

/**
 * The two racks as a full layout, for the components that take one. Two, not
 * one: a view that groups by rack — the power panel's selection breakdown —
 * shows nothing of what it does against a single-rack container.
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
    { id: 'rack-3', name: 'Rack 3', efficiencyWPerThs: 32.2, powerKw: 415, hashratePhs: 12.9 },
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
