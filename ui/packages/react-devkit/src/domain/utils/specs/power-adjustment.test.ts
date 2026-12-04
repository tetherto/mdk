import { describe, expect, it } from 'vitest'
import {
  clampPct,
  DEFAULT_PCT,
  isSelectableMiner,
  parsePctInput,
  pctTicksOf,
  selectableMiners,
  selectedMinersOf,
  selectionByRack,
  selectionNameOf,
  sharedPctOf,
} from '../power-adjustment'
import { createMiner, layoutOf, layoutOfRacks, rackOf } from './container-fixtures'

describe('selectableMiners', () => {
  it('offers every miner that is not offline, skipping empty sockets', () => {
    const layout = layoutOf([
      createMiner({ id: 'a' }),
      null,
      createMiner({ id: 'b', status: 'offline' }),
      createMiner({ id: 'c', status: 'sleep' }),
    ])

    expect(selectableMiners(layout).map((miner) => miner.id)).toEqual(['a', 'c'])
  })
})

describe('selectedMinersOf', () => {
  it('keeps the selected miners still in the layout, in layout order', () => {
    const layout = layoutOf([createMiner({ id: 'a' }), createMiner({ id: 'b' })])

    expect(selectedMinersOf(layout, new Set(['b', 'a', 'gone'])).map((m) => m.id)).toEqual([
      'a',
      'b',
    ])
  })

  it('drops a selected miner that went offline', () => {
    const layout = layoutOf([createMiner({ id: 'a', status: 'offline' })])

    expect(selectedMinersOf(layout, new Set(['a']))).toEqual([])
  })
})

describe('sharedPctOf', () => {
  it('is the percentage every selected miner reports', () => {
    expect(sharedPctOf([createMiner({ powerPct: 80 }), createMiner({ powerPct: 80 })])).toBe(80)
  })

  it('is null when they differ, none report one, or nothing is selected', () => {
    expect(sharedPctOf([createMiner({ powerPct: 80 }), createMiner({ powerPct: 90 })])).toBeNull()
    expect(sharedPctOf([createMiner({ powerPct: null })])).toBeNull()
    expect(sharedPctOf([])).toBeNull()
  })
})

describe('clampPct', () => {
  it('rounds to a whole percentage within 0 to 100', () => {
    expect(clampPct(72.6)).toBe(73)
    expect(clampPct(-5)).toBe(0)
    expect(clampPct(140)).toBe(100)
  })

  it('falls back to 100 for something that is not a number', () => {
    expect(clampPct(Number.NaN)).toBe(100)
  })
})

describe('selectionNameOf', () => {
  it('names one miner by serial and more by count', () => {
    expect(selectionNameOf([createMiner()])).toBe('WM1101')
    expect(selectionNameOf([createMiner(), createMiner({ id: 'b' })])).toBe('2 miners')
  })
})

describe('isSelectableMiner', () => {
  it('leaves out offline miners only', () => {
    expect(isSelectableMiner(createMiner({ status: 'offline' }))).toBe(false)
    expect(isSelectableMiner(createMiner({ status: 'sleep' }))).toBe(true)
    expect(isSelectableMiner(createMiner({ status: 'error' }))).toBe(true)
  })
})

describe('parsePctInput', () => {
  it('keeps the last value while the field is empty or not a number', () => {
    expect(parsePctInput('')).toBeUndefined()
    expect(parsePctInput('  ')).toBeUndefined()
    expect(parsePctInput('abc')).toBeUndefined()
  })

  it('reads a typed number as a whole percentage within 0 to 100', () => {
    expect(parsePctInput('70')).toBe(70)
    expect(parsePctInput('0')).toBe(0)
    expect(parsePctInput('150')).toBe(100)
    expect(parsePctInput('72.6')).toBe(73)
  })
})

describe('a ceiling above 100', () => {
  // An overclocking site's contract allows more than full power. The helpers
  // take the maximum rather than assuming it, so such a site is not silently
  // capped — which is exactly the regression this guards.
  const MAX = 200

  it('clamps to the given maximum, not to 100', () => {
    expect(clampPct(180, MAX)).toBe(180)
    expect(clampPct(250, MAX)).toBe(MAX)
  })

  it('still defaults to 100 when no maximum is given', () => {
    expect(clampPct(180)).toBe(100)
  })

  it('reads a typed value against the same ceiling', () => {
    expect(parsePctInput('150', MAX)).toBe(150)
    expect(parsePctInput('150')).toBe(100)
  })

  it('falls back to full power, not to the ceiling', () => {
    // Starting a slider at 200% would stage an overclock nobody asked for.
    expect(clampPct(Number.NaN, MAX)).toBe(DEFAULT_PCT)
  })

  it('spaces the ticks across whatever the ceiling is', () => {
    expect(pctTicksOf(MAX)).toEqual([0, 50, 100, 150, 200])
    expect(pctTicksOf()).toEqual([0, 25, 50, 75, 100])
  })
})

describe('selectionNameOf, for a miner with no serial', () => {
  it('names it by id rather than by nothing', () => {
    // An offline miner often has not reported a serial. Without this the
    // confirmation reads "Set  to 80%?".
    expect(selectionNameOf([createMiner({ id: 'miner-1-1-3', serial: '' })])).toBe('miner-1-1-3')
  })
})

describe('selectionByRack', () => {
  it('groups the picked miners by the rack they sit in', () => {
    const layout = layoutOfRacks([
      rackOf([createMiner({ id: 'a', position: '1-1-1' })], { id: 'r1', name: 'Rack 1' }),
      rackOf([createMiner({ id: 'b', position: '1-2-1' })], { id: 'r2', name: 'Rack 2' }),
    ])

    expect(selectionByRack(layout, new Set(['a', 'b']))).toEqual([
      { rack: 'Rack 1', miners: [expect.objectContaining({ id: 'a' })] },
      { rack: 'Rack 2', miners: [expect.objectContaining({ id: 'b' })] },
    ])
  })

  it('leaves out a rack with nothing picked in it', () => {
    const layout = layoutOfRacks([
      rackOf([createMiner({ id: 'a', position: '1-1-1' })], { id: 'r1', name: 'Rack 1' }),
      rackOf([createMiner({ id: 'b', position: '1-2-1' })], { id: 'r2', name: 'Rack 2' }),
    ])

    expect(selectionByRack(layout, new Set(['a'])).map((g) => g.rack)).toEqual(['Rack 1'])
  })
})
