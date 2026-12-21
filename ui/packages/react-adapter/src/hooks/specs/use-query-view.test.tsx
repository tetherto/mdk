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
    expect(result.current).toEqual({ status: 'ready', data: { online: 1 }, stale: true })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 2 } }))
  })

  it('keeps the last good body when a later read of the same key fails', async () => {
    let healthy = true
    const harness = createMdkHarness()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        healthy
          ? new Response(JSON.stringify({ online: 4 }), {
              headers: { 'content-type': 'application/json' },
            })
          : new Response('down', { status: 502, statusText: 'Bad Gateway' }),
      ),
    )
    const { result } = renderHook(
      () =>
        useQueryView({
          url: '/apps/ops/status',
          parse: parseStatus,
          queryKey: ['ops', 'status'],
          keepDataOnError: true,
        }),
      { wrapper: harness.Wrapper },
    )
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 4 } }))

    healthy = false
    await harness.queryClient.refetchQueries({ queryKey: ['ops', 'status'] })

    expect(harness.queryClient.getQueryState(['ops', 'status'])?.status).toBe('error')
    await waitFor(() =>
      expect(result.current).toEqual({ status: 'ready', data: { online: 4 }, stale: true }),
    )

    healthy = true
    await harness.queryClient.refetchQueries({ queryKey: ['ops', 'status'] })

    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: { online: 4 } }))
  })

  it('retries a failed read as the predicate says', async () => {
    const harness = createMdkHarness()
    const fetchSpy = vi.fn(
      async () => new Response('down', { status: 502, statusText: 'Bad Gateway' }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const retry = vi.fn((failureCount: number) => failureCount < 1)
    const { result } = renderHook(
      () => useQueryView({ url: '/apps/ops/status', parse: parseStatus, retry }),
      { wrapper: harness.Wrapper },
    )

    await waitFor(() => expect(result.current.status).toBe('error'), { timeout: 4000 })
    expect(retry).toHaveBeenCalledTimes(2)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  // The harness client never goes stale and never reads on mount, which would hide whether the
  // hook passes `staleTime` on. These two run on a client that reads again on every mount.
  const harnessThatReadsOnMount = () => {
    const harness = createMdkHarness({ respond: { online: 4 } })
    harness.queryClient.setDefaultOptions({
      queries: {
        ...harness.queryClient.getDefaultOptions().queries,
        staleTime: 0,
        refetchOnMount: true,
      },
    })
    return harness
  }

  it('does not read a fresh body again on the next mount', async () => {
    const harness = harnessThatReadsOnMount()
    const render = () =>
      renderHook(
        () =>
          useQueryView({
            url: '/apps/ops/status',
            parse: parseStatus,
            staleTime: Number.POSITIVE_INFINITY,
          }),
        { wrapper: harness.Wrapper },
      )
    const first = render()
    await waitFor(() => expect(first.result.current.status).toBe('ready'))
    first.unmount()

    const second = render()
    expect(second.result.current).toEqual({ status: 'ready', data: { online: 4 } })
    // Long enough for a read on mount to have reached the stub, had one started.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(harness.requests).toEqual(['/apps/ops/status'])
  })

  it('reads again on the next mount without a staleTime of its own', async () => {
    const harness = harnessThatReadsOnMount()
    const render = () =>
      renderHook(() => useQueryView({ url: '/apps/ops/status', parse: parseStatus }), {
        wrapper: harness.Wrapper,
      })
    const first = render()
    await waitFor(() => expect(first.result.current.status).toBe('ready'))
    first.unmount()

    render()
    await waitFor(() =>
      expect(harness.requests).toEqual(['/apps/ops/status', '/apps/ops/status']),
    )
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
