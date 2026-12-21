import { describe, expect, it } from 'vitest'

import { CHART_COLORS, COLOR, UNITS } from '@tetherto/mdk-react-devkit/primitives'
import {
  autoscaleProvider,
  buildTooltipContent,
  formatShowsTimeOfDay,
  formatTimeTickMark,
  getTooltipPosition,
  getVisibleDataPointsForTimeline,
  padEdgeTickLabel,
} from '../line-chart.utils'

describe('getTooltipPosition', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { value: 1000, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, writable: true })
  })

  it('positions tooltip to the right of cursor by default', () => {
    const result = getTooltipPosition(100, 100, 200, 100)

    expect(result.left).toBeGreaterThan(100)
    expect(result.top).toBe(110)
  })

  it('positions tooltip to the left when not enough space on right', () => {
    const result = getTooltipPosition(900, 100, 200, 100, 10)

    expect(result.left).toBeLessThan(900)
  })

  it('positions tooltip above cursor when not enough space below', () => {
    const result = getTooltipPosition(100, 750, 200, 100, 10)

    expect(result.top).toBeLessThan(750)
  })

  it('constrains tooltip to left edge', () => {
    const result = getTooltipPosition(10, 100, 200, 100, 5)

    expect(result.left).toBeGreaterThanOrEqual(5)
  })

  it('constrains tooltip to right edge', () => {
    const result = getTooltipPosition(990, 100, 300, 100, 5)

    expect(result.left + 300).toBeLessThanOrEqual(1000)
  })

  it('constrains tooltip to top edge', () => {
    const result = getTooltipPosition(100, 10, 200, 100, 5)

    expect(result.top).toBeGreaterThanOrEqual(5)
  })

  it('centers tooltip when too wide for viewport', () => {
    const result = getTooltipPosition(100, 100, 1200, 100, 10)

    expect(result.left).toBeGreaterThanOrEqual(10)
  })

  it('uses custom offset', () => {
    const customOffset = 20
    const result = getTooltipPosition(100, 100, 200, 100, customOffset)

    expect(result.left).toBe(100 + customOffset)
  })
})

describe('autoscaleProvider', () => {
  it('returns null when original returns null', () => {
    const original = () => null
    const provider = autoscaleProvider(false)

    expect(provider(original)).toBe(null)
  })

  it('adds padding when min equals max (integer)', () => {
    const original = () => ({
      priceRange: { minValue: 10, maxValue: 10 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBeLessThan(10)
    expect(result?.priceRange.maxValue).toBeGreaterThan(10)
  })

  it('adds padding when min equals max (float)', () => {
    const original = () => ({
      priceRange: { minValue: 10.5, maxValue: 10.5 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBeLessThan(10.5)
    expect(result?.priceRange.maxValue).toBeGreaterThan(10.5)
  })

  it('keeps a flat positive series above zero, whatever its magnitude', () => {
    // Site power in MW: a flat 0.0351 used to pick up an absolute 1.2 of
    // padding and render an axis from -1.16 to 1.24 for a quantity that
    // cannot go negative.
    const original = () => ({
      priceRange: { minValue: 0.0351, maxValue: 0.0351 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBeGreaterThan(0)
    expect(result?.priceRange.minValue).toBeLessThan(0.0351)
    expect(result?.priceRange.maxValue).toBeGreaterThan(0.0351)
  })

  it('bands a flat series sitting at zero above the axis floor, not around it', () => {
    // Zero is the one value with no magnitude to scale the band from, so it
    // falls back to an absolute one. Spread either side of the reading, that
    // put a site idling at 0 MW on an axis running from -1.2 to 1.2.
    const original = () => ({
      priceRange: { minValue: 0, maxValue: 0 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBe(0)
    expect(result?.priceRange.maxValue).toBeGreaterThan(0)
  })

  it('starts a flat zero series at zero when beginAtZero is true', () => {
    const original = () => ({
      priceRange: { minValue: 0, maxValue: 0 },
    })
    const provider = autoscaleProvider(true)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBe(0)
  })

  it('keeps the band below a flat negative series', () => {
    const original = () => ({
      priceRange: { minValue: -5, maxValue: -5 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBeLessThan(-5)
    expect(result?.priceRange.maxValue).toBeLessThan(0)
    expect(result?.priceRange.maxValue).toBeGreaterThan(-5)
  })

  it('sets min to 0 when beginAtZero is true', () => {
    const original = () => ({
      priceRange: { minValue: 5, maxValue: 10 },
    })
    const provider = autoscaleProvider(true)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBe(0)
    expect(result?.priceRange.maxValue).toBe(10)
  })

  it('keeps negative min when beginAtZero is true', () => {
    const original = () => ({
      priceRange: { minValue: -5, maxValue: 10 },
    })
    const provider = autoscaleProvider(true)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBe(-5)
  })

  it('adds margins to result', () => {
    const original = () => ({
      priceRange: { minValue: 5, maxValue: 10 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.margins).toBeDefined()
    expect(result?.margins?.above).toBe(0.3)
    expect(result?.margins?.below).toBe(0.2)
  })

  it('preserves range when not flat', () => {
    const original = () => ({
      priceRange: { minValue: 0, maxValue: 100 },
    })
    const provider = autoscaleProvider(false)

    const result = provider(original)

    expect(result?.priceRange.minValue).toBe(0)
    expect(result?.priceRange.maxValue).toBe(100)
  })
})

describe('buildTooltipContent', () => {
  /**
   * One dataset's worth of wiring, so a test says what it is about rather than
   * rebuilding three maps each time.
   */
  const tooltipFor = (
    dataset: Record<string, unknown>,
    point: Record<string, unknown>,
    params: Record<string, unknown> = {},
  ): HTMLDivElement => {
    const seriesApi = {} as any
    const seriesToDatasetMap = new Map([[seriesApi, dataset]]) as any
    const seriesData = new Map([[seriesApi, point]]) as any
    const host = document.createElement('div')
    const content = buildTooltipContent({ seriesData, seriesToDatasetMap, ...params } as any)
    if (content) host.appendChild(content)
    return host
  }

  it('builds tooltip content for visible datasets', () => {
    const host = tooltipFor(
      { label: 'Series 1', visible: true, borderColor: COLOR.RED },
      { time: 1234567890, value: 42 },
    )

    expect(host.textContent).toContain('Series 1')
    expect(host.textContent).toContain('42')
    expect(host.innerHTML).toContain(COLOR.RED)
  })

  it('skips invisible datasets', () => {
    const host = tooltipFor(
      { label: 'Invisible', visible: false, borderColor: COLOR.RED },
      { time: 1234567890, value: 42 },
    )

    expect(host.textContent).not.toContain('Invisible')
  })

  it('uses custom yTicksFormatter', () => {
    const host = tooltipFor(
      { label: 'Series', visible: true, borderColor: CHART_COLORS.green },
      { time: 1234567890, value: 123.456 },
      { yTicksFormatter: (v: number) => v.toFixed(2) },
    )

    expect(host.textContent).toContain('123.46')
  })

  it('appends unit to value', () => {
    const host = tooltipFor(
      { label: 'Hashrate', visible: true, borderColor: CHART_COLORS.blue },
      { time: 1234567890, value: 100 },
      { unit: UNITS.HASHRATE_TH_S },
    )

    expect(host.textContent).toContain(`100 ${UNITS.HASHRATE_TH_S}`)
  })

  it('shows date when showDateInTooltip is true', () => {
    const host = tooltipFor(
      { label: 'Series', visible: true, borderColor: CHART_COLORS.purple },
      { time: 1704067200, value: 50 },
      { showDateInTooltip: true },
    )

    expect(host.textContent).toContain('01-01-2024')
  })

  it('returns null when no visible series or crosshair point', () => {
    expect(
      buildTooltipContent({ seriesData: new Map(), seriesToDatasetMap: new Map() } as any),
    ).toBeNull()
  })

  it('includes series when visible is undefined (default visible)', () => {
    const host = tooltipFor(
      { label: 'Network Hashrate', borderColor: COLOR.COLD_ORANGE },
      { time: 1704067200, value: 38_000_000_000_000 },
      { yTicksFormatter: () => `38 ${UNITS.HASHRATE_EH_S}` },
    )

    expect(host.textContent).toContain('Network Hashrate')
    expect(host.textContent).toContain(`38 ${UNITS.HASHRATE_EH_S}`)
  })

  it('does not duplicate unit when yTicksFormatter already includes it', () => {
    const host = tooltipFor(
      { label: 'Daily Average Hashrate', visible: true, borderColor: CHART_COLORS.blue },
      { time: 1704067200, value: 18_727 },
      {
        yTicksFormatter: (v: number) => `${v} ${UNITS.HASHRATE_PH_S}`,
        unit: UNITS.HASHRATE_PH_S,
      },
    )

    expect(host.textContent).toContain(`18727 ${UNITS.HASHRATE_PH_S}`)
    expect(host.textContent).not.toContain(`${UNITS.HASHRATE_PH_S} ${UNITS.HASHRATE_PH_S}`)
  })

  it('uses customLabel when provided', () => {
    const host = tooltipFor(
      { visible: true, borderColor: CHART_COLORS.yellow },
      { time: 1234567890, value: 75 },
      { customLabel: 'Custom Label' },
    )

    expect(host.textContent).toContain('Custom Label')
  })

  it('handles timestamp as object', () => {
    const host = tooltipFor(
      { label: 'Series', visible: true, borderColor: COLOR.RED },
      { time: { timestamp: 1704067200 }, value: 100 },
      { showDateInTooltip: true },
    )

    expect(host.textContent).toContain('01-01-2024')
  })

  /**
   * Every field here is attacker-controlled in a deployment: a dataset label is
   * a device, container or pool name read back from the fleet, and the tooltip
   * renders inside the operator's authenticated session. The tooltip used to be
   * assembled as an HTML string and assigned to `innerHTML`, so each payload
   * below produced a live element — `innerHTML` will not run `<script>`, but it
   * does attach `onerror` / `onload`, and those fire.
   */
  /**
   * Any `on*` attribute on any node the tooltip produced. Reads parsed
   * attributes rather than `innerHTML`, which re-serialises escaped text and so
   * still spells `onerror` inside `&lt;img onerror=…&gt;` — exactly the safe
   * case — and would fail a passing test.
   */
  const eventHandlerAttrs = (host: HTMLElement): string[] =>
    [...host.querySelectorAll('*')].flatMap((el) =>
      [...el.attributes].map((a) => a.name).filter((n) => n.startsWith('on')),
    )

  describe('untrusted values are rendered as text', () => {
    const PAYLOAD = '<img src=x onerror="PWNED">Miner 1'

    it('does not build an element out of a dataset label', () => {
      const host = tooltipFor(
        { label: PAYLOAD, visible: true, borderColor: COLOR.RED },
        { time: 1704067200, value: 42 },
      )

      expect(host.querySelector('img')).toBeNull()
      expect(eventHandlerAttrs(host)).toEqual([])
      expect(host.textContent).toContain(PAYLOAD)
    })

    it('does not build an element out of customLabel', () => {
      const host = tooltipFor(
        { visible: true, borderColor: COLOR.RED },
        { time: 1704067200, value: 42 },
        { customLabel: PAYLOAD },
      )

      expect(host.querySelector('img')).toBeNull()
      expect(host.textContent).toContain(PAYLOAD)
    })

    it('does not build an element out of the unit', () => {
      const host = tooltipFor(
        { label: 'Hashrate', visible: true, borderColor: COLOR.RED },
        { time: 1704067200, value: 42 },
        { unit: '<b>TH/s</b>' },
      )

      expect(host.querySelector('b')).toBeNull()
      expect(host.textContent).toContain('<b>TH/s</b>')
    })

    it('does not build an element out of a formatted value', () => {
      const host = tooltipFor(
        { label: 'Hashrate', visible: true, borderColor: COLOR.RED },
        { time: 1704067200, value: 42 },
        { yTicksFormatter: () => '<svg onload="PWNED"></svg>' },
      )

      expect(host.querySelector('svg')).toBeNull()
      expect(eventHandlerAttrs(host)).toEqual([])
    })

    it('does not build an element out of extraTooltipData', () => {
      const host = tooltipFor(
        {
          label: 'Hashrate',
          visible: true,
          borderColor: COLOR.RED,
          extraTooltipData: { 1704067200: '<svg onload="PWNED"></svg>' },
        },
        { time: 1704067200, value: 42 },
      )

      expect(host.querySelector('svg')).toBeNull()
      expect(eventHandlerAttrs(host)).toEqual([])
      expect(host.textContent).toContain('<svg onload="PWNED"></svg>')
    })

    /**
     * `borderColor` landed inside a `style="color: …"` attribute, where a quote
     * closed the attribute and opened an event handler. Assigning through CSSOM
     * makes the parser discard a value that is not a colour.
     */
    it('does not let borderColor escape the style attribute', () => {
      const host = tooltipFor(
        { label: 'Series', visible: true, borderColor: 'red" onmouseover="PWNED' },
        { time: 1704067200, value: 42 },
      )

      expect(eventHandlerAttrs(host)).toEqual([])
      expect(host.innerHTML).not.toContain('PWNED')
    })
  })
})

describe('getVisibleDataPointsForTimeline', () => {
  it('returns correct count for known timeline', () => {
    expect(getVisibleDataPointsForTimeline('1m')).toBe(15)
    expect(getVisibleDataPointsForTimeline('5m')).toBe(12)
    expect(getVisibleDataPointsForTimeline('30m')).toBe(12)
    expect(getVisibleDataPointsForTimeline('3h')).toBe(12)
    expect(getVisibleDataPointsForTimeline('1D')).toBe(14)
  })

  it('returns default 24 for unknown timeline', () => {
    expect(getVisibleDataPointsForTimeline('1w')).toBe(24)
    expect(getVisibleDataPointsForTimeline('custom')).toBe(24)
  })
})

describe('formatShowsTimeOfDay', () => {
  it.each([
    ['HH:mm', true],
    ['h a', true],
    ['dd/MM HH:mm', true],
    ['p', true],
    ['Pp', true],
    ['PPpp', true],
    ['P', false],
    ['PPP', false],
    ['dd/MM', false],
    ['MMM dd', false],
    ["dd 'at' MM", false],
  ])('%s prints a time of day: %s', (dateFormat, expected) => {
    expect(formatShowsTimeOfDay(dateFormat)).toBe(expected)
  })
})

describe('formatTimeTickMark', () => {
  // 2023-11-14 22:13:20 UTC
  const TIMESTAMP = 1_700_000_000
  const DAY_MARK = 2
  const TIME_MARK = 3
  const TIME_WITH_SECONDS_MARK = 4

  it('formats every mark without skipFinerTimeLabels', () => {
    expect(formatTimeTickMark(TIMESTAMP, TIME_MARK, 'dd/MM')).toMatch(/^\d{2}\/11$/)
  })

  it('leaves marks inside a day blank under a date-only format', () => {
    expect(formatTimeTickMark(TIMESTAMP, TIME_MARK, 'dd/MM', true)).toBe('')
    expect(formatTimeTickMark(TIMESTAMP, TIME_WITH_SECONDS_MARK, 'dd/MM', true)).toBe('')
    expect(formatTimeTickMark(TIMESTAMP, DAY_MARK, 'dd/MM', true)).toMatch(/^\d{2}\/11$/)
  })

  it('keeps marks inside a day when the format prints a time', () => {
    // TIMESTAMP is 22:13:20 UTC; the suite runs with TZ=UTC (vitest.config.base.ts)
    expect(formatTimeTickMark(TIMESTAMP, TIME_MARK, 'HH:mm', true)).toBe('22:13')
  })

  it('returns an empty label for an invalid timestamp', () => {
    expect(formatTimeTickMark(Number.NaN, DAY_MARK, 'dd/MM')).toBe('')
  })
})

describe('padEdgeTickLabel', () => {
  it('pads before the text for the first label and after it for the last', () => {
    expect(padEdgeTickLabel('15:00', 'start')).toBe('     15:00')
    expect(padEdgeTickLabel('15:05', 'end')).toBe('15:05     ')
  })
})
