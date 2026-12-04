import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bearerTokenAuth, noAuth } from '../auth/provider'
import { getActiveAuthStore, setActiveAuthStore } from '../store/active-auth-store'
import { authStore, createAuthStore } from '../store/auth-store'
import { MdkFetchError, MdkParseError } from '../types/api-mining.types'
import { createMdkQueryClient } from './client'
import { createBearerFetcher, mdkFetchParsed } from './mdk-fetch'
import type { Fetcher } from './runtime'

const okJson = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const errResponse = (status: number, body?: unknown): Response =>
  new Response(JSON.stringify(body ?? { error: 'nope' }), {
    status,
    statusText: status === 401 ? 'Unauthorized' : 'Error',
    headers: { 'content-type': 'application/json' },
  })

describe('createBearerFetcher', () => {
  beforeEach(() => {
    authStore.getState().reset()
  })

  afterEach(() => {
    authStore.getState().reset()
  })

  it('injects the Bearer header from authStore', async () => {
    authStore.getState().setToken('tok-123')
    const fetchImpl = vi.fn(async () => okJson({ ok: true }))
    const fetcher = createBearerFetcher({ fetchImpl })

    const result = await fetcher<{ ok: boolean }>('https://api/test')

    expect(result).toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledOnce()
    const [, init] = fetchImpl.mock.calls[0]!
    const headers = init?.headers as Headers
    expect(headers.get('Authorization')).toBe('Bearer tok-123')
  })

  it('omits the Bearer header when no token is set', async () => {
    const fetchImpl = vi.fn(async () => okJson({ ok: true }))
    const fetcher = createBearerFetcher({ fetchImpl })

    await fetcher('https://api/test')

    const [, init] = fetchImpl.mock.calls[0]!
    const headers = init?.headers as Headers
    expect(headers.get('Authorization')).toBeNull()
  })

  it('reads the token at call time, not construction time', async () => {
    const fetchImpl = vi.fn(async () => okJson({ ok: true }))
    const fetcher = createBearerFetcher({ fetchImpl })

    authStore.getState().setToken('first')
    await fetcher('https://api/test')
    authStore.getState().setToken('second')
    await fetcher('https://api/test')

    const firstHeaders = fetchImpl.mock.calls[0]![1]!.headers as Headers
    const secondHeaders = fetchImpl.mock.calls[1]![1]!.headers as Headers
    expect(firstHeaders.get('Authorization')).toBe('Bearer first')
    expect(secondHeaders.get('Authorization')).toBe('Bearer second')
  })

  it('throws MdkFetchError with the parsed body on non-2xx', async () => {
    const fetchImpl = vi.fn(async () => errResponse(401, { error: 'invalid' }))
    const fetcher = createBearerFetcher({ fetchImpl })

    await expect(fetcher('https://api/test')).rejects.toMatchObject({
      name: 'MdkFetchError',
      status: 401,
      body: { error: 'invalid' },
    })
  })

  it('returns undefined for 204 No Content', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const fetcher = createBearerFetcher({ fetchImpl })
    await expect(fetcher('https://api/test')).resolves.toBeUndefined()
  })

  it('returns a binary body as a Blob with its exact bytes', async () => {
    // Bytes that are not valid UTF-8: decoding them as text would replace them
    // with U+FFFD and corrupt the file.
    const bytes = new Uint8Array([31, 139, 8, 0, 255, 254, 128, 0])
    const fetchImpl = vi.fn(
      async () =>
        new Response(bytes, { status: 200, headers: { 'content-type': 'application/gzip' } }),
    )
    const fetcher = createBearerFetcher({ fetchImpl })

    const result = await fetcher<Blob>('https://api/logs.tar.gz')

    expect(result).toBeInstanceOf(Blob)
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes)
  })

  it('returns application/octet-stream as a Blob', async () => {
    const bytes = new Uint8Array([0, 195, 40, 255])
    const fetchImpl = vi.fn(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
    )
    const fetcher = createBearerFetcher({ fetchImpl })

    const result = await fetcher<Blob>('https://api/export')

    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes)
  })

  it.each([
    ['text/plain; charset=utf-8', 'hello'],
    ['text/csv', 'a,b\n1,2'],
    ['application/xml', '<a/>'],
    ['application/javascript', 'export {}'],
    ['application/problem+json', '{"title":"x"}'],
    ['application/yaml', 'a: 1'],
  ])('returns a %s body as a string', async (contentType, body) => {
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200, headers: { 'content-type': contentType } }),
    )
    const fetcher = createBearerFetcher({ fetchImpl })

    await expect(fetcher<string>('https://api/test')).resolves.toBe(body)
  })

  it('returns a body with no content type as a string, as before', async () => {
    const response = new Response('plain', { status: 200 })
    response.headers.delete('content-type')
    const fetchImpl = vi.fn(async () => response)
    const fetcher = createBearerFetcher({ fetchImpl })

    await expect(fetcher<string>('https://api/test')).resolves.toBe('plain')
  })

  it('honours a custom token getter', async () => {
    const fetchImpl = vi.fn(async () => okJson({}))
    const fetcher = createBearerFetcher({ fetchImpl, getToken: () => 'custom' })
    await fetcher('https://api/test')
    const headers = fetchImpl.mock.calls[0]![1]!.headers as Headers
    expect(headers.get('Authorization')).toBe('Bearer custom')
  })

  it('MdkFetchError carries the status code', () => {
    const err = new MdkFetchError(500, 'kaboom')
    expect(err.status).toBe(500)
    expect(err.name).toBe('MdkFetchError')
  })
})

describe('mdkFetchParsed', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    authStore.getState().reset()
  })

  const parseCount = (body: unknown): { count: number } => {
    const count = (body as { count?: unknown } | null)?.count
    if (typeof count !== 'number') throw new TypeError('count must be a number')
    return { count }
  }

  it('returns the parsed body, passing init through', async () => {
    const fetchImpl = vi.fn(async () => okJson({ count: 3, extra: true }))
    vi.stubGlobal('fetch', fetchImpl)

    await expect(mdkFetchParsed('/apps/ops/count', parseCount, { method: 'PUT' })).resolves.toEqual(
      {
        count: 3,
      },
    )
    expect(fetchImpl).toHaveBeenCalledWith(
      '/apps/ops/count',
      expect.objectContaining({ method: 'PUT' }),
    )
  })

  it('throws MdkParseError, with the parse error as its cause, for a body that does not match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okJson({ count: 'three' })),
    )

    const error = await mdkFetchParsed('/apps/ops/count', parseCount).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(MdkParseError)
    expect(error).toMatchObject({
      url: '/apps/ops/count',
      message: '/apps/ops/count answered with a body that does not match the contract.',
    })
    expect((error as MdkParseError).cause).toBeInstanceOf(TypeError)
  })

  it('leaves a failed request as MdkFetchError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errResponse(404)),
    )

    await expect(mdkFetchParsed('/apps/ops/count', parseCount)).rejects.toBeInstanceOf(
      MdkFetchError,
    )
  })
  it('reads through the given fetcher', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const fetcher = vi.fn(async () => ({ count: 7 })) as unknown as Fetcher

    await expect(
      mdkFetchParsed('/apps/ops/count', parseCount, { method: 'PUT' }, fetcher),
    ).resolves.toEqual({ count: 7 })
    expect(fetcher).toHaveBeenCalledWith('/apps/ops/count', { method: 'PUT' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

/**
 * `mdkFetch` is built once at import, so it cannot be handed a provider the
 * way `createMdkQueryClient` can — it reads whichever store the app's provider
 * registered. That matters because an installed app bundle imports `mdkFetch`
 * directly: before this, a host keeping its session anywhere but the singleton
 * sent those requests with no token at all.
 */
describe('mdkFetch follows the active provider', () => {
  const capture = () => {
    const seen: (string | null)[] = []
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('Authorization'))
      return okJson({ ok: true })
    })
    return { seen, fetchImpl: fetchImpl as unknown as typeof fetch }
  }

  beforeEach(() => {
    authStore.getState().reset()
    // Providers register at construction, so a spec that builds one leaks into
    // the next. Put the singleton back and assert it took.
    setActiveAuthStore(authStore)
    expect(getActiveAuthStore()).toBe(authStore)
  })

  afterEach(() => {
    authStore.getState().reset()
    setActiveAuthStore(authStore)
  })

  it('sends the token of a store the provider was built with', async () => {
    const store = createAuthStore()
    store.getState().setToken('provider-token')
    bearerTokenAuth({ store })
    const { seen, fetchImpl } = capture()

    await createBearerFetcher({ fetchImpl })('/apps/ops/x')

    expect(seen).toEqual(['Bearer provider-token'])
    expect(authStore.getState().token, 'the singleton stayed empty').toBeNull()
  })

  it('does not send the singleton token once such a provider exists', async () => {
    // The inverse, so the test above cannot pass by both stores agreeing.
    authStore.getState().setToken('singleton-token')
    bearerTokenAuth({ store: createAuthStore() })
    const { seen, fetchImpl } = capture()

    await createBearerFetcher({ fetchImpl })('/apps/ops/x')

    expect(seen).toEqual([null])
  })

  it('follows the last provider built, as the singleton always has', async () => {
    const first = createAuthStore()
    first.getState().setToken('first')
    bearerTokenAuth({ store: first })
    const second = createAuthStore()
    second.getState().setToken('second')
    bearerTokenAuth({ store: second })
    const { seen, fetchImpl } = capture()

    await createBearerFetcher({ fetchImpl })('/apps/ops/x')

    expect(seen).toEqual(['Bearer second'])
  })

  it('still reads the singleton when no provider has been built', async () => {
    authStore.getState().setToken('singleton-token')
    const { seen, fetchImpl } = capture()

    await createBearerFetcher({ fetchImpl })('/apps/ops/x')

    expect(seen).toEqual(['Bearer singleton-token'])
  })

  it('leaves the active store alone for noAuth(), which has none', async () => {
    const store = createAuthStore()
    store.getState().setToken('provider-token')
    bearerTokenAuth({ store })

    noAuth()

    expect(getActiveAuthStore()).toBe(store)
  })
})

/**
 * Constructing a provider is not the same as choosing one, and only the
 * choice should decide which session `mdkFetch` belongs to.
 *
 * `@tetherto/mdk-react-adapter` builds a `bearerTokenAuth()` fallback for
 * `<MdkProvider>` with no `auth` prop. While that was built at module scope,
 * merely importing the adapter after the app's own `passwordAuth()` re-pointed
 * the active store at the singleton — the hooks kept showing a signed-in user
 * while every `mdkFetch` request went out with no token, 401'd, and signed
 * them out. Which way it fell depended on import order.
 */
describe('mdkFetch — construction does not outrank selection', () => {
  beforeEach(() => {
    authStore.getState().reset()
    setActiveAuthStore(authStore)
  })

  afterEach(() => {
    authStore.getState().reset()
    setActiveAuthStore(authStore)
  })

  it('keeps the live session when an unused fallback is built afterwards', async () => {
    const live = createAuthStore()
    live.getState().setToken('live-token')
    bearerTokenAuth({ store: live })

    // What importing a module whose scope builds a default provider does.
    bearerTokenAuth()

    const { seen, fetchImpl } = (() => {
      const seen: (string | null)[] = []
      const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get('Authorization'))
        return okJson({ ok: true })
      })
      return { seen, fetchImpl: fetchImpl as unknown as typeof fetch }
    })()

    await createBearerFetcher({ fetchImpl })('/apps/ops/x')

    expect(seen).toEqual(['Bearer live-token'])
  })

  it('lets the provider handed to createMdkQueryClient win, whatever ran last', async () => {
    const live = createAuthStore()
    live.getState().setToken('live-token')
    const auth = bearerTokenAuth({ store: live })

    bearerTokenAuth() // a stray default, registered after the real one

    createMdkQueryClient({ auth })

    expect(getActiveAuthStore()).toBe(live)
  })
})
