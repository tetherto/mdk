import { authStore, createMdkQueryClient, type Fetcher } from '@tetherto/mdk-ui-foundation'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MdkProvider } from '@/provider/mdk-provider'
import { createMdkHarness } from '@/test-utils/mdk-harness'
import { useQueryView } from '../use-query-view'

type Status = { online: number }

const parseStatus = (body: unknown): Status => {
  const online = (body as { online?: unknown } | null)?.online
  if (typeof online !== 'number') throw new TypeError('online must be a number')
  return { online }
}

afterEach(() => {
  vi.unstubAllGlobals()
  authStore.getState().reset()
})

describe('useQueryView', () => {
  it('reads and parses the route, loading first', async () => {
    const harness = createMdkHarness({ respond: { online: 4, extra: true } })
    const { result } = renderHook(
      () => useQueryView({ url: '/apps/ops/status', parse: parseStatus }),
      { wrapper: harness.Wrapper },
    )

    expect(result.current).toEqual({ status: 'loading' })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 4 } }))
    expect(harness.requests).toEqual(['/apps/ops/status'])
  })

  it('says when the body does not match the contract', async () => {
    const harness = createMdkHarness({ respond: { online: 'four' } })
    const { result } = renderHook(
      () => useQueryView({ url: '/apps/ops/status', parse: parseStatus }),
      { wrapper: harness.Wrapper },
    )

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'error',
        message: '/apps/ops/status answered with a body that does not match the contract.',
      }),
    )
  })

  it('describes a failed request, with the unreachable hint', async () => {
    const harness = createMdkHarness()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 502, statusText: 'Bad Gateway' })),
    )
    const { result } = renderHook(
      () =>
        useQueryView({
          url: '/apps/ops/status',
          parse: parseStatus,
          unreachableHint: 'Start the stack with `mdk run`.',
        }),
      { wrapper: harness.Wrapper },
    )

    await waitFor(() => expect(result.current.status).toBe('error'))
    expect(result.current).toMatchObject({
      message: expect.stringMatching(/HTTP 502.*Start the stack with `mdk run`\.$/),
    })
  })

  it('keeps the last body on screen while the next key loads', async () => {
    const harness = createMdkHarness({
      respond: (url: string) => ({ online: url.endsWith('a') ? 1 : 2 }),
    })
    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useQueryView({ url, parse: parseStatus, keepPrevious: true }),
      { wrapper: harness.Wrapper, initialProps: { url: '/status/a' } },
    )
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 1 } }))

    rerender({ url: '/status/b' })
    expect(result.current).toEqual({ status: 'ready', data: { online: 1 } })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 2 } }))
  })

  it('uses the given query key and asks nothing while disabled', () => {
    const harness = createMdkHarness({ respond: { online: 1 } })
    renderHook(
      () =>
        useQueryView({
          url: '/apps/ops/status',
          parse: parseStatus,
          queryKey: ['ops', 'status'],
          enabled: false,
        }),
      { wrapper: harness.Wrapper },
    )
    expect(harness.requests).toEqual([])
    expect(harness.queryClient.getQueryCache().find({ queryKey: ['ops', 'status'] })).toBeDefined()
  })

  it("reads through the client's fetcher, so a provider transport that renews sessions applies", async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const fetcher = vi.fn(async () => ({ online: 9 })) as unknown as Fetcher
    const queryClient = createMdkQueryClient({
      apiBaseUrl: '',
      fetcher,
      defaultOptions: { queries: { retry: false } },
    })
    const Wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <MdkProvider apiBaseUrl="" queryClient={queryClient}>
        {children}
      </MdkProvider>
    )

    const { result } = renderHook(
      () => useQueryView({ url: '/apps/ops/status', parse: parseStatus }),
      { wrapper: Wrapper },
    )

    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 9 } }))
    expect(fetcher).toHaveBeenCalledWith('/apps/ops/status', undefined)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
