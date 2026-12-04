import { CoreAlert as Alert, Button, LiveIcon } from '@tetherto/mdk-react-devkit/primitives'
import type { ReactElement } from 'react'

import { DemoBlock } from '../components/demo-block'

export const AlertExample = (): ReactElement => {
  return (
    <section className="demo-section">
      <h2 className="demo-section__title">Alert</h2>
      <section className="demo-section__alerts">
        {/* All Types */}
        <section>
          <h3>All Types</h3>
          <div className="demo-section__alerts--content">
            <Alert type="success" title="Success Text" />
            <Alert type="info" title="Info Text" />
            <Alert type="warning" title="Warning Text" />
            <Alert type="error" title="Error Text" />
            <Alert type="accent" title="Accent Text" />
          </div>
        </section>

        {/* With Icons */}
        <section>
          <h3>With Icons</h3>
          <div className="demo-section__alerts--content">
            <Alert type="success" title="Success Tips" showIcon />
            <Alert type="info" title="Informational Notes" showIcon />
            <Alert type="warning" title="Warning" showIcon />
            <Alert type="error" title="Error" showIcon />
          </div>
        </section>

        {/* Closable */}
        <section>
          <h3>Closable</h3>
          <div className="demo-section__alerts--content">
            <Alert type="success" title="Success Title" closable />
            <Alert type="info" title="Info Title" closable />
            <Alert type="warning" title="Warning Title" closable />
            <Alert type="error" title="Error Title" closable />
          </div>
        </section>

        {/* With Description */}
        <section>
          <h3>With Description</h3>
          <div className="demo-section__alerts--content">
            <Alert
              type="success"
              title="Success Text"
              description="Success Description Success Description Success Description"
              showIcon
            />
            <Alert
              type="info"
              title="Info Text"
              description="Info Description Info Description Info Description"
              showIcon
            />
            <Alert
              type="warning"
              title="Warning Text"
              description="Warning Description Warning Description Warning Description"
              showIcon
            />
            <Alert
              type="error"
              title="Error Text"
              description="Error Description Error Description Error Description"
              showIcon
            />
          </div>
        </section>

        {/* With Action */}
        <section>
          <h3>With Action</h3>
          <div className="demo-section__alerts--content">
            <Alert
              type="success"
              title="Success Tips"
              showIcon
              action={<Button variant="link">UNDO</Button>}
              closable
            />
            <Alert
              type="warning"
              title="Warning Text"
              action={<Button variant="link">Done</Button>}
              closable
            />
            <Alert
              type="error"
              title="Error Text"
              description="Error Description Error Description Error Description"
              showIcon
              action={<Button>Details</Button>}
            />
          </div>
        </section>

        {/* Banner */}
        <section>
          <h3>Banner</h3>
          <div className="demo-section__alerts--content">
            <Alert type="warning" title="Warning text" banner />
            <Alert type="error" title="Error text" banner />
            <Alert type="info" title="Info text" banner showIcon />
            <Alert type="success" title="Success text" banner closable />
          </div>
        </section>

        {/* No Title (description only) */}
        <section>
          <h3>Description Only</h3>
          <div className="demo-section__alerts--content">
            <Alert
              type="info"
              description="This is a standalone description without a title."
              showIcon
            />
            <Alert
              type="warning"
              description="Something might need your attention here."
              showIcon
              closable
            />
          </div>
        </section>

        {/* Accent, with a larger icon */}
        <DemoBlock title="Accent, with a larger icon">
          <div className="demo-section__alerts--content">
            <Alert
              type="accent"
              role="status"
              title="Data Update Feed"
              description="Data as of 14:32 today. Refresh to sample the fleet again."
              showIcon
              icon={<LiveIcon />}
              iconSize={26}
              action={<Button variant="tertiary">Refresh</Button>}
            />
          </div>
        </DemoBlock>

        {/* Live region */}
        <section>
          <h3>Live region</h3>
          <div className="demo-section__alerts--content">
            <Alert
              type="error"
              title="Default — role=alert, aria-live=assertive"
              description="Interrupts the screen reader. For a message that appears in response to something the user just did."
              showIcon
            />
            <Alert
              role="status"
              type="warning"
              title='role="status" — aria-live=polite'
              description="Announced once the reader is idle, rather than cutting in."
              showIcon
            />
            <Alert
              role="none"
              type="info"
              title='role="none" — no live region at all'
              description="For a banner that is part of the page. Without this it is re-announced on every navigation."
              banner
              showIcon
            />
          </div>
        </section>
      </section>
    </section>
  )
}
