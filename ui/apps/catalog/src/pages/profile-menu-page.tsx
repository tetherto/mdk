import { ClockIcon } from '@radix-ui/react-icons'
import { SignOutIcon } from '@tetherto/mdk-react-devkit/primitives'
import { ProfileMenu } from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'
import { useDemoToast } from '../utils/use-demo-toast'

export const ProfileMenuPage = (): JSX.Element => {
  const { showToast, ToasterSlot } = useDemoToast()

  return (
    <section className="demo-section">
      <DemoPageHeader
        title="Profile Menu"
        description="Top-bar profile dropdown. Wraps the core DropdownMenu primitive with the user-avatar icon; items are caller-provided so the surface stays application-driven."
      />

      <DemoBlock
        title="Single sign-out item (default shape)"
        description="The simplest contract — one destructive action."
      >
        <ProfileMenu
          items={[
            {
              label: 'Sign Out',
              icon: <SignOutIcon />,
              danger: true,
              onSelect: () => showToast('Signed out', { variant: 'success' }),
            },
          ]}
        />
      </DemoBlock>

      <DemoBlock
        title="Account menu"
        description="Identity row (email, role) on top, the timezone under a Timezone overline, Sign Out, and the version as the footer."
      >
        <ProfileMenu
          identity={{ primary: 'operator@miningos.io', role: 'Admin' }}
          footer="1.8.0 · 5cf81f4"
          items={[
            {
              overline: 'Timezone',
              label: 'America/Campo_Grande',
              icon: <ClockIcon />,
              onSelect: () => showToast('Open timezone picker'),
            },
            {
              label: 'Sign Out',
              icon: <SignOutIcon />,
              onSelect: () => showToast('Signed out', { variant: 'success' }),
            },
          ]}
        />
      </DemoBlock>

      <ToasterSlot />
    </section>
  )
}
