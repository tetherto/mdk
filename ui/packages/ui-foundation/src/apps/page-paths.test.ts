import { describe, expect, it } from 'vitest'

import { APP_PAGES_BASE, appNameAt, buildAppPagePath, toRouterPath } from './page-paths.js'

describe('buildAppPagePath', () => {
  it('mounts an app page under the shell base', () => {
    expect(buildAppPagePath('sentinel', 'drift')).toBe('/app/sentinel/drift')
  })

  it("treats an app's index route as the app's own path", () => {
    expect(buildAppPagePath('sentinel')).toBe('/app/sentinel')
    expect(buildAppPagePath('sentinel', '')).toBe('/app/sentinel')
    expect(buildAppPagePath('sentinel', '/')).toBe('/app/sentinel')
  })

  it('does not double the separator for a route written with one', () => {
    expect(buildAppPagePath('sentinel', '/drift')).toBe('/app/sentinel/drift')
  })
})

describe('appNameAt', () => {
  it('reads the app name back from any app page path', () => {
    expect(appNameAt(buildAppPagePath('sentinel'))).toBe('sentinel')
    expect(appNameAt(buildAppPagePath('sentinel', 'drift/42'))).toBe('sentinel')
    expect(appNameAt('/app/')).toBe('')
  })

  it('is undefined for a shell page, however close to an app path', () => {
    expect(appNameAt('/')).toBeUndefined()
    expect(appNameAt('/app')).toBeUndefined()
    // The Gateway's prefix, not the shell's: routing a page onto it would make
    // a reload land on JSON.
    expect(appNameAt('/apps/sentinel')).toBeUndefined()
    expect(appNameAt('/application')).toBeUndefined()
  })
})

describe('toRouterPath', () => {
  it('gives an index route no path at all', () => {
    expect(toRouterPath('')).toEqual({ index: true })
    expect(toRouterPath('/')).toEqual({ index: true })
  })

  it('makes every other route relative to the app mount', () => {
    expect(toRouterPath('drift')).toEqual({ path: 'drift' })
    expect(toRouterPath('/drift')).toEqual({ path: 'drift' })
  })
})

describe('the three prefixes', () => {
  it('is the shell base, not the Gateway one', () => {
    // `/apps` is the Gateway's and `/app-ui` is where files are served; only
    // this one is where the shell routes its pages.
    expect(APP_PAGES_BASE).toBe('/app')
  })
})
