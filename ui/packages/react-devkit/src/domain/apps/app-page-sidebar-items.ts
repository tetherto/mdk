import type { LoadedAppUi, MdkAppRoute } from '@tetherto/mdk-react-adapter'
import { buildAppPagePath, isAppIndexPath } from '@tetherto/mdk-ui-foundation'
import { createElement } from 'react'

import type { SidebarMenuItem } from '@primitives'

// Deep links (`:param`, `*`) need a value only another page can give them.
const isNavigable = (route: MdkAppRoute): boolean => !route.hidden && !/[:*]/.test(route.path)

/** The shell's nav icon for a sidebar id. */
type NavIcon = (path: string) => SidebarMenuItem['icon']

type AppPage = {
  route: MdkAppRoute
  item: SidebarMenuItem
}

/**
 * Groups an app's pages by their `section`, in the order each section first
 * appears, with the icon the app gives it (else `icon`). Pages without a
 * section stay where they are, between the groups. A section's pages carry no
 * icon of their own: the section's stands for them.
 */
const groupBySection = ({ app, ui }: LoadedAppUi, pages: AppPage[], icon: NavIcon): SidebarMenuItem[] => {
  const sections = new Map<string, SidebarMenuItem[]>()
  return pages.flatMap<SidebarMenuItem>(({ route, item }) => {
    if (route.section === undefined) return [item]
    const page = { id: item.id, label: item.label }
    const items = sections.get(route.section)
    if (items) {
      items.push(page)
      return []
    }
    const group = [page]
    sections.set(route.section, group)
    // Not a page path: clicking a section opens its first page.
    const id = `${buildAppPagePath(app.name)}#${route.section}`
    const Icon = ui.sections?.find((section) => section.label === route.section)?.icon
    return [{ id, label: route.section, icon: Icon ? createElement(Icon) : icon(id), items: group }]
  })
}

/**
 * Sidebar entries for the installed apps: one entry for an app with one page,
 * a group named after the app for one with several, with a nested group per
 * route `section`. When only one app is installed and it has sections, its
 * sections are top-level entries instead: the app is the dashboard's subject,
 * and wrapping everything in its name would only add a level.
 *
 * @category navigation
 * @domain mining-operations
 * @tier advanced
 */
export const appPageSidebarItems = (apps: LoadedAppUi[], icon: NavIcon): SidebarMenuItem[] =>
  apps.flatMap((loaded) => {
    const { app, ui } = loaded
    const pages: AppPage[] = ui.routes.filter(isNavigable).map((route) => {
      const id = buildAppPagePath(app.name, route.path)
      // No icon. The shell has never heard of this page, so `icon` would hand
      // back the same fallback glyph for every one of them — and a column of
      // identical icons beside differing labels is worse than none: it reads
      // as a rendering fault, and it makes the shell's own pages, which do
      // have their own icons, look like part of the app's group.
      return { route, item: { id, label: route.label ?? (isAppIndexPath(route.path) ? app.displayName : route.path) } }
    })

    const [first] = pages
    if (!first) return []
    const grouped = groupBySection(loaded, pages, icon)
    if (apps.length === 1 && pages.some(({ route }) => route.section !== undefined)) {
      // These rows sit at depth 0, where a collapsed sidebar draws no label.
      // The sections already carry an icon; the unsectioned pages among them
      // are promoted to the top level here, so they need one too or they
      // render as blank buttons.
      return grouped.map((item) =>
        item.items === undefined ? { ...item, icon: item.icon ?? icon(item.id) } : item,
      )
    }
    // Always something: a collapsed sidebar renders no label on a top-level
    // row, so a row without an icon is a blank button — and the shell starts
    // collapsed on phones. The app's own icon when it ships one, else the
    // shell's fallback, which is not Home's glyph.
    const appIcon = ui.icon ? createElement(ui.icon) : icon(buildAppPagePath(app.name))
    if (pages.length === 1) {
      return [{ ...first.item, label: first.route.label ?? app.displayName, icon: appIcon }]
    }
    return [{ id: first.item.id, label: app.displayName, icon: appIcon, items: grouped }]
  })
