/**
 * Runnable example for ContainerDetailTabs.
 */
import { ContainerDetailTabs } from '@tetherto/mdk-react-devkit'
import { useState } from 'react'

export const ContainerDetailTabsExample = () => {
  const [activeTab, setActiveTab] = useState('layout')

  return (
    <ContainerDetailTabs
      activeTab={activeTab}
      onTabChange={setActiveTab}
      tabs={[
        { id: 'layout', label: 'Layout', content: <p>The socket grid.</p> },
        { id: 'power', label: 'Power Adjustment', content: <p>Pick miners, set a percentage.</p> },
        { id: 'charts', label: 'Charts', content: <p>Hash rate and power over time.</p> },
        { id: 'heatmap', label: 'Heatmap', content: <p>Inlet temperature per socket.</p> },
      ]}
    />
  )
}
