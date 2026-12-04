import { authStore } from '@tetherto/mdk-ui-foundation'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMdkHarness } from '@/test-utils/mdk-harness'
import { useRefreshAction } from '../use-refresh-action'

type Snapshot = { ts: number }

const parseSnapshot = (body: unknown): Snapshot => {
  const ts = (body as { ts?: unknown } | null)?.ts
  if (typeof ts !== 'number') throw new TypeError('ts must be a number')
  return { ts }
}

const SNAPSHOT_KEY = ['reporting', '/apps/rt/miners']
const OTHER_KEY = ['reporting', '/apps/rt/operations']
const OUTSIDE_KEY = ['elsewhere', '/apps/x']

afterEach(() => {
  vi.unstubAllGlobals()
  authStore.getState().reset()
})

describe('useRefreshAction', () => {
  it('puts the fresh body into the query and reloads the others under the prefix', async () => {
    const harness = createMdkHarness({ respond: { ts: 42 } })
    const client = harness.queryClient
    client.setQueryData(SNAPSHOT_KEY, { ts: 1 })
    client.setQueryData(OTHER_KEY, { other: true })
    client.setQueryData(OUTSIDE_KEY, { outside: true })

    const { result } = renderHook(
      () =>
        useRefreshAction({
          url: '/apps/rt/miners?refresh=true',
          parse: parseSnapshot,
          queryKey: SNAPSHOT_KEY,
          invalidate: ['reporting'],
        }),
      { wrapper: harness.Wrapper },
    )

    act(() => result.current.refresh())
    expect(result.current.refreshing).toBe(true)
    await waitFor(() => expect(result.current.refreshing).toBe(false))

    expect(harness.requests).toEqual(['/apps/rt/miners?refresh=true'])
    expect(client.getQueryData(SNAPSHOT_KEY)).toEqual({ ts: 42 })
    expect(client.getQueryState(SNAPSHOT_KEY)?.isInvalidated).toBe(false)
    expect(client.getQueryState(OTHER_KEY)?.isInvalidated).toBe(true)
    expect(client.getQueryState(OUTSIDE_KEY)?.isInvalidated).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('reloads nothing else without invalidate', async () => {
    const harness = createMdkHarness({ respond: { ts: 42 } })
    harness.queryClient.setQueryData(OTHER_KEY, { other: true })

    const { result } = renderHook(
      () => useRefreshAction({ url: '/r', parse: parseSnapshot, queryKey: SNAPSHOT_KEY }),
      { wrapper: harness.Wrapper },
    )
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.refreshing).toBe(false))

    expect(harness.queryClient.getQueryState(OTHER_KEY)?.isInvalidated).toBe(false)
  })

  it('says why a refresh failed, keeps the old body, and clears the error on the next success', async () => {
    let fail = true
    const harness = createMdkHarness({ respond: { ts: 7 } })
    harness.queryClient.setQueryData(SNAPSHOT_KEY, { ts: 1 })
    const realFetch = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        fail
          ? Promise.resolve(new Response('down', { status: 502, statusText: 'Bad Gateway' }))
          : realFetch(input),
      ),
    )

    const { result } = renderHook(
      () =>
        useRefreshAction({
          url: '/apps/rt/miners?refresh=true',
          parse: parseSnapshot,
          queryKey: SNAPSHOT_KEY,
          unreachableHint: 'Start the stack with `mdk run`.',
        }),
      { wrapper: harness.Wrapper },
    )

    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.error).toMatch(/HTTP 502.*Start the stack with `mdk run`\.$/)
    expect(result.current.refreshing).toBe(false)
    expect(harness.queryClient.getQueryData(SNAPSHOT_KEY)).toEqual({ ts: 1 })

    fail = false
    act(() => result.current.refresh())
    await waitFor(() => expect(harness.queryClient.getQueryData(SNAPSHOT_KEY)).toEqual({ ts: 7 }))
    expect(result.current.error).toBeNull()
  })

  it('keeps the same refresh across renders with inline options', () => {
    const harness = createMdkHarness({ respond: { ts: 1 } })
    const { result, rerender } = renderHook(
      () =>
        useRefreshAction({
          url: '/r',
          parse: (b) => parseSnapshot(b),
          queryKey: ['reporting', '/r'],
        }),
      { wrapper: harness.Wrapper },
    )
    const first = result.current.refresh
    rerender()
    expect(result.current.refresh).toBe(first)
  })

  it('keeps the newest refresh when an earlier one answers last', async () => {
    const harness = createMdkHarness({ respond: { ts: 0 } })
    const pending: Array<(ts: number) => void> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            pending.push((ts) =>
              resolve(
                new Response(JSON.stringify({ ts }), {
                  status: 200,
                  headers: { 'content-type': 'application/json' },
                }),
              ),
            )
          }),
      ),
    )
    const { result } = renderHook(
      () => useRefreshAction({ url: '/r', parse: parseSnapshot, queryKey: SNAPSHOT_KEY }),
      { wrapper: harness.Wrapper },
    )

    act(() => result.current.refresh())
    act(() => result.current.refresh())
    await waitFor(() => expect(pending).toHaveLength(2))

    // The second (newest) answers first, then the first, older one
    await act(async () => pending[1]?.(2))
    await waitFor(() => expect(harness.queryClient.getQueryData(SNAPSHOT_KEY)).toEqual({ ts: 2 }))
    expect(result.current.refreshing).toBe(false)
    await act(async () => pending[0]?.(1))

    expect(harness.queryClient.getQueryData(SNAPSHOT_KEY)).toEqual({ ts: 2 })
    expect(result.current.refreshing).toBe(false)
  })

  it('stays refreshing until the newest refresh answers', async () => {
    const harness = createMdkHarness({ respond: { ts: 0 } })
    const pending: Array<() => void> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            pending.push(() =>
              resolve(
                new Response(JSON.stringify({ ts: pending.length }), {
                  status: 200,
                  headers: { 'content-type': 'application/json' },
                }),
              ),
            )
          }),
      ),
    )
    const { result } = renderHook(
      () => useRefreshAction({ url: '/r', parse: parseSnapshot, queryKey: SNAPSHOT_KEY }),
      { wrapper: harness.Wrapper },
    )

    act(() => result.current.refresh())
    act(() => result.current.refresh())
    await waitFor(() => expect(pending).toHaveLength(2))

    await act(async () => pending[0]?.())
    expect(result.current.refreshing).toBe(true)
    await act(async () => pending[1]?.())
    await waitFor(() => expect(result.current.refreshing).toBe(false))
  })

  it('keeps a key with an object element filled, whatever the order of its fields', async () => {
    const harness = createMdkHarness({ respond: { ts: 9 } })
    const client = harness.queryClient
    client.setQueryData(['reporting', { from: 1, to: 2 }], { ts: 1 })

    const { result } = renderHook(
      () =>
        useRefreshAction({
          url: '/r',
          parse: parseSnapshot,
          queryKey: ['reporting', { to: 2, from: 1 }],
          invalidate: ['reporting'],
        }),
      { wrapper: harness.Wrapper },
    )
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.refreshing).toBe(false))

    const state = client.getQueryState(['reporting', { from: 1, to: 2 }])
    expect(client.getQueryData(['reporting', { from: 1, to: 2 }])).toEqual({ ts: 9 })
    expect(state?.isInvalidated).toBe(false)
  })

  it("keeps the refreshed query filled under the client's own key hash", async () => {
    const harness = createMdkHarness({ respond: { ts: 5 } })
    const client = harness.queryClient
    client.setDefaultOptions({
      queries: { queryKeyHashFn: (key) => `custom:${JSON.stringify(key)}` },
    })
    client.setQueryData(SNAPSHOT_KEY, { ts: 1 })
    client.setQueryData(OTHER_KEY, { other: true })

    const { result } = renderHook(
      () =>
        useRefreshAction({
          url: '/r',
          parse: parseSnapshot,
          queryKey: SNAPSHOT_KEY,
          invalidate: ['reporting'],
        }),
      { wrapper: harness.Wrapper },
    )
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.refreshing).toBe(false))

    expect(client.getQueryData(SNAPSHOT_KEY)).toEqual({ ts: 5 })
    expect(client.getQueryState(SNAPSHOT_KEY)?.isInvalidated).toBe(false)
    expect(client.getQueryState(OTHER_KEY)?.isInvalidated).toBe(true)
  })
})
