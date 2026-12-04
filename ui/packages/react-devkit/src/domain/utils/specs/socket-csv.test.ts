import { toCsvColumns } from '@tetherto/mdk-ui-foundation'
import { describe, expect, it } from 'vitest'
import { SOCKET_CSV_COLUMNS, socketCsvFileName, socketRowsOf } from '../socket-csv'
import { createMiner, layoutOf, layoutOfRacks, rackOf } from './container-fixtures'

const linesOf = (csv: string) => csv.split('\r\n')

describe('socketRowsOf', () => {
  it('lists every socket in position order, across racks', () => {
    const layout = layoutOfRacks([
      rackOf([createMiner({ id: 'a', position: '1-2-1' })], { id: 'r2', name: 'Rack 2' }),
      rackOf([createMiner({ id: 'b', position: '1-1-1' })]),
    ])

    expect(socketRowsOf(layout).map(({ socket }) => socket.position)).toEqual(['1-1-1', '1-2-1'])
  })

  it('carries the rack each socket belongs to', () => {
    const layout = layoutOfRacks([
      rackOf([createMiner({ id: 'a', position: '1-2-1' })], { id: 'r2', name: 'Rack 2' }),
    ])

    expect(socketRowsOf(layout)[0]?.rack).toBe('Rack 2')
  })

  it('keeps the empty sockets', () => {
    // An export is what an operator reconciles against a rack, so a missing
    // row would read as a missing socket.
    expect(socketRowsOf(layoutOf([createMiner(), null]))).toHaveLength(2)
  })
})

describe('SOCKET_CSV_COLUMNS', () => {
  it('writes a socket as numbers a spreadsheet can sum', () => {
    const layout = layoutOf([
      createMiner({ serial: 'WM1101', powerW: 3_250, hashrateThs: 101.84, inletTempC: 30.04 }),
    ])

    const [header, row] = linesOf(toCsvColumns(SOCKET_CSV_COLUMNS, socketRowsOf(layout)))

    expect(header).toContain('Consumption (kW)')
    // Plain numbers, no units and no separators: the header names the unit.
    expect(row).toContain('3.25')
    expect(row).toContain('101.84')
    expect(row).toContain('30')
  })

  it('leaves a field empty rather than inventing a reading', () => {
    const [, row] = linesOf(toCsvColumns(SOCKET_CSV_COLUMNS, socketRowsOf(layoutOf([null]))))

    // An empty socket has no serial, no IP and no consumption — and an empty
    // field is not a zero.
    expect(row?.split(',').filter((field) => field === '').length).toBeGreaterThan(4)
  })

  it('writes nothing for a socket the PDU has not read', () => {
    // "unknown" would be counted alongside "on" and "off" in a spreadsheet.
    const layout = layoutOf([createMiner()])
    const [socket] = layout.racks[0]?.sockets ?? []
    if (socket !== undefined) socket.power = 'unknown'

    const [header, row] = linesOf(toCsvColumns(SOCKET_CSV_COLUMNS, socketRowsOf(layout)))
    const column = header?.split(',').indexOf('Socket Power') ?? -1

    expect(row?.split(',')[column]).toBe('')
  })

  it('defuses a device-reported value that a spreadsheet would run as a formula', () => {
    // The serial comes off the device; nothing stops it starting with `=`.
    const layout = layoutOf([createMiner({ serial: '=1+1' })])

    expect(toCsvColumns(SOCKET_CSV_COLUMNS, socketRowsOf(layout))).toContain("'=1+1")
  })
})

describe('socketCsvFileName', () => {
  it('names the file after the container', () => {
    expect(socketCsvFileName(layoutOf([]))).toBe('c1-sockets.csv')
  })
})
