import type { LoadedAppUi } from '@tetherto/mdk-react-adapter'
import { MdkWordmark } from '@tetherto/mdk-react-devkit'

import { APP_NAME } from '../constants/env'

/**
 * The header's brand: the MDK lockup, then the name of the app the page belongs
 * to (pick it with `headerBrandApp`), or the shell's own name when no app is
 * picked.
 */
export const HeaderBrand = ({ app }: { app?: LoadedAppUi }) => {
  const name = (app?.app.displayName ?? '') || APP_NAME
  return (
    <span className="mdk-ui-shell-brand" title={name}>
      <MdkWordmark variant="lockup" size="md" className="mdk-ui-shell-brand__lockup" />
      <span className="mdk-ui-shell-brand__name">{name}</span>
    </span>
  )
}
