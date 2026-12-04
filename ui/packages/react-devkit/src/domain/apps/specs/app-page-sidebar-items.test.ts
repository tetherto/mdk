import type { LoadedAppUi, MdkAppRoute, MdkAppSection } from '@tetherto/mdk-react-adapter'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'

import { appPageSidebarItems } from '../app-page-sidebar-items'

const Page = () => null
const OpsIcon = () => null

// The shell's nav icon lookup, as a string so the tests can see which id it was asked for.
const navIcon = (path: string) => `nav:${path}`

const loaded = (name: string, routes: Partial<MdkAppRoute>[], sections?: MdkAppSection[]): LoadedAppUi =>
  ({
    app: { name, displayName: `${name} app` },
    ui: { routes: routes.map((route) => ({ path: '', component: Page, ...route })), panels: [], sections },
  }) as unknown as LoadedAppUi

describe('appPageSidebarItems', () => {
  it('lists an app with one page as a single entry', () => {
    expect(appPageSidebarItems([loaded('one', [{ path: '', label: 'Overview' }])], navIcon)).toEqual([
      { id: '/app/one', label: 'Overview', icon: 'nav:/app/one' },
    ])
  })

  it('groups an app with several pages under its name, skipping hidden and deep-link routes', () => {
    const app = loaded('ops', [{ path: '' }, { path: 'drift' }, { path: 'drift/:id' }, { path: 'log', hidden: true }])
    expect(appPageSidebarItems([app], navIcon)).toEqual([
      {
        id: '/app/ops',
        label: 'ops app',
        icon: 'nav:/app/ops',
        items: [
          { id: '/app/ops', label: 'ops app' },
          { id: '/app/ops/drift', label: 'drift' },
        ],
      },
    ])
  })

  it('nests sections in first-appearance order, with unsectioned pages left in place', () => {
    const app = loaded('rt', [
      { path: 'a', section: 'Financials' },
      { path: 'b' },
      { path: 'c', section: 'Operations' },
      { path: 'd', section: 'Financials' },
    ])
    const [group] = appPageSidebarItems([app, loaded('other', [{ path: '' }])], navIcon)
    expect(group?.items).toEqual([
      {
        id: '/app/rt#Financials',
        label: 'Financials',
        icon: 'nav:/app/rt#Financials',
        items: [
          { id: '/app/rt/a', label: 'a' },
          { id: '/app/rt/d', label: 'd' },
        ],
      },
      { id: '/app/rt/b', label: 'b' },
      {
        id: '/app/rt#Operations',
        label: 'Operations',
        icon: 'nav:/app/rt#Operations',
        items: [{ id: '/app/rt/c', label: 'c' }],
      },
    ])
  })

  it('gives a promoted page an icon, since a collapsed sidebar draws no label at depth 0', () => {
    // A lone app with both sectioned and unsectioned pages puts the
    // unsectioned ones at the top level beside its sections. Without an icon
    // they would be blank buttons when the sidebar is collapsed.
    const app = loaded('rt', [{ path: 'a', section: 'Operations' }, { path: 'b' }])
    const rows = appPageSidebarItems([app], navIcon)

    expect(rows.every((row) => row.icon !== undefined)).toBe(true)
    expect(rows.find((row) => row.label === 'b')?.icon).toBe('nav:/app/rt/b')
  })

  it("lists a lone app's sections at the top level", () => {
    const app = loaded('rt', [
      { path: 'a', section: 'Operations' },
      { path: 'b', section: 'Financials' },
    ])
    expect(appPageSidebarItems([app], navIcon).map((item) => item.label)).toEqual(['Operations', 'Financials'])
  })

  it('keeps each app in its own group when more than one is installed', () => {
    const items = appPageSidebarItems(
      [loaded('rt', [{ path: 'a', section: 'Operations' }, { path: 'b' }]), loaded('other', [{ path: '' }])],
      navIcon,
    )
    expect(items.map((item) => item.label)).toEqual(['rt app', 'other app'])
  })

  it("gives an app's pages no icon of their own", () => {
    // The shell has no glyph for a page it has never heard of, so asking for
    // one returns the same fallback every time: five pages, one icon, drawn
    // five times. That reads as a rendering fault rather than navigation.
    const app = loaded('ops', [{ path: '' }, { path: 'drift' }, { path: 'heat' }])
    const [group] = appPageSidebarItems([app], navIcon)

    expect(group?.items?.every((item) => item.icon === undefined)).toBe(true)
  })

  it("uses the app's own icon for the row that stands for it", () => {
    const app = loaded('ops', [{ path: '' }, { path: 'drift' }])
    ;(app.ui as { icon?: unknown }).icon = OpsIcon
    const [group] = appPageSidebarItems([app], navIcon)

    expect((group?.icon as ReactElement).type).toBe(OpsIcon)
  })

  it("falls back to the shell's icon for the app's row, never to nothing", () => {
    // A collapsed sidebar draws no label on a top-level row, so an iconless
    // app row is a blank button — and the shell starts collapsed on phones.
    const app = loaded('ops', [{ path: '' }, { path: 'drift' }])
    const [group] = appPageSidebarItems([app], navIcon)

    expect(group?.icon).toBe('nav:/app/ops')
  })

  it('gives every top-level row an icon, whatever the app ships', () => {
    // The rule the collapsed sidebar depends on: anything at depth 0 has an
    // icon, because its label is not drawn. Sub-items keep their labels, so
    // they are free to have none.
    const withIcon = loaded('one', [{ path: '' }])
    ;(withIcon.ui as { icon?: unknown }).icon = OpsIcon
    const rows = appPageSidebarItems(
      [withIcon, loaded('two', [{ path: '' }, { path: 'drift' }]), loaded('three', [{ path: 'a', section: 'Ops' }])],
      navIcon,
    )

    expect(rows.every((row) => row.icon !== undefined)).toBe(true)
  })

  it("uses the app's icon for a section, else the shell's", () => {
    const app = loaded(
      'rt',
      [
        { path: 'a', section: 'Operations' },
        { path: 'b', section: 'Financials' },
      ],
      [{ label: 'Operations', icon: OpsIcon }],
    )
    const [operations, financials] = appPageSidebarItems([app], navIcon)
    expect((operations?.icon as ReactElement).type).toBe(OpsIcon)
    expect(financials?.icon).toBe('nav:/app/rt#Financials')
  })

  it('lists nothing for an app with no navigable pages', () => {
    expect(appPageSidebarItems([loaded('none', [{ path: ':id' }])], navIcon)).toEqual([])
  })
})
