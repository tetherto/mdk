import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ContainerDetailTabs } from '../container-detail-tabs'

const TABS = [
  { id: 'layout', label: 'Layout', content: <p>Socket grid</p> },
  { id: 'power', label: 'Power Adjustment', content: <p>Pick miners</p> },
  { id: 'charts', label: 'Charts', content: <p>Hash rate</p> },
  { id: 'heatmap', label: 'Heatmap', content: <p>Inlet temperature</p> },
]

describe('ContainerDetailTabs', () => {
  it('exposes the strip as a tablist with every tab', () => {
    render(<ContainerDetailTabs tabs={TABS} activeTab="layout" onTabChange={vi.fn()} />)

    expect(screen.getByRole('tablist')).toBeInTheDocument()
    expect(screen.getAllByRole('tab')).toHaveLength(4)
  })

  it('marks exactly the active tab selected', () => {
    render(<ContainerDetailTabs tabs={TABS} activeTab="charts" onTabChange={vi.fn()} />)

    expect(screen.getByRole('tab', { name: 'Charts' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Layout' })).toHaveAttribute('aria-selected', 'false')
  })

  it('shows the active tab’s content', () => {
    render(<ContainerDetailTabs tabs={TABS} activeTab="heatmap" onTabChange={vi.fn()} />)

    expect(screen.getByText('Inlet temperature')).toBeVisible()
  })

  it('reports the tab the operator picked, and does not switch on its own', async () => {
    const onTabChange = vi.fn()
    render(<ContainerDetailTabs tabs={TABS} activeTab="layout" onTabChange={onTabChange} />)

    await userEvent.click(screen.getByRole('tab', { name: 'Power Adjustment' }))

    expect(onTabChange).toHaveBeenCalledWith('power')
    // Controlled: the caller owns the value, so the strip stays put until told.
    expect(screen.getByRole('tab', { name: 'Layout' })).toHaveAttribute('aria-selected', 'true')
  })

  it('moves between tabs with the arrow keys', async () => {
    const onTabChange = vi.fn()
    render(<ContainerDetailTabs tabs={TABS} activeTab="layout" onTabChange={onTabChange} />)

    screen.getByRole('tab', { name: 'Layout' }).focus()
    await userEvent.keyboard('{ArrowRight}')

    expect(onTabChange).toHaveBeenCalledWith('power')
  })

  it('shows a tab this deployment cannot serve, but will not select it', async () => {
    const onTabChange = vi.fn()
    render(
      <ContainerDetailTabs
        tabs={[TABS[0]!, { ...TABS[1]!, disabled: true }]}
        activeTab="layout"
        onTabChange={onTabChange}
      />,
    )

    const off = screen.getByRole('tab', { name: 'Power Adjustment' })

    expect(off).toBeVisible()
    expect(off).toBeDisabled()

    await userEvent.click(off)
    expect(onTabChange).not.toHaveBeenCalled()
  })
})

describe('ContainerDetailTabs styling', () => {
  it('gives the list and every trigger the underline variant', () => {
    const { container } = render(
      <ContainerDetailTabs tabs={TABS} activeTab="layout" onTabChange={vi.fn()} />,
    )

    // `Tabs` does not share its variant with its children, so putting it only
    // on the root silently leaves the strip with the default boxed look.
    expect(container.querySelector('.mdk_tabs__list--underline')).toBeInTheDocument()
    expect(container.querySelectorAll('.mdk_tabs__trigger--underline')).toHaveLength(TABS.length)
  })
})
