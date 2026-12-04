import { cn, Tabs, TabsContent, TabsList, TabsTrigger } from '@primitives'
import type { ReactNode } from 'react'
import { useActiveTabInView } from '../../../hooks/use-active-tab-in-view'

import './styles.scss'

/** The design's strip: labels underlined when active, not boxed. */
const TABS_VARIANT = 'underline'

export type ContainerDetailTab = {
  /** Stable id; also what a consumer puts in the URL. */
  id: string
  label: string
  /**
   * Shown but not selectable — for a tab the design calls for that this
   * deployment cannot serve yet. Leaving it visible and off says "not here",
   * where hiding it says "does not exist".
   */
  disabled?: boolean
  content: ReactNode
}

export type ContainerDetailTabsProps = {
  tabs: ContainerDetailTab[]
  /** The selected tab's id. */
  activeTab: string
  onTabChange: (tabId: string) => void
  /** Additional class names. */
  className?: string
}

/**
 * The tab strip of a container detail page — Layout, Power Adjustment, Charts,
 * Heatmap — and the panel below it.
 *
 * Controlled, and router-agnostic: the devkit carries no router, so the
 * consumer holds the active tab and decides whether it lives in the URL.
 *
 * The strip keeps its active tab in view itself. On a phone it is one row that
 * scrolls sideways, and a tab opened straight from a link would otherwise sit
 * past the right edge — which the consumer should not have to wire a ref for.
 *
 * @category navigation
 * @domain mining-operations
 * @kernelCapability device-telemetry
 * @tier agent-ready
 */
export const ContainerDetailTabs = ({
  tabs,
  activeTab,
  onTabChange,
  className,
}: ContainerDetailTabsProps) => {
  const listRef = useActiveTabInView(activeTab)

  return (
    <Tabs
      value={activeTab}
      onValueChange={onTabChange}
      className={cn('mdk-container-detail-tabs', className)}
    >
      {/* `Tabs` does not share its variant with its children — the list and each
        trigger style themselves — so the variant goes on all of them or the
        strip silently falls back to the default look with no underline. */}
      <TabsList ref={listRef} variant={TABS_VARIANT}>
        {tabs.map(({ id, label, disabled }) => (
          <TabsTrigger key={id} value={id} variant={TABS_VARIANT} disabled={disabled === true}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map(({ id, content }) => (
        <TabsContent key={id} value={id}>
          {content}
        </TabsContent>
      ))}
    </Tabs>
  )
}

ContainerDetailTabs.displayName = 'ContainerDetailTabs'
