import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DEFAULT_HEATMAP_METRIC } from '../../utils/container-heat'
import { createMiner, layoutOf } from '../../utils/specs/container-fixtures'
import { useHeatmap } from '../use-heatmap'

const layout = layoutOf([
  createMiner({ id: 'a', inletTempC: 20, hashrateThs: 10 }),
  createMiner({ id: 'b', inletTempC: 30, hashrateThs: 20 }),
  createMiner({ id: 'c', inletTempC: 40, hashrateThs: 30 }),
  null,
])

const socketOf = (index: number) => {
  const socket = layout.racks[0]?.sockets[index]
  if (socket === undefined) throw new Error('fixture has no such socket')
  return socket
}

describe('useHeatmap', () => {
  it('opens on the default metric and reads the container for it', () => {
    const { result } = renderHook(() => useHeatmap(layout))

    expect(result.current.metric).toBe(DEFAULT_HEATMAP_METRIC)
    expect(result.current.scale).toEqual({ low: 20, median: 30, high: 40 })
  })

  it('rescales when the metric changes, rather than colouring against the old spread', () => {
    const { result } = renderHook(() => useHeatmap(layout))

    act(() => result.current.onMetricChange('hashrateThs'))

    expect(result.current.metric).toBe('hashrateThs')
    expect(result.current.scale).toEqual({ low: 10, median: 20, high: 30 })
  })

  it('follows a refetch, because it holds no scale of its own', () => {
    const { result, rerender } = renderHook(({ view }) => useHeatmap(view), {
      initialProps: { view: layout },
    })
    const hotter = layoutOf([createMiner({ id: 'a', inletTempC: 90 })])

    rerender({ view: hotter })

    expect(result.current.scale).toEqual({ low: 90, median: 90, high: 90 })
  })

  it('gives each reading a value and a colour', () => {
    const { result } = renderHook(() => useHeatmap(layout))

    const face = result.current.faceOf(socketOf(0))

    expect(face?.lines).toEqual(['20°'])
    expect(face?.heat).not.toBe('none')
  })

  it('says nothing at all on a socket with no miner', () => {
    // "No metric" is true of a miner that has not reported, not of a socket
    // that holds none — and the legend lists those as two separate keys. A
    // dash here would make a vacant socket read as a silent one.
    const { result } = renderHook(() => useHeatmap(layout))

    expect(result.current.faceOf(socketOf(3))).toBeUndefined()
  })

  it('marks a miner that has not reported as having no metric', () => {
    const silent = layoutOf([createMiner({ id: 'a', inletTempC: null })])
    const { result } = renderHook(() => useHeatmap(silent))
    const socket = silent.racks[0]?.sockets[0]
    if (socket === undefined) throw new Error('fixture has no socket')

    expect(result.current.faceOf(socket)?.heat).toBe('none')
  })
})
