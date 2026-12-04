import { defineMdkApp, MDK_APP_PANEL_SLOT } from '@tetherto/mdk-react-adapter'

import { HottestPage } from './pages/hottest-page'
import { OverviewPage, SummaryHomePanel } from './pages/overview-page'
import './styles.css'

export default defineMdkApp({
  id: 'com.example.thermal',
  displayName: 'thermal',
  routes: [
    { path: '', component: OverviewPage },
    { path: 'hottest', component: HottestPage },
  ],
  panels: [{ id: 'summary', slot: MDK_APP_PANEL_SLOT.HOME, component: SummaryHomePanel }],
})
