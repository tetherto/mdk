/**
 * Downloading a route that answers with a file, as the signed-in operator.
 */

import { getActiveAuthStore } from '../store/active-auth-store.js'
import { downloadBlob, fileNameFromContentDisposition } from '../utils/download-utils.js'
import { toFetchError } from './mdk-fetch.js'

export type DownloadFileOptions = {
  /** Override the token source. Defaults to the active provider's store, else `authStore`. */
  getToken?: () => string | null
  /** Override `fetch`: pass a stub in tests. */
  fetchImpl?: typeof fetch
}

/**
 * Downloads a route that answers with a file (an archive, a report) and saves
 * it under the name the route gives in `Content-Disposition`, else
 * `fallbackName`. Sends the same bearer token as `mdkFetch`, and throws the
 * same `MdkFetchError` on a non-2xx answer.
 *
 * `mdkFetch<Blob>(url)` already keeps a file's bytes; this exists because a
 * `Fetcher` returns the body alone, and the file's name is in a header.
 *
 * It asks once, with the token it holds. Unlike a read through the auth
 * provider's fetcher (`passwordAuth().fetcher`), a 401 from a token that expired
 * while the tab slept is not renewed and retried here: it throws, and the
 * caller can renew the session and call again.
 *
 * @example
 * ```ts
 * await downloadFile(apiUrl(`/miners/${id}/logs`), `${id}-logs.tar.gz`)
 * ```
 *
 * @category query
 */
export const downloadFile = async (
  url: string,
  fallbackName: string,
  options: DownloadFileOptions = {},
): Promise<void> => {
  const token = (options.getToken ?? (() => getActiveAuthStore().getState().token))()
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  // Resolved at call time, so a test's `vi.stubGlobal('fetch', ...)` is honoured.
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const response = await fetchImpl(url, { headers })
  if (!response.ok) throw await toFetchError(response)

  const name =
    fileNameFromContentDisposition(response.headers.get('content-disposition')) ?? fallbackName
  downloadBlob(await response.blob(), name)
}
