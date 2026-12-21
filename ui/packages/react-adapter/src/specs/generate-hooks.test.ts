// @vitest-environment node
/**
 * The hooks manifest covers every public hook the package exports, not only
 * those re-exported from `src/hooks/index.ts`: the provider's own hooks and
 * the installed-app hooks reach `hooks.json` too.
 */
import { describe, expect, it } from 'vitest'

// oxlint-disable-next-line no-restricted-imports -- the generator lives in scripts/, outside the src/ that '@/' maps
import { collectHookEntries, createProject } from '../../scripts/generate-hooks.mts'

describe('generate-hooks', () => {
  const hooks = collectHookEntries(createProject())
  const byName = new Map(hooks.map((h) => [h.name, h]))

  it.each([
    ['useMdkContext', 'utility', 'src/provider/mdk-provider.tsx'],
    ['useMdkAuth', 'auth', 'src/provider/mdk-provider.tsx'],
    ['useMdkApp', 'apps', 'src/apps/mdk-app-context.tsx'],
  ])('lists %s under %s', (name, category, file) => {
    expect(byName.get(name)).toMatchObject({ category, file })
  })

  // useMdkAuth lives in the provider's file but falls back to bearerTokenAuth()
  // outside a provider; only a hook that calls useMdkContext needs one.
  it.each([
    ['useMdkContext', true],
    ['useMdkAuth', false],
    // Throws outside MdkAppProvider, which itself reads useMdkContext.
    ['useMdkApp', true],
  ])('marks %s requiresProvider: %s', (name, requiresProvider) => {
    expect(byName.get(name)?.requiresProvider).toBe(requiresProvider)
  })

  it('still lists the store hooks', () => {
    expect(byName.get('useAuth')?.category).toBe('store')
  })

  it('lists each hook once', () => {
    expect(hooks.length).toBe(byName.size)
  })
})
