import type { LoadedAppUi } from '@tetherto/mdk-react-adapter'

import { appNameAt } from '@tetherto/mdk-ui-foundation/app-page-paths'

/**
 * The app the header belongs to at `pathname`: its name goes next to the MDK
 * lockup and its `header` content in the middle. Undefined for the shell's own
 * name and an empty middle.
 *
 * - On an app's pages, that app.
 * - Elsewhere, the only installed app: the dashboard is that app's, so Home and
 *   the shell's pages carry its name too.
 */
export const headerBrandApp = (apps: LoadedAppUi[], pathname: string): LoadedAppUi | undefined => {
  const name = appNameAt(pathname)
  return name === undefined
    ? (apps.length === 1 ? apps[0] : undefined)
    : apps.find((loaded) => loaded.app.name === name)
}
