import type { LoadedAppUi } from '@tetherto/mdk-react-adapter'
import { MdkAppProvider } from '@tetherto/mdk-react-adapter'
import { ErrorBoundary } from '@tetherto/mdk-react-devkit'
import { Suspense } from 'react'

/**
 * The middle of the dashboard header: the `header` an app ships (for example
 * its `HeaderStatsBar`), inside the app's `MdkAppProvider` so its queries reach
 * the app's own routes. It is the app's code, so it gets its own error
 * boundary and its own Suspense boundary: a header that throws, or suspends
 * while a lazy component or its data loads, leaves the slot empty instead of
 * taking the shell down or holding it up. Nothing renders when no app is
 * picked or the app ships no `header`.
 */
export const AppHeaderContent = ({ app }: { app?: LoadedAppUi }) => {
  const Header = app?.ui.header
  if (!app || !Header) return null
  return (
    // Keyed by app: moving to another app's pages starts with a fresh boundary.
    <MdkAppProvider key={app.app.name} app={app.app}>
      {/* An empty element, not null: ErrorBoundary shows its error card for a
          falsy fallback, and the header has no room for one. */}
      <ErrorBoundary componentName={`${app.app.displayName} header`} fallback={<></>}>
        <Suspense fallback={null}>
          <Header />
        </Suspense>
      </ErrorBoundary>
    </MdkAppProvider>
  )
}
