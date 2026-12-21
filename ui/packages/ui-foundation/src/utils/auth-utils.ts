
/**
 * Authentication configuration
 */
export type AuthConfig = {
  /** User has super admin privileges */
  superAdmin?: boolean
  /** Array of permission strings (e.g., ['users:r', 'posts:rw']) */
  permissions?: string[]
  /** User has write access */
  write?: boolean
  /** Array of capability strings (e.g., ['admin', 'moderator']) */
  caps?: string[]
}

/**
 * Permission check criteria
 */
export type PermissionCheck = {
  /** Permission string to check (e.g., 'users:r', 'posts:rw') */
  perm?: string
  /**
   * Ask whether the user has write access.
   *
   * **Presence, not value.** The test is `write !== undefined`, so
   * `{ write: false }` asks the same question as `{ write: true }` and answers
   * `true` for a user who has write — it does not mean "lacks write". A check
   * carrying this key also never reaches `cap` or `perm`; omit it to ask about
   * those.
   */
  write?: boolean
  /** Capability to check (e.g., 'admin', 'revenue') */
  cap?: string
}

/**
 * Check if user has segregated permission levels
 *
 * Example: User has 'users:rw', checking if they have 'users:r'
 *
 * @param userPermissions - Array of user's permissions
 * @param requestedPerm - Requested permission string
 * @returns true if user has all requested permission levels
 */
const hasSegregatedPermission = (userPermissions: string[], requestedPerm: string): boolean => {
  const [requestedAccess, requestedLevel = ''] = requestedPerm.split(':')
  const requestedLevels = requestedLevel.split('')

  // Find a permission that matches the access type and has all required levels
  return userPermissions.some((permission) => {
    const [access, levels = ''] = permission.split(':')

    // Access type must match (e.g., 'users')
    if (access !== requestedAccess) {
      return false
    }

    // Check if user has all requested levels
    const userLevels = levels.split('')
    return requestedLevels.every((level) => userLevels.includes(level))
  })
}

/**
 * Check if user has the requested permission
 *
 * **This hides UI; it does not authorize anything.** The config it reads is
 * assembled in the browser — an `AuthProvider`'s `getPermissions`, or an app's
 * own mapping over the token — so anything running in the page can change the
 * answer. Use it to decide what to *offer* (which buttons, which nav entries);
 * what is *allowed* is decided server-side, and by the deployment rather than
 * by this: a Gateway with an RBAC authority requires a token and a `spec.rbac`
 * rule on every app route, while one without an authority checks only the
 * routes marked `auth: true`, and leaves the rest open. So a UI that gates on
 * this alone gates on nothing — and so does a backend that mounts its routes
 * unauthenticated. See `docs/guides/security/index.md` in the MDK repository.
 *
 * Priority order — the first key present decides, and the rest are not read:
 * 1. SuperAdmin always returns true
 * 2. Write permission check — see {@link PermissionCheck.write}, which tests
 *    presence rather than value
 * 3. Capability check
 * 4. Permission string check (including segregated levels)
 *
 * @param config - User's authentication configuration
 * @param check - Permission criteria to validate
 * @param check.perm - Permission string to check (e.g., 'users:r', 'posts:rw')
 * @param check.write - Check if user has write access
 * @param check.cap - Capability to check (e.g., 'admin', 'revenue')
 * @returns true if user has the requested permission
 *
 * @example
 * ```ts
 * // Direct permission match
 * checkPermission(config, { perm: 'users:r' })
 *
 * // Segregated permission levels (user has 'users:rw', checking for 'users:r')
 * checkPermission(config, { perm: 'users:r' }) // true
 *
 * // Write access
 * checkPermission(config, { write: true })
 *
 * // Capability check
 * checkPermission(config, { cap: 'admin' })
 * ```
 */
export const checkPermission = (
  config: AuthConfig | null | undefined,
  { perm, write, cap }: PermissionCheck,
): boolean => {
  // No config = no permissions
  if (!config) {
    return false
  }

  const { superAdmin, permissions = [], write: writePermission, caps = [] } = config

  // SuperAdmin has all permissions
  if (superAdmin) {
    return true
  }

  // Check write permission
  if (write !== undefined) {
    return !!writePermission
  }

  // Check capability
  if (cap) {
    return caps.includes(cap)
  }

  // Check permission string
  if (perm) {
    // Direct match
    if (permissions.includes(perm)) {
      return true
    }

    // Check segregated read/write levels
    return hasSegregatedPermission(permissions, perm)
  }

  return false
}
