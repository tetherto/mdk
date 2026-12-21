import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { HeaderStatsBar } from '../header-stats-bar'
import { overflowEdgesOf } from '../use-overflow-edges'

describe('HeaderStatsBar', () => {
  describe('rendering', () => {
    it('renders the wrapper with the base class', () => {
      const { container } = render(
        <HeaderStatsBar>
          <span data-testid="child">a</span>
        </HeaderStatsBar>,
      )

      expect(container.querySelector('.mdk-header-stats-bar')).toBeInTheDocument()
    })

    it('renders each provided child', () => {
      render(
        <HeaderStatsBar>
          <span data-testid="child-1">A</span>
          <span data-testid="child-2">B</span>
          <span data-testid="child-3">C</span>
        </HeaderStatsBar>,
      )

      expect(screen.getByTestId('child-1')).toBeInTheDocument()
      expect(screen.getByTestId('child-2')).toBeInTheDocument()
      expect(screen.getByTestId('child-3')).toBeInTheDocument()
    })
  })

  describe('dividers', () => {
    it('renders one divider per rendered child', () => {
      const { container } = render(
        <HeaderStatsBar>
          <span>A</span>
          <span>B</span>
          <span>C</span>
        </HeaderStatsBar>,
      )

      expect(container.querySelectorAll('.mdk-header-stats-bar__divider')).toHaveLength(3)
    })

    it('renders a single divider when there is only one child', () => {
      const { container } = render(
        <HeaderStatsBar>
          <span>only</span>
        </HeaderStatsBar>,
      )

      expect(container.querySelectorAll('.mdk-header-stats-bar__divider')).toHaveLength(1)
    })

    it('filters out falsy children before counting dividers', () => {
      const { container } = render(
        <HeaderStatsBar>
          <span>A</span>
          {false}
          {null}
          <span>B</span>
        </HeaderStatsBar>,
      )

      expect(container.querySelectorAll('.mdk-header-stats-bar__divider')).toHaveLength(2)
    })

    it('renders no dividers when every child is falsy', () => {
      const { container } = render(
        <HeaderStatsBar>
          {false}
          {null}
        </HeaderStatsBar>,
      )

      expect(container.querySelectorAll('.mdk-header-stats-bar__divider')).toHaveLength(0)
    })
  })

  describe('className', () => {
    it('merges a custom className with the base class', () => {
      const { container } = render(
        <HeaderStatsBar className="custom">
          <span>x</span>
        </HeaderStatsBar>,
      )

      const wrapper = container.querySelector('.mdk-header-stats-bar')
      expect(wrapper).toHaveClass('mdk-header-stats-bar')
      expect(wrapper).toHaveClass('custom')
    })

    it('renders without a className', () => {
      const { container } = render(
        <HeaderStatsBar>
          <span>x</span>
        </HeaderStatsBar>,
      )

      const wrapper = container.querySelector('.mdk-header-stats-bar')
      expect(wrapper?.className).not.toContain('undefined')
    })
  })

  // The strip hides its scrollbar, so without this it reads as cut off
  // rather than scrollable: four boxes need about 1150px of window, and a
  // 1024px one already hides the last of them.
  describe('overflow', () => {
    const measured = ['scrollWidth', 'clientWidth', 'scrollLeft'] as const
    const originals = new Map<string, PropertyDescriptor | undefined>()

    /** Widths the layout would give the strip; happy-dom measures everything as 0. */
    const measureAs = (scrollWidth: number, clientWidth: number, scrollLeft = 0): void => {
      const widths = { scrollWidth, clientWidth, scrollLeft }
      for (const prop of measured) {
        originals.set(prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop))
        Object.defineProperty(HTMLElement.prototype, prop, {
          configurable: true,
          get: () => widths[prop],
        })
      }
    }

    afterEach(() => {
      for (const prop of measured) {
        const original = originals.get(prop)
        if (original === undefined) delete (HTMLElement.prototype as Record<string, unknown>)[prop]
        else Object.defineProperty(HTMLElement.prototype, prop, original)
      }
      originals.clear()
    })

    const renderStrip = () =>
      render(
        <HeaderStatsBar>
          <span>Miners</span>
          <span>Hashrate</span>
        </HeaderStatsBar>,
      ).container.querySelector('.mdk-header-stats-bar')

    it('fades the far edge and takes a tab stop when the content runs past it', () => {
      measureAs(835, 369)

      const strip = renderStrip()

      expect(strip).toHaveAttribute('data-overflow', 'end')
      expect(strip).toHaveAttribute('tabindex', '0')
    })

    it('fades the near edge once scrolled to the far one', () => {
      measureAs(835, 369, 466)

      expect(renderStrip()).toHaveAttribute('data-overflow', 'start')
    })

    it('fades both edges in between', () => {
      measureAs(835, 369, 200)

      expect(renderStrip()).toHaveAttribute('data-overflow', 'both')
    })

    it('fades neither edge, and takes no tab stop, when everything fits', () => {
      measureAs(835, 835)

      const strip = renderStrip()

      expect(strip).toHaveAttribute('data-overflow', 'none')
      expect(strip).not.toHaveAttribute('tabindex')
    })

    it('names the strip for a reader that lands on it', () => {
      measureAs(835, 369)

      expect(renderStrip()).toHaveAccessibleName('Site statistics')
    })

    it('takes the name the caller gives it', () => {
      const { container } = render(
        <HeaderStatsBar label="Fleet totals">
          <span>Miners</span>
        </HeaderStatsBar>,
      )

      expect(container.querySelector('.mdk-header-stats-bar')).toHaveAccessibleName('Fleet totals')
    })
  })
})

describe('overflowEdgesOf', () => {
  it('reports no overflow when the content fits', () => {
    expect(overflowEdgesOf({ scrollWidth: 835, clientWidth: 835, scrollLeft: 0 })).toBe('none')
  })

  it('treats a sub-pixel difference as a fit', () => {
    expect(overflowEdgesOf({ scrollWidth: 835.4, clientWidth: 835, scrollLeft: 0 })).toBe('none')
  })

  it('reads a right-to-left strip, where scrollLeft counts negative', () => {
    expect(overflowEdgesOf({ scrollWidth: 835, clientWidth: 369, scrollLeft: -466 })).toBe('start')
    expect(overflowEdgesOf({ scrollWidth: 835, clientWidth: 369, scrollLeft: -200 })).toBe('both')
  })

  it('counts a scroll a fraction short of the end as at the end', () => {
    expect(overflowEdgesOf({ scrollWidth: 835, clientWidth: 369, scrollLeft: 465.5 })).toBe('start')
  })
})
