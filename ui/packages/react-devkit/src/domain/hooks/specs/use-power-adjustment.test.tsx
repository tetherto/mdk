import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { PowerCommand } from '../../components/container/power-commands'
import type { ContainerMiner, LayoutView } from '../../utils/container-layout'
import { socketStateCountsOf, socketStateOf } from '../../utils/container-layout'
import { usePowerAdjustment } from '../use-power-adjustment'
import { usePowerSelection } from '../use-power-selection'

const miner = (overrides: Partial<ContainerMiner> = {}): ContainerMiner => ({
  id: 'miner-1',
  serial: 'WM1101',
  ip: '10.1.1.21',
  position: '1-1-1',
  status: 'normal',
  powerMode: 'normal',
  powerPct: 80,
  hashrateThs: 100,
  powerW: 3_250,
  inletTempC: 30,
  chipTempC: 80,
  ...overrides,
})

const layoutOf = (miners: (ContainerMiner | null)[]): LayoutView => {
  const racks = [
    {
      id: 'r1',
      name: 'Rack 1',
      sockets: miners.map((current, index) => {
        const position = `1-1-${index + 1}`
        return {
          position,
          state: socketStateOf(current),
          miner: current,
        }
      }),
    },
  ]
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

const idle = (): PowerCommand => ({ send: vi.fn(), sending: false })

const setup = (
  layout: LayoutView,
  options: {
    commandsEnabled?: boolean | undefined
    command?: PowerCommand
    maxPct?: number
  } = {},
) => {
  const command = options.command ?? idle()
  const hook = renderHook(
    ({ maxPct }: { maxPct: number | undefined }) => {
      const selection = usePowerSelection(layout)
      const adjustment = usePowerAdjustment(selection, {
        commandsEnabled: 'commandsEnabled' in options ? options.commandsEnabled : true,
        maxPct,
        command,
      })
      return { selection, adjustment }
    },
    { initialProps: { maxPct: options.maxPct } },
  )
  return { ...hook, command }
}

describe('usePowerSelection', () => {
  it('toggles a miner in and out', () => {
    const layout = layoutOf([miner({ id: 'a' }), miner({ id: 'b' })])
    const { result } = setup(layout)

    act(() => result.current.selection.onToggle(miner({ id: 'a' })))
    expect([...result.current.selection.ids]).toEqual(['a'])

    act(() => result.current.selection.onToggle(miner({ id: 'a' })))
    expect([...result.current.selection.ids]).toEqual([])
  })

  it('counts only the miners Select all can reach', () => {
    const layout = layoutOf([miner({ id: 'a' }), miner({ id: 'b', status: 'offline' }), null])
    const { result } = setup(layout)

    expect(result.current.selection.selectableCount).toBe(1)

    act(() => result.current.selection.onSelectAll())
    expect([...result.current.selection.ids]).toEqual(['a'])
  })

  it('refuses to pick an offline miner at all, rather than hiding it afterwards', () => {
    const layout = layoutOf([miner({ id: 'a', status: 'offline' })])
    const { result } = renderHook(() => usePowerSelection(layout))

    act(() => result.current.onToggle(miner({ id: 'a', status: 'offline' })))

    expect(result.current.miners).toHaveLength(0)
    expect([...result.current.ids]).toEqual([])
  })

  it('forgets a pick that went offline, so it cannot return when the miner comes back', () => {
    const online = layoutOf([miner({ id: 'a' })])
    const { result, rerender } = renderHook(({ layout }) => usePowerSelection(layout), {
      initialProps: { layout: online },
    })

    act(() => result.current.onToggle(miner({ id: 'a' })))
    expect(result.current.miners).toHaveLength(1)

    // Goes offline: hidden from the grid...
    rerender({ layout: layoutOf([miner({ id: 'a', status: 'offline' })]) })
    expect(result.current.miners).toHaveLength(0)

    // ...and comes back online. It must stay unpicked: the operator saw it
    // drop out, so a silent return would put it in the next bulk command.
    rerender({ layout: online })
    expect(result.current.miners).toHaveLength(0)
  })

  it('picks nothing at all when selecting leads nowhere', () => {
    // On a unit with no controls the panel that offers Deselect all is not
    // rendered, so an outline the operator cannot clear is worse than no
    // selection: the whole thing goes inert rather than looking live.
    const layout = layoutOf([miner({ id: 'a' }), miner({ id: 'b' })])
    const { result } = renderHook(() => usePowerSelection(layout, { enabled: false }))

    act(() => result.current.onToggle(miner({ id: 'a' })))
    expect(result.current.miners).toHaveLength(0)
    expect([...result.current.ids]).toEqual([])

    act(() => result.current.onSelectAll())
    expect(result.current.miners).toHaveLength(0)

    // Select all is already covered: there is nothing for it to reach.
    expect(result.current.selectableCount).toBe(0)
  })

  it('selects normally when enabled is left unset', () => {
    const layout = layoutOf([miner({ id: 'a' })])
    const { result } = renderHook(() => usePowerSelection(layout))

    act(() => result.current.onToggle(miner({ id: 'a' })))

    expect(result.current.miners).toHaveLength(1)
  })

  it('drops a pick that has gone offline in the latest layout', () => {
    const online = layoutOf([miner({ id: 'a' })])
    const { result, rerender } = renderHook(({ layout }) => usePowerSelection(layout), {
      initialProps: { layout: online },
    })

    act(() => result.current.onToggle(miner({ id: 'a' })))
    expect(result.current.miners).toHaveLength(1)

    rerender({ layout: layoutOf([miner({ id: 'a', status: 'offline' })]) })

    expect(result.current.miners).toHaveLength(0)
  })
})

describe('usePowerAdjustment', () => {
  const layout = layoutOf([miner({ id: 'a', powerPct: 80 }), miner({ id: 'b', powerPct: 80 })])

  it('keeps the slider and the number field in step', () => {
    const { result } = setup(layout)

    act(() => result.current.adjustment.onSlide(72.6))
    expect(result.current.adjustment.pct).toBe(73)
    expect(result.current.adjustment.fieldText).toBe('73')

    act(() => result.current.adjustment.onFieldChange('55'))
    expect(result.current.adjustment.pct).toBe(55)
  })

  it('keeps the last value while the field is cleared, rather than staging 0%', () => {
    const { result } = setup(layout)

    act(() => result.current.adjustment.onSlide(60))
    act(() => result.current.adjustment.onFieldChange(''))

    expect(result.current.adjustment.fieldText).toBe('')
    expect(result.current.adjustment.pct).toBe(60)

    act(() => result.current.adjustment.onFieldBlur())
    expect(result.current.adjustment.fieldText).toBe('60')
  })

  it('reports the percentage the picked miners share, and null when they differ', () => {
    const mixed = layoutOf([miner({ id: 'a', powerPct: 80 }), miner({ id: 'b', powerPct: 60 })])
    const same = setup(layout)
    const differ = setup(mixed)

    act(() => same.result.current.selection.onSelectAll())
    act(() => differ.result.current.selection.onSelectAll())

    expect(same.result.current.adjustment.sharedPct).toBe(80)
    expect(differ.result.current.adjustment.sharedPct).toBeNull()
  })

  it('cannot apply with nothing picked', () => {
    const { result } = setup(layout)

    expect(result.current.adjustment.canApply).toBe(false)
  })

  it('cannot apply while the site has commands off, and says so', () => {
    const { result } = setup(layout, { commandsEnabled: false })

    act(() => result.current.selection.onSelectAll())

    expect(result.current.adjustment.canApply).toBe(false)
    expect(result.current.adjustment.commandsOff).toBe(true)
  })

  it('cannot apply before the config is known', () => {
    const { result } = setup(layout, { commandsEnabled: undefined })

    act(() => result.current.selection.onSelectAll())

    expect(result.current.adjustment.canApply).toBe(false)
    // Not known is not the same as off: no "commands are off" message is shown.
    expect(result.current.adjustment.commandsOff).toBe(false)
  })

  it('cannot apply while a command is already on its way', () => {
    const { result } = setup(layout, { command: { send: vi.fn(), sending: true } })

    act(() => result.current.selection.onSelectAll())

    expect(result.current.adjustment.canApply).toBe(false)
  })

  it('stages the choice for confirmation and only then hands it to the transport', () => {
    const { result, command } = setup(layout)

    act(() => result.current.selection.onSelectAll())
    act(() => result.current.adjustment.onSlide(70))
    act(() => result.current.adjustment.onApply())

    expect(result.current.adjustment.pending).toEqual({ kind: 'pct', pct: 70 })
    expect(command.send).not.toHaveBeenCalled()

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 70 }))

    // The confirmed miners go with the choice: the consumer sends to the set
    // the dialog counted, not to one it closed over and hopes still matches.
    expect(command.send).toHaveBeenCalledWith(
      { kind: 'pct', pct: 70 },
      { kind: 'miners', minerIds: ['a', 'b'] },
    )
    expect(result.current.adjustment.pending).toBeUndefined()
  })

  it('sends nothing when the confirmation is cancelled', () => {
    const { result, command } = setup(layout)

    act(() => result.current.selection.onSelectAll())
    act(() => result.current.adjustment.onApply())
    act(() => result.current.adjustment.onCancel())

    expect(result.current.adjustment.pending).toBeUndefined()
    expect(command.send).not.toHaveBeenCalled()
  })

  it('drops an open confirmation when commands are turned off underneath it', () => {
    const command = idle()
    const { result, rerender } = renderHook(
      ({ enabled }) => {
        const selection = usePowerSelection(layout)
        const adjustment = usePowerAdjustment(selection, {
          commandsEnabled: enabled,
          command,
        })
        return { selection, adjustment }
      },
      { initialProps: { enabled: true } },
    )

    act(() => result.current.selection.onSelectAll())
    act(() => result.current.adjustment.onApply())
    expect(result.current.adjustment.pending).toBeDefined()

    rerender({ enabled: false })

    expect(result.current.adjustment.pending).toBeUndefined()
  })

  it('drops an open confirmation when the last picked miner goes offline', () => {
    const command = idle()
    const online = layoutOf([miner({ id: 'a' })])
    const { result, rerender } = renderHook(
      ({ layout: current }) => {
        const selection = usePowerSelection(current)
        const adjustment = usePowerAdjustment(selection, { commandsEnabled: true, command })
        return { selection, adjustment }
      },
      { initialProps: { layout: online } },
    )

    act(() => result.current.selection.onSelectAll())
    act(() => result.current.adjustment.onApply())
    expect(result.current.adjustment.pending).toBeDefined()

    // The miner drops out on the next refresh, so the selection empties under
    // a dialog that is already on screen. Left alone it would read "Set 0
    // miners to 100%?" and still send.
    rerender({ layout: layoutOf([miner({ id: 'a', status: 'offline' })]) })

    expect(result.current.adjustment.pending).toBeUndefined()
    expect(result.current.adjustment.canApply).toBe(false)

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 80 }))
    expect(command.send).not.toHaveBeenCalled()
  })

  it('refuses to send with nothing picked, however the confirmation got there', () => {
    const { result, command } = setup(layout)

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 70 }))

    expect(command.send).not.toHaveBeenCalled()
  })

  it('refuses to send on a unit with no controls, whatever the site allows', () => {
    // The prop is not presentation: a consumer holding this `adjustment` must
    // not be able to dispatch past a panel that renders no controls at all.
    const command = idle()
    const { result } = renderHook(() => {
      const selection = usePowerSelection(layout)
      const adjustment = usePowerAdjustment(selection, {
        commandsEnabled: true,
        controlsSupported: false,
        command,
      })
      return { selection, adjustment }
    })

    act(() => result.current.selection.onSelectAll())

    expect(result.current.adjustment.canApply).toBe(false)
    expect(result.current.adjustment.controlsUnsupported).toBe(true)

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 70 }))
    expect(command.send).not.toHaveBeenCalled()
  })

  it('reports an unsupported unit as that alone, not also as commands being off', () => {
    const { result } = renderHook(() => {
      const selection = usePowerSelection(layout)
      return usePowerAdjustment(selection, {
        commandsEnabled: false,
        controlsSupported: false,
        command: idle(),
      })
    })

    expect(result.current.controlsUnsupported).toBe(true)
    expect(result.current.commandsOff).toBe(false)
  })

  it('treats a unit as controllable unless told otherwise', () => {
    const { result } = setup(layout)

    expect(result.current.adjustment.controlsUnsupported).toBe(false)
  })

  it('refuses to send from a confirmation that is no longer allowed', () => {
    const command = idle()
    const { result } = renderHook(() => {
      const selection = usePowerSelection(layout)
      const adjustment = usePowerAdjustment(selection, { commandsEnabled: false, command })
      return { selection, adjustment }
    })

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 70 }))

    expect(command.send).not.toHaveBeenCalled()
  })

  it('refuses to send while another command is already on its way', () => {
    const command: PowerCommand = { send: vi.fn(), sending: true }
    const { result } = renderHook(() => {
      const selection = usePowerSelection(layout)
      const adjustment = usePowerAdjustment(selection, { commandsEnabled: true, command })
      return { selection, adjustment }
    })

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 70 }))

    expect(command.send).not.toHaveBeenCalled()
  })

  it('names one miner by serial and several by count', () => {
    const { result } = setup(layout)

    act(() => result.current.selection.onToggle(miner({ id: 'a' })))
    expect(result.current.adjustment.name).toBe('WM1101')

    act(() => result.current.selection.onSelectAll())
    expect(result.current.adjustment.name).toBe('2 miners')
  })
})

describe('usePowerAdjustment, on a site that allows overclocking', () => {
  const layout = layoutOf([miner({ id: 'a' })])

  it('opens at full power, not at the ceiling', () => {
    // Staging a 200% command the moment the panel opens would be a command
    // nobody asked for.
    const { result } = setup(layout, { maxPct: 200 })

    expect(result.current.adjustment.pct).toBe(100)
    expect(result.current.adjustment.maxPct).toBe(200)
  })

  it('lets the slider and the field past 100', () => {
    const { result } = setup(layout, { maxPct: 200 })

    act(() => result.current.adjustment.onSlide(180))
    expect(result.current.adjustment.pct).toBe(180)

    act(() => result.current.adjustment.onFieldChange('150'))
    expect(result.current.adjustment.pct).toBe(150)
  })

  it('still caps at 100 when the site says nothing', () => {
    const { result } = setup(layout)

    act(() => result.current.adjustment.onSlide(180))
    expect(result.current.adjustment.pct).toBe(100)
  })

  it('sends what the panel shows', () => {
    const command = idle()
    const { result } = setup(layout, { maxPct: 200, command })

    act(() => result.current.selection.onSelectAll())
    act(() => result.current.adjustment.onSlide(180))
    act(() => result.current.adjustment.onApply())
    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 180 }))

    expect(command.send).toHaveBeenCalledWith(
      { kind: 'pct', pct: 180 },
      { kind: 'miners', minerIds: ['a'] },
    )
  })
})

describe('usePowerAdjustment, when the ceiling changes underneath it', () => {
  const layout = layoutOf([miner({ id: 'a' })])

  it('brings a staged value back into range', () => {
    // A contract refetch, or a consumer moving between sites without
    // unmounting: 180% entered under a 200% ceiling must not survive a drop
    // to 100.
    const { result, rerender } = setup(layout, { maxPct: 200 })
    act(() => result.current.adjustment.onSlide(180))

    rerender({ maxPct: 100 })

    expect(result.current.adjustment.pct).toBe(100)
    expect(result.current.adjustment.fieldText).toBe('100')
  })

  it('drops a confirmation that already names the old value', () => {
    const { result, rerender } = setup(layout, { maxPct: 200 })
    act(() => result.current.selection.onSelectAll())
    act(() => result.current.adjustment.onSlide(180))
    act(() => result.current.adjustment.onApply())
    expect(result.current.adjustment.pending).toEqual({ kind: 'pct', pct: 180 })

    rerender({ maxPct: 100 })

    expect(result.current.adjustment.pending).toBeUndefined()
  })

  it('refuses to send a value the site no longer allows', () => {
    // The dialog is the consumer's, so a stale choice can still arrive here.
    // Refused rather than clamped: clamping would send something other than
    // what the operator was shown and agreed to.
    const command = idle()
    const { result, rerender } = setup(layout, { maxPct: 200, command })
    act(() => result.current.selection.onSelectAll())
    rerender({ maxPct: 100 })

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 180 }))

    expect(command.send).not.toHaveBeenCalled()
  })

  it('still sends a value inside the new ceiling', () => {
    const command = idle()
    const { result, rerender } = setup(layout, { maxPct: 200, command })
    act(() => result.current.selection.onSelectAll())
    rerender({ maxPct: 100 })

    act(() => result.current.adjustment.onConfirm({ kind: 'pct', pct: 80 }))

    expect(command.send).toHaveBeenCalledWith(
      { kind: 'pct', pct: 80 },
      { kind: 'miners', minerIds: ['a'] },
    )
  })
})
