import { ContainerCard, RackTable } from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'
import { DemoBlock } from '../../components/demo-block'
import { DemoPageHeader } from '../../components/demo-page-header'
import { PowerControlsDemo } from './demo-helpers'
import { exampleCard } from './fixtures'

/** The site-overview surface: a container as a card, and the commands it carries. */
export const ContainerOverviewPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Overview"
      description="How a container appears on a site overview: its racks and status counts as a card, with the power commands an operator can send without opening it."
    />

    <DemoBlock
      title="Container Card"
      description="A container on a site overview. The title is a link; a click anywhere else on the card calls onOpen — but not on anything in the controls slot."
    >
      {/* As a site overview lays them out, so the card is at its real width. */}
      <div className="mdk-container-card-grid">
        <ContainerCard
          card={exampleCard}
          href="#/containers/container-1"
          onOpen={() => console.log('open container-1')}
          controls={<PowerControlsDemo enabled />}
        />
        <ContainerCard
          card={{ ...exampleCard, id: 'container-2', name: 'Container 2' }}
          href="#/containers/container-2"
          onOpen={() => console.log('open container-2')}
          controls={<PowerControlsDemo enabled={false} />}
        />
      </div>
    </DemoBlock>

    <DemoBlock
      title="Group Card"
      description="The same card speaking a group's vocabulary: rackHeader relabels the first column, and the controls slot carries the unsupported state."
    >
      <div className="mdk-container-card-grid">
        <ContainerCard
          card={{ ...exampleCard, id: 'group-1', name: 'Group 1', model: 'Mining group' }}
          href="#/groups/group-1"
          rackHeader="Group"
          onOpen={() => console.log('open group-1')}
          controls={
            <PowerControlsDemo enabled={false} controlsSupported={false} unitNoun="group" />
          }
        />
      </div>
    </DemoBlock>

    <DemoBlock
      title="Power Command Controls — commands on"
      description="A pick opens a confirmation; nothing is sent until Apply."
    >
      <PowerControlsDemo enabled />
    </DemoBlock>

    <DemoBlock
      title="Power Command Controls — commands off"
      description="Both selects are disabled, the wrapper shows cursor: not-allowed and a title on hover, and a visually hidden hint carries the reason to assistive tech."
    >
      <PowerControlsDemo enabled={false} />
    </DemoBlock>

    <DemoBlock
      title="Power Command Controls — unsupported unit"
      description="A mining group has no controls at all, so the reason stands in their place rather than two permanently disabled selects — which would read as a site-wide outage."
    >
      <PowerControlsDemo enabled={false} controlsSupported={false} unitNoun="group" />
    </DemoBlock>

    <DemoBlock title="Rack Table" description="The racks of one container, on their own.">
      <RackTable racks={exampleCard.racks} />
    </DemoBlock>
  </section>
)
