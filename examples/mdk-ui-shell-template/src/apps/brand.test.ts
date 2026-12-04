import type { LoadedAppUi } from '@tetherto/mdk-react-adapter'
import { describe, expect, it } from 'vitest'

import { headerBrandApp } from './brand'

const Icon = () => null

const loaded = (name: string, icon?: typeof Icon): LoadedAppUi =>
  ({
    app: { name, displayName: `${name} app` },
    ui: { routes: [], panels: [], icon },
  }) as unknown as LoadedAppUi

describe('headerBrandApp', () => {
  const ops = loaded('ops', Icon)
  const plain = loaded('plain')

  it("brands an app's pages with that app, deep links included", () => {
    expect(headerBrandApp([ops, plain], '/app/ops')).toBe(ops)
    expect(headerBrandApp([ops, plain], '/app/ops/drift/42')).toBe(ops)
  })

  it('names an app on its pages whether or not it ships an icon', () => {
    expect(headerBrandApp([ops, plain], '/app/plain')).toBe(plain)
  })

  it('keeps the shell brand for an app that is not loaded', () => {
    expect(headerBrandApp([ops], '/app/missing')).toBeUndefined()
    expect(headerBrandApp([ops], '/app/')).toBeUndefined()
  })

  it('brands every page with the only installed app', () => {
    expect(headerBrandApp([ops], '/')).toBe(ops)
    expect(headerBrandApp([ops], '/settings')).toBe(ops)
    expect(headerBrandApp([plain], '/')).toBe(plain)
  })

  it("keeps the shell's name on shell pages when several apps are installed, or none", () => {
    expect(headerBrandApp([ops, loaded('more', Icon)], '/')).toBeUndefined()
    expect(headerBrandApp([], '/')).toBeUndefined()
  })

  it('does not mistake a shell page that starts like an app path for one', () => {
    expect(headerBrandApp([ops, plain], '/apps/ops')).toBeUndefined()
    expect(headerBrandApp([ops, plain], '/application')).toBeUndefined()
  })
})
