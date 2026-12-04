/** A role name: lowercase letters, underscore, or the `*` wildcard. */
const ROLE_SEGMENT = /^[a-z_*]+$/

/** The colon-delimited segment that introduces the role list. */
const ROLES_MARKER = 'roles'

/**
 * Extract roles from an authentication token.
 *
 * Token format: `"prefix:roles:role1:role2:role3"`.
 * Allowed role characters: lowercase letters (a-z), underscore (_), asterisk (*).
 *
 * **These roles are a hint, never an authorization decision.** The token is not
 * verified here — there is no signature check and no `exp` check, because the
 * UI holds no key and could not perform one. Use the result to decide what to
 * *offer* (which nav entries, which buttons); the Gateway decides what is
 * *allowed*. A UI that gates on this alone gates on nothing.
 *
 * `roles` has to be a whole segment. An earlier version matched the substring
 * `roles:` anywhere in the token, so a token whose id happened to end in
 * `roles` — `user_roles:admin` — yielded `['admin']`, and `gatewayRedirectAuth`
 * would then ask the Gateway to re-issue against that invented list. Segment
 * matching also stops a partial capture: `roles:admin:x9y` is `['admin']` now,
 * not `['admin', 'x']`.
 *
 * Parsing stops at the first segment that is not role-shaped, so trailing
 * token material never becomes a role.
 *
 * @param authToken - Authentication token string
 * @returns Array of role strings
 *
 * @example
 * ```ts
 * // Multiple roles
 * getRolesFromAuthToken('session:abc:roles:admin:moderator:viewer')
 * // ['admin', 'moderator', 'viewer']
 *
 * // Single role with underscore
 * getRolesFromAuthToken('user:123:roles:super_admin')
 * // ['super_admin']
 *
 * // Wildcard role
 * getRolesFromAuthToken('token:xyz:roles:*')
 * // ['*']
 *
 * // No roles
 * getRolesFromAuthToken('user:123:roles:')
 * // []
 *
 * // Invalid token
 * getRolesFromAuthToken('no-roles-here')
 * // []
 * ```
 */
export const getRolesFromAuthToken = (authToken?: string): string[] => {
  // Guard: empty or undefined token
  if (!authToken?.trim()) {
    return []
  }

  const segments = authToken.split(':')
  const marker = segments.indexOf(ROLES_MARKER)
  if (marker === -1) {
    return []
  }

  /* Collect role-shaped segments until something else turns up. Empty segments
   * (`roles:admin::viewer`) are skipped rather than ending the list, which is
   * what the old `.filter(Boolean)` did. */
  const roles: string[] = []
  for (const segment of segments.slice(marker + 1)) {
    if (segment.length === 0) continue
    if (!ROLE_SEGMENT.test(segment)) break
    roles.push(segment)
  }

  return roles
}
