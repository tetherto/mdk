import { AlarmsBellButton } from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'
import { useDemoToast } from '../utils/use-demo-toast'

export const AlarmsBellButtonPage = (): JSX.Element => {
  const { showToast, ToasterSlot } = useDemoToast()

  return (
    <section className="demo-section">
      <DemoPageHeader
        title="Alarms Bell Button"
        description="Top-bar bell trigger with a 2×2 severity grid: critical and high on top, medium and warning below. The critical count blinks while above 0. Counts are caller-provided so the button stays domain-agnostic."
      />

      <DemoBlock
        title="All severities populated"
        description="Click the bell to open an alerts panel — here the click fires a toast."
      >
        <AlarmsBellButton
          counts={{ critical: 171, high: 72, medium: 322, warning: 15 }}
          onClick={() =>
            showToast('Open alerts panel', { variant: 'info', description: 'Click handler fired.' })
          }
        />
      </DemoBlock>

      <DemoBlock
        title="Critical only"
        description="Omitted severities show as 0 rather than an empty cell, so a blank never reads as missing data."
      >
        <AlarmsBellButton counts={{ critical: 3 }} />
      </DemoBlock>

      <DemoBlock title="Loading" description="While counts are fetched, every cell shows a dash.">
        <AlarmsBellButton counts={{}} loading />
      </DemoBlock>

      <DemoBlock
        title="No active alarms"
        description="When all severity counts are missing, the grid is dropped and only the bell shows."
      >
        <AlarmsBellButton counts={{}} />
      </DemoBlock>

      <ToasterSlot />
    </section>
  )
}
