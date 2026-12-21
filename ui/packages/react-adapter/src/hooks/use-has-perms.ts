import type { AuthConfig, PermissionCheck } from '@tetherto/mdk-ui-foundation'
import { checkPermission } from '@tetherto/mdk-ui-foundation'
import { useMemo } from 'react'

import { useAuth } from './store-hooks'

/**
 * Permission request — single string, array of strings (first wins), or full check object.
 */
export type PermissionRequest = string | string[] | PermissionCheck

/**
 * Hook returning a permission-check callback bound to the current `authStore.permissions`.
 *
 * **Use this to hide UI, never to authorize.** The answer is computed from a
 * config the browser assembled, so anything running in the page can change it.
 * What a request is allowed to do is decided server-side, by whatever the
 * deployment configured — see `checkPermission` in
 * `@tetherto/mdk-ui-foundation`, which says what that does and does not cover.
 *
 * @example
 * ```tsx
 * const hasPerms = useHasPerms()
 * if (hasPerms('users:r')) { ... }
 * if (hasPerms({ write: true })) { ... }
 * if (hasPerms({ cap: 'admin' })) { ... }
 * ```
 *
 * @category permission
 */
export const useHasPerms = (): ((req: PermissionRequest) => boolean) => {
  const { permissions } = useAuth()
  const config = permissions as AuthConfig | null | undefined

  return useMemo(
    () =>
      (req: PermissionRequest): boolean => {
        if (typeof req === 'string') {
          return checkPermission(config, { perm: req })
        }

        if (Array.isArray(req)) {
          const firstPerm = req[0]
          return firstPerm ? checkPermission(config, { perm: firstPerm }) : false
        }

        return checkPermission(config, req)
      },
    [config],
  )
}
