import { defineMdkApp, MDK_APP_PANEL_SLOT } from '@tetherto/mdk-react-adapter'

import { OverviewPage, SummaryHomePanel } from './pages/overview-page'
import './styles.css'

// Broken on purpose: the hottest page is never mounted, so the built UI never calls the route.
export default defineMdkApp({
  id: 'com.example.thermal',
  displayName: 'thermal',
  routes: [{ path: '', component: OverviewPage }],
  panels: [{ id: 'summary', slot: MDK_APP_PANEL_SLOT.HOME, component: SummaryHomePanel }],
})
