/**
 * API contracts for the Gateway mining endpoints consumed by MDK UI Shell.
 *
 * All requests target the `/auth/...` namespace and require a
 * `Authorization: Bearer <token>` header. Responses are intentionally typed
 * loosely (`Record<string, unknown>` shapes, optional fields) because the
 * backend returns the union of aggregate fields requested in `aggrFields`
 * and the chart components consume them with `lodash.get` semantics.
 */

/**
 * A single time-bucketed entry from `GET /auth/tail-log`. Backend returns
 * `Array<Array<TailLogEntry>>` (outer wrapping is the per-worker grouping —
 * single-site dashboards take `_head(response)`).
 *
 * @category api
 */
export type TailLogEntry = {
  ts: number
  /** All other fields are dynamic aggregates requested via `aggrFields`. */
  [key: string]: unknown
}
/**
 * Power-mode timeline entry — carries grouped per-miner mode/status maps
 * keyed by miner id. Consumed by `PowerModeTimelineChart`.
 *
 * @category api
 */
export type PowerModeTimelineEntry = TailLogEntry & {
  power_mode_group_aggr?: Record<string, string>
  status_group_aggr?: Record<string, string>
}

/**
 * Severity literal expected by the `ActiveIncidentsCard` row component.
 *
 * @category api
 */
export type AlertSeverity = 'critical' | 'high' | 'medium'
/**
 * Request body for `POST /auth/token`. The token endpoint refreshes the
 * session, and the role set it reissues with is the one sent here.
 *
 * @category api
 */
export type AuthTokenRequest = {
  /**
   * Roles for the reissued token. May only narrow: every entry must be one the
   * current token already holds, or the Gateway answers `ERR_ROLES_INVALID`.
   *
   * **Omitting it is not "keep what I have" — it is "give me none."** The
   * Gateway defaults the list to empty and issues against it, so a refresh that
   * leaves this out comes back with a token that has no roles and therefore no
   * permissions. Send the current roles to keep the session as it was.
   */
  roles?: string[]
  ttl?: number
  ips?: string[]
  scope?: string
}

/**
 * Response from `POST /auth/token`.
 *
 * @category api
 */
export type AuthTokenResponse = {
  token: string
}
/**
 * A single rack entry from `GET /auth/list-racks`. Typed loosely — the
 * `listRacks` RPC response shape has not been captured against a live
 * backend yet (staging returned no rack data at verification time).
 *
 * @category api
 */
export type Rack = {
  id?: string
  name?: string
  [key: string]: unknown
}

/**
 * Typed error thrown by the bearer fetcher. `status` mirrors the HTTP status
 * so callers can branch on auth failures without parsing `message`.
 *
 * @category api
 */
export class MdkFetchError extends Error {
  status: number
  body?: unknown

  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.name = 'MdkFetchError'
    this.status = status
    this.body = body
  }
}

/**
 * Thrown by {@link mdkFetchParsed} when a route answers 2xx with a body its
 * `parse` rejects: the app and its UI disagree on the contract. `cause` is what
 * `parse` threw (a `ZodError`, say).
 *
 * @category api
 */
export class MdkParseError extends Error {
  url: string

  constructor(url: string, cause: unknown) {
    super(`${url} answered with a body that does not match the contract.`, { cause })
    this.name = 'MdkParseError'
    this.url = url
  }
}
