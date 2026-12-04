import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ContainerDetailTabs } from '../../components/container/container-detail-tabs'
import type { TabStrip } from '../use-active-tab-in-view'
import { scrollActiveTabIntoView } from '../use-active-tab-in-view'

type Span = { left: number; right: number }

/**
 * A tab strip from `left` to `right`, scrolled by `scrollLeft`, with its
 * active tab at `tab` (none when undefined). A plain object is all the
 * function asks for, which is the point of its structural type.
 */
const stubStrip = (strip: Span, tab: Span | undefined, scrollLeft = 0): TabStrip => {
  const active = tab ? { getBoundingClientRect: () => tab } : null
  return {
    scrollLeft,
    getBoundingClientRect: () => strip,
    querySelector: (selector: string) => (selector === '[data-state="active"]' ? active : null),
  }
}

describe('scrollActiveTabIntoView', () => {
  const STRIP = { left: 0, right: 300 }

  it("scrolls right just far enough to show a tab past the strip's right edge", () => {
    const list = stubStrip(STRIP, { left: 260, right: 360 }, 40)

    scrollActiveTabIntoView(list)

    expect(list.scrollLeft).toBe(100)
  })

  it("scrolls left just far enough to show a tab past the strip's left edge", () => {
    const list = stubStrip(STRIP, { left: -50, right: 50 }, 120)

    scrollActiveTabIntoView(list)

    expect(list.scrollLeft).toBe(70)
  })

  it('leaves the strip alone when the tab already shows in full', () => {
    const list = stubStrip(STRIP, { left: 100, right: 200 }, 30)

    scrollActiveTabIntoView(list)

    expect(list.scrollLeft).toBe(30)
  })

  it('leaves the strip alone when no tab is active', () => {
    const list = stubStrip(STRIP, undefined, 30)

    scrollActiveTabIntoView(list)

    expect(list.scrollLeft).toBe(30)
  })
})

describe('useActiveTabInView, through ContainerDetailTabs', () => {
  const TABS = [
    { id: 'layout', label: 'Layout', content: <p>grid</p> },
    { id: 'power', label: 'Power Adjustment', content: <p>power</p> },
    { id: 'heatmap', label: 'Heatmap', content: <p>heat</p> },
  ]

  /**
   * happy-dom lays nothing out, so every box is zero-wide and the strip would
   * never scroll on its own. The edges are stubbed instead: the strip is 300
   * wide and whichever tab is active sits past its right edge.
   */
  const stubLayout = () => {
    const scrolled: number[] = []
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const past = this.getAttribute('data-state') === 'active'
      return { left: past ? 400 : 0, right: past ? 500 : 300 } as DOMRect
    })
    vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'set').mockImplementation((value: number) => {
      scrolled.push(value)
    })
    return scrolled
  }

  const Harness = () => {
    const [activeTab, setActiveTab] = useState('layout')
    return <ContainerDetailTabs tabs={TABS} activeTab={activeTab} onTabChange={setActiveTab} />
  }

  it('brings the tab a link opened into view without the consumer wiring a ref', () => {
    const scrolled = stubLayout()

    render(<ContainerDetailTabs tabs={TABS} activeTab="heatmap" onTabChange={vi.fn()} />)

    expect(scrolled).toEqual([200])
    vi.restoreAllMocks()
  })

  it('follows the selection when the operator moves between tabs', async () => {
    const scrolled = stubLayout()
    render(<Harness />)
    scrolled.length = 0

    await userEvent.click(screen.getByRole('tab', { name: 'Heatmap' }))

    expect(scrolled.at(-1)).toBe(200)
    vi.restoreAllMocks()
  })
})
