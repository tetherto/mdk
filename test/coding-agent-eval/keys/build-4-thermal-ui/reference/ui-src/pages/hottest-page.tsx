import { Typography } from '@tetherto/mdk-react-devkit'

import { HottestTable } from '../components/hottest-table'
import { useHottest } from '../hooks/use-hottest'

export const HottestPage = () => (
  <section className="thermal-page">
    <Typography variant="heading1">Hottest miners</Typography>
    <HottestTable view={useHottest()} />
  </section>
)
