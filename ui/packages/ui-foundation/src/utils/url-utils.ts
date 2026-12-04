/**
 * Pure URL helpers shared by the auth flow. Kept framework-agnostic so the
 * react-adapter (and any future framework adapter) can call them without
 * pulling in router-specific APIs.
 */

const AUTH_TOKEN_QUERY_PARAM = 'authToken'
const OAUTH_STATE_QUERY_PARAM = 'state'

/**
 * Longest token accepted off a URL. A Gateway token is well under 2 KB;
 * anything larger is not a session, and carrying it further only hands an
 * attacker a bigger surface to aim at.
 */
const MAX_TOKEN_LENGTH = 4096

/* A bearer token ends up in an `Authorization` header, where whitespace and
 * control characters are a header-injection primitive rather than a session.
 * A denylist rather than an allowlist because the Gateway's token format is
 * colon-delimited (`session:abc:roles:admin`), not base64url, and MDK does not
 * get to narrow it. */
// oxlint-disable-next-line no-control-regex -- rejecting control characters is the point
const UNSAFE_TOKEN_CHARS = /[\s\u0000-\u001F\u007F]/

/**
 * Read a query parameter from a URL search string. Accepts a full URL, a query
 * string with a leading `?`, or a bare query string.
 */
const readParam = (search: string, param: string): string | null => {
  if (!search) return null
  const queryString = search.includes('?') ? search.slice(search.indexOf('?')) : `?${search}`
  try {
    const value = new URLSearchParams(queryString).get(param)?.trim()
    return value && value.length > 0 ? value : null
  } catch {
    return null
  }
}

/**
 * Extract `?authToken=` from a URL search string.
 *
 * Returns the trimmed value, and `null` for anything that is not plausibly a
 * token: empty, longer than {@link MAX_TOKEN_LENGTH}, or carrying whitespace or
 * control characters. That is a sanity filter, not authentication — what makes
 * a token on the address bar trustworthy is the `state` check in
 * `gatewayRedirectAuth`.
 *
 * @category auth
 */
export const extractAuthTokenFromUrl = (search: string): string | null => {
  const value = readParam(search, AUTH_TOKEN_QUERY_PARAM)
  if (value === null || value.length > MAX_TOKEN_LENGTH) return null
  return UNSAFE_TOKEN_CHARS.test(value) ? null : value
}

/**
 * Whether the URL carries an `authToken` parameter at all, regardless of
 * whether its value survives {@link extractAuthTokenFromUrl}'s checks.
 *
 * The two answers have to be told apart: "no callback here" means leave the URL
 * alone, while "a callback arrived and was rejected" still has to be scrubbed,
 * or the bad token sits in the address bar and in history — and a route guard
 * can persist that URL on its way past.
 *
 * @category auth
 */
export const hasAuthTokenInUrl = (search: string): boolean => {
  if (!search) return false
  const queryString = search.includes('?') ? search.slice(search.indexOf('?')) : `?${search}`
  try {
    return new URLSearchParams(queryString).has(AUTH_TOKEN_QUERY_PARAM)
  } catch {
    return false
  }
}

/**
 * Extract the OAuth `?state=` nonce that must accompany `?authToken=` on a
 * sign-in this app started.
 *
 * @category auth
 */
export const extractOauthStateFromUrl = (search: string): string | null =>
  readParam(search, OAUTH_STATE_QUERY_PARAM)

/**
 * Build a URL string with the OAuth callback parameters stripped. Used after
 * the redirect to remove the token — and the nonce that authenticated it —
 * from the address bar without losing any other query state.
 *
 * @category auth
 */
export const stripAuthTokenFromUrl = (search: string): string => {
  if (!search) return ''
  const hasLeadingMark = search.startsWith('?')
  const queryString = hasLeadingMark ? search : `?${search}`
  try {
    const params = new URLSearchParams(queryString)
    if (!params.has(AUTH_TOKEN_QUERY_PARAM) && !params.has(OAUTH_STATE_QUERY_PARAM)) return search
    params.delete(AUTH_TOKEN_QUERY_PARAM)
    params.delete(OAUTH_STATE_QUERY_PARAM)
    const next = params.toString()
    if (next.length === 0) return ''
    return hasLeadingMark ? `?${next}` : next
  } catch {
    return search
  }
}

export { AUTH_TOKEN_QUERY_PARAM, OAUTH_STATE_QUERY_PARAM }
