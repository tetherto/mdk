import { describe, expect, it } from 'vitest'
import {
  EMPTY_SOCKET,
  findMiner,
  heatmapMetricsOf,
  layoutMetricsOf,
  MINING_WITH_ERROR,
  SOCKET_STATE_LABELS,
  SOCKET_STATES,
  socketSlotOf,
  socketStateCountsOf,
  socketStateOf,
} from '../container-layout'
import { createMiner, layoutOf, rackOf } from './container-fixtures'

describe('SOCKET_STATES', () => {
  it('lists every miner state plus the empty socket, in legend order', () => {
    expect([...SOCKET_STATES]).toEqual([
      'offline',
      'error',
      'sleep',
      'low',
      'normal',
      'high',
      MINING_WITH_ERROR,
      EMPTY_SOCKET,
    ])
  })

  it('labels every state it lists', () => {
    for (const state of SOCKET_STATES) {
      expect(SOCKET_STATE_LABELS[state]).toBeTruthy()
    }
  })
})

describe('socketSlotOf', () => {
  it('numbers a socket by the last part of its position', () => {
    expect(socketSlotOf('1-2-10')).toBe('10')
  })

  it('falls back to the whole position when it has no parts', () => {
    expect(socketSlotOf('7')).toBe('7')
  })
})

describe('socketStateOf', () => {
  it("is the miner's status, or empty without one", () => {
    expect(socketStateOf(createMiner({ status: 'sleep' }))).toBe('sleep')
    expect(socketStateOf(null)).toBe(EMPTY_SOCKET)
    expect(socketStateOf(undefined)).toBe(EMPTY_SOCKET)
  })

  it('calls an erroring miner that still hashes its own state', () => {
    // Not `error`: it is still earning, and an operator sent to fix it would
    // find a machine doing its job. Not a hashing mode either, which would
    // hide a fault that is about to stop it.
    expect(socketStateOf(createMiner({ status: 'error', hashrateThs: 94 }))).toBe(MINING_WITH_ERROR)
  })

  it('calls one that has stopped a plain error', () => {
    expect(socketStateOf(createMiner({ status: 'error', hashrateThs: 0 }))).toBe('error')
  })
})

describe('socketStateCountsOf', () => {
  it('counts the sockets per state, leaving out the states no socket shows', () => {
    const racks = [
      rackOf([
        createMiner({ id: 'a' }),
        createMiner({ id: 'b', status: 'error', hashrateThs: 0 }),
        null,
        createMiner({ id: 'c', status: 'sleep' }),
      ]),
    ]

    expect(Object.fromEntries(socketStateCountsOf(racks))).toEqual({
      normal: 1,
      error: 1,
      [EMPTY_SOCKET]: 1,
      sleep: 1,
    })
  })
})

describe('findMiner', () => {
  const view = layoutOf([createMiner({ id: 'a' }), null, createMiner({ id: 'b', status: 'sleep' })])

  it('finds a miner by id', () => {
    expect(findMiner(view, 'b')?.status).toBe('sleep')
  })

  it('finds nothing for an unknown or missing id', () => {
    expect(findMiner(view, 'miner-9')).toBeUndefined()
    expect(findMiner(view, undefined)).toBeUndefined()
  })

  it("hands back the consumer's own miner type, extra fields and all", () => {
    expect(findMiner(view, 'a')?.containerId).toBe('container-1')
  })
})

describe('layoutMetricsOf', () => {
  it('lists the readings a layout view shows, in display units', () => {
    const values = Object.fromEntries(
      layoutMetricsOf(createMiner({ hashrateThs: 101.84, powerW: 3_248 })).map(
        ({ label, value }) => [label, value],
      ),
    )

    expect(values).toMatchObject({
      'Hash Rate': '101.84 TH/s',
      Consumption: '3.25 kW',
      Status: 'Mining',
      IP: '10.1.1.21',
    })
  })

  it('reads a status row in its socket colour', () => {
    const [, , status] = layoutMetricsOf(createMiner({ status: 'error', hashrateThs: 0 }))

    expect(status).toEqual({ label: 'Status', value: 'Error', state: 'error' })
  })

  it('falls back rather than showing a blank address', () => {
    const row = layoutMetricsOf(createMiner({ ip: '' })).find((r) => r.label === 'IP')

    expect(row?.value).toBe('-')
  })
})

describe('heatmapMetricsOf', () => {
  const NOW = 1_700_000_000_000

  it('lists the readings a heatmap view shows', () => {
    const values = Object.fromEntries(
      heatmapMetricsOf(
        createMiner({
          hashrateThs: 101.84,
          powerW: 3_248,
          chipTempC: 78.2,
          inletTempC: 34.8,
          envTempC: 29.5,
          frequencyMhz: 785,
          uptimeS: 3_600,
          lastUpdate: NOW - 5_000,
        }),
        NOW,
      ).map(({ label, value }) => [label, value]),
    )

    expect(values).toMatchObject({
      'Hash Rate': '101.84 TH/s',
      Frequency: '785 MHz',
      Temperature: '78.2 °C',
      Consumption: '3.25 kW',
      'Inlet Temp': '34.8 °C',
      'Env Temp': '29.5 °C',
      'Power Mode': 'Normal',
      Uptime: '1 h',
      'Last Update': '5 s ago',
    })
  })

  it('falls back for readings a deployment does not carry', () => {
    // `envTempC`, `uptimeS` and `lastUpdate` are optional on the structural
    // miner: a container with no environment device reports none, and a miner
    // that has never been polled has no last update to show.
    const values = Object.fromEntries(
      heatmapMetricsOf(createMiner({ envTempC: null, uptimeS: 0, lastUpdate: 0 }), NOW).map(
        ({ label, value }) => [label, value],
      ),
    )

    expect(values).toMatchObject({ 'Env Temp': '-', Uptime: '-', 'Last Update': '-' })
  })
})
