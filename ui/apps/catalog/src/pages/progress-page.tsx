import { Button, Progress } from '@tetherto/mdk-react-devkit/primitives'
import { useState } from 'react'
import type { JSX } from 'react'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'

const STEP = 10

export const ProgressPage = (): JSX.Element => {
  const [value, setValue] = useState(40)

  return (
    <section className="demo-section">
      <DemoPageHeader
        title="Progress"
        description="An accessible progress bar: filled to value / max, or moving while the amount is unknown."
      />

      <DemoBlock title="Value" description={`${value} of 100`}>
        <Progress value={value} aria-label="Demo progress" />
        <div className="demo-section__button-row">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setValue((v) => Math.max(0, v - STEP))}
          >
            −{STEP}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setValue((v) => Math.min(100, v + STEP))}
          >
            +{STEP}
          </Button>
        </div>
      </DemoBlock>

      <DemoBlock title="Thin" description='size="thin" draws a 4px bar.'>
        <Progress value={65} size="thin" aria-label="Thin progress" />
      </DemoBlock>

      <DemoBlock title="Out of another total" description="12 of 40 miners rebooted.">
        <Progress value={12} max={40} aria-label="Miners rebooted" />
      </DemoBlock>

      <DemoBlock
        title="Indeterminate"
        description="value={null}: a segment slides along the track; with reduced motion, a dimmed full-width bar."
      >
        <Progress value={null} aria-label="Loading" />
      </DemoBlock>
    </section>
  )
}
