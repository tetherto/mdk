// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MdkFetchError } from '../types/api-mining.types'
import { downloadFile } from './download-file'

const saved = (): { name: string; click: ReturnType<typeof vi.fn> } => {
  const click = vi.fn()
  const link = { href: '', download: '', click } as unknown as HTMLAnchorElement
  vi.spyOn(document, 'createElement').mockReturnValue(link)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  return {
    get name() {
      return link.download
    },
    click,
  }
}

const fileResponse = (headers: Record<string, string> = {}): Response =>
  new Response(new Uint8Array([31, 139, 8]), {
    headers: { 'content-type': 'application/gzip', ...headers },
  })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('downloadFile', () => {
  it('saves the file under the name the route gives, sent with the bearer token', async () => {
    const file = saved()
    const fetchImpl = vi.fn(async () =>
      fileResponse({ 'content-disposition': 'attachment; filename="wm-1-logs.tar.gz"' }),
    )

    await downloadFile('/apps/ops/miners/wm-1/logs', 'logs.tar.gz', {
      getToken: () => 'token-1',
      fetchImpl,
    })

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/apps/ops/miners/wm-1/logs')
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-1')
    expect(file.name).toBe('wm-1-logs.tar.gz')
    expect(file.click).toHaveBeenCalledOnce()
  })

  it('falls back to the given name, and sends no header without a token', async () => {
    const file = saved()
    const fetchImpl = vi.fn(async () => fileResponse())

    await downloadFile('/apps/ops/report', 'report.bin', { getToken: () => null, fetchImpl })

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
    expect(file.name).toBe('report.bin')
  })

  it('throws MdkFetchError with the body on a non-2xx answer, and saves nothing', async () => {
    const file = saved()
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'ERR_NO_LOGS: no logs for this miner' }), {
          status: 404,
          statusText: 'Not Found',
          headers: { 'content-type': 'application/json' },
        }),
    )

    const error = await downloadFile('/apps/ops/miners/x/logs', 'logs.tar.gz', {
      getToken: () => 'token-1',
      fetchImpl,
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MdkFetchError)
    expect(error).toMatchObject({
      status: 404,
      body: { message: 'ERR_NO_LOGS: no logs for this miner' },
    })
    expect(file.click).not.toHaveBeenCalled()
  })
})
