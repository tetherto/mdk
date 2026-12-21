/** A role name: lowercase letters, underscore, or the `*` wildcard. */
const ROLE_SEGMENT = /^[a-z_*]+$/

/**
 * Does this colon-delimited segment introduce the role list?
 *
 * Either `roles` on its own, or `<id>-roles` — which is the one the Gateway
 * actually writes, since it appends `-roles:…` to the segment holding the uuid
 * and the user id rather than starting a segment of its own.
 *
 * The hyphen is required, so a segment that merely *ends* in the word —
 * `user_roles`, `myroles` — is not a marker and yields no roles.
 */
const isRolesMarker = (segment: string): boolean =>
  segment === 'roles' || segment.endsWith('-roles')

/**
 * Extract roles from a legacy mining Gateway session token.
 *
 * The token the Gateway issues is
 * `` `${pfx}:${scope}:${uuid}-${userId}-roles:${roles.join(':')}` `` — so the
 * marker arrives glued to the user id by a hyphen, not as a segment of its own,
 * and a token carrying no roles has no marker at all. Allowed role characters:
 * lowercase letters (a-z), underscore (_), asterisk (*).
 *
 * **These roles are a hint, never an authorization decision.** The token is not
 * verified here — there is no signature check and no `exp` check, because the
 * UI holds no key and could not perform one. Use the result to decide what to
 * *offer* (which nav entries, which buttons); the Gateway decides what is
 * *allowed*. A UI that gates on this alone gates on nothing.
 *
 * The marker has to be a whole segment, `roles` or `<id>-roles`. Matching the
 * substring `roles:` anywhere would let a token whose id merely ended in the
 * word — `user_roles:admin` — yield `['admin']`, and `gatewayRedirectAuth` would
 * then ask the Gateway to re-issue against that invented list. Segment matching
 * also stops a partial capture: `roles:admin:x9y` is `['admin']`, not
 * `['admin', 'x']`.
 *
 * Parsing stops at the first segment that is not role-shaped, so trailing
 * token material never becomes a role.
 *
 * @param authToken - Authentication token string
 * @returns Array of role strings
 *
 * @example
 * ```ts
 * // A token as the Gateway issues it (uuid shortened here)
 * getRolesFromAuthToken('pub:api:c2f05f66-…-4b2f-2-roles:site_manager:field_operator')
 * // ['site_manager', 'field_operator']
 *
 * // Superadmin wildcard
 * getRolesFromAuthToken('pub:api:c2f05f66-…-4b2f-1-roles:*')
 * // ['*']
 *
 * // A token issued with no roles carries no marker
 * getRolesFromAuthToken('pub:api:c2f05f66-…-4b2f-2')
 * // []
 *
 * // An id that merely ends in the word is not a marker
 * getRolesFromAuthToken('user_roles:admin')
 * // []
 * ```
 */
export const getRolesFromAuthToken = (authToken?: string): string[] => {
  // Guard: empty or undefined token
  if (!authToken?.trim()) {
    return []
  }

  const segments = authToken.split(':')
  const marker = segments.findIndex(isRolesMarker)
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
