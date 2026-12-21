import { useCheckPerm } from './use-permissions'

const FEATURES_CAP = 'features' as const

/**
 * Hook to check if the current user has the capability to edit feature flags.
 *
 * **Use this to hide UI, never to authorize** — it answers from a config the
 * browser assembled. See `useCheckPerm`, which this wraps.
 *
 * @returns true if the user has the 'features' capability
 * @category permission
 */
export const useIsFeatureEditingEnabled = (): boolean => useCheckPerm({ cap: FEATURES_CAP })
