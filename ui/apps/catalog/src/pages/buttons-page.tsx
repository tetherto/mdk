import { Button, ExpandIcon } from '@tetherto/mdk-react-devkit/primitives'
import { DownloadIcon, PlusIcon } from '@radix-ui/react-icons'
import { Link } from 'react-router'

import { DemoBlock } from '../components/demo-block'

import type { JSX } from 'react'

export const ButtonsPage = (): JSX.Element => {
  return (
    <section className="demo-section">
      <h2 className="demo-section__title">Buttons</h2>
      <div className="demo-section__column">
        <div>
          <p className="demo-section__label">Buttons - Default & Hover</p>
          <div className="demo-section__buttons">
            <Button variant="primary">Primary</Button>
            <Button variant="primary" icon={<PlusIcon />} iconPosition="left">
              Primary
            </Button>
            <Button variant="primary" loading />
            <Button variant="danger">Danger</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="secondary" icon={<PlusIcon />} iconPosition="left">
              Secondary
            </Button>
            <Button variant="secondary" loading />
            <Button variant="tertiary">Tertiary</Button>
            <Button variant="link">Link</Button>
            <Button variant="icon" icon={<PlusIcon />} iconPosition="left" />
            <Button variant="ghost" aria-label="Expand" icon={<ExpandIcon />} />
            <Button variant="ghost">Ghost</Button>
          </div>
        </div>
        <div>
          <p className="demo-section__label">Buttons - Disabled</p>
          <div className="demo-section__buttons">
            <Button variant="primary" disabled>
              Primary
            </Button>
            <Button variant="primary" icon={<PlusIcon />} iconPosition="left" disabled>
              Primary
            </Button>
            <Button variant="primary" loading disabled />
            <Button variant="danger" disabled>
              Danger
            </Button>
            <Button variant="secondary" disabled>
              Secondary
            </Button>
            <Button variant="secondary" icon={<PlusIcon />} iconPosition="left" disabled>
              Secondary
            </Button>
            <Button variant="secondary" loading disabled />
            <Button variant="tertiary" disabled>
              Tertiary
            </Button>
            <Button variant="link" disabled>
              Link
            </Button>
            <Button variant="icon" disabled icon={<PlusIcon />} iconPosition="left" />
            <Button variant="ghost" aria-label="Expand" disabled icon={<ExpandIcon />} />
          </div>
        </div>
        <DemoBlock
          title="Buttons as links (asChild)"
          description="Each one is a real router link, so middle-click and “open in new tab” work. The disabled ones are aria-disabled, and their clicks, Enter included, are blocked."
        >
          <div className="demo-section__buttons">
            <Button asChild variant="primary">
              <Link to="../action-button">Action Button</Link>
            </Button>
            <Button asChild variant="secondary" icon={<DownloadIcon />}>
              <Link to="../export-button">Export Button</Link>
            </Button>
            <Button asChild variant="tertiary">
              <Link to="../action-button">Tertiary</Link>
            </Button>
            <Button asChild variant="link">
              <Link to="../export-button">Open the Export Button</Link>
            </Button>
            <Button asChild variant="secondary" disabled>
              <Link to="../action-button">Disabled</Link>
            </Button>
            <Button asChild variant="link" disabled>
              <Link to="../export-button">Disabled link</Link>
            </Button>
          </div>
        </DemoBlock>
        <div>
          <p className="demo-section__label">Buttons - Sizes</p>
          {/* A sized button is a fixed height, so its label has to fit in one:
              the long one is here on purpose — it used to wrap to two lines
              and spill over both edges of a small button. */}
          <div className="demo-section__buttons">
            <Button variant="secondary" size="sm">
              Small
            </Button>
            <Button variant="secondary" size="md">
              Medium
            </Button>
            <Button variant="secondary" size="lg">
              Large
            </Button>
            <Button variant="primary" size="sm">
              Inlet temperature
            </Button>
            <Button variant="secondary" size="sm" icon={<PlusIcon />} iconPosition="left">
              Small with an icon
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
