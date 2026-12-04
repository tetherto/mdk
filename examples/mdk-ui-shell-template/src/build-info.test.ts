import { describe, expect, it } from 'vitest'

import { formatVersionLabel, getBuildInfo } from './build-info'

const COMMIT = '05dea99b432c4c88026cb4eae6a9e6fe0d063839'

describe('getBuildInfo', () => {
  it('reads the build from the env, with a short commit and a UTC build time', () => {
    expect(
      getBuildInfo({
        VITE_APP_VERSION: '1.8.0',
        VITE_GIT_BRANCH: 'main',
        VITE_GIT_COMMIT: COMMIT,
        VITE_BUILD_TIME: '2026-11-11T12:38:07.913Z',
      }),
    ).toEqual({
      version: '1.8.0',
      commit: COMMIT,
      shortCommit: '05dea99',
      branch: 'main',
      builtAt: '2026-11-11 12:38 UTC',
    })
  })

  it('falls back to unknown for what is missing or unreadable', () => {
    expect(getBuildInfo({ VITE_GIT_BRANCH: '', VITE_BUILD_TIME: 'not a date' })).toEqual({
      version: 'unknown',
      commit: 'unknown',
      shortCommit: 'unknown',
      branch: 'unknown',
      builtAt: 'unknown',
    })
  })
})

describe('formatVersionLabel', () => {
  it('shows the version and the short commit', () => {
    expect(formatVersionLabel(getBuildInfo({ VITE_APP_VERSION: '1.8.0', VITE_GIT_COMMIT: COMMIT }))).toBe(
      'v1.8.0 · 05dea99',
    )
  })

  it('shows only the version when the commit is unknown', () => {
    expect(formatVersionLabel(getBuildInfo({ VITE_APP_VERSION: '1.8.0' }))).toBe('v1.8.0')
  })
})
