import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { WEBAPP_SHORT_NAME } from '../../../constants'

import { HeaderConsumptionBox } from '../header-consumption-box'
import { HeaderEfficiencyBox } from '../header-efficiency-box'
import { HeaderHashrateBox } from '../header-hashrate-box'
import { HeaderMinersBox } from '../header-miners-box'
import { consumptionLevelOf, poolInactiveOf, scaleHashrate } from '../header-stat-values'

describe('HeaderConsumptionBox', () => {
  it('formats a numeric value with three fraction digits and renders the default unit', () => {
    render(<HeaderConsumptionBox valueMw={1.663} />)
    expect(screen.getByText('1.663')).toBeInTheDocument()
    expect(screen.getByText('MW')).toBeInTheDocument()
  })

  it('falls back to em-dash when valueMw is undefined', () => {
    render(<HeaderConsumptionBox />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('renders a custom icon and unit override', () => {
    render(
      <HeaderConsumptionBox icon={<span data-testid="custom-icon" />} unit="kW" valueMw={42} />,
    )
    expect(screen.getByTestId('custom-icon')).toBeInTheDocument()
    expect(screen.getByText('kW')).toBeInTheDocument()
  })
})

describe('HeaderEfficiencyBox', () => {
  it('formats a numeric value with two fraction digits and renders the default unit', () => {
    render(<HeaderEfficiencyBox valueWthS={28.42} />)
    expect(screen.getByText('28.42')).toBeInTheDocument()
    expect(screen.getByText('W/TH/s')).toBeInTheDocument()
  })

  it('falls back to em-dash when valueWthS is undefined', () => {
    render(<HeaderEfficiencyBox />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('accepts a custom icon override', () => {
    render(<HeaderEfficiencyBox icon={<span data-testid="eff-icon" />} valueWthS={30} />)
    expect(screen.getByTestId('eff-icon')).toBeInTheDocument()
  })
})

describe('HeaderHashrateBox', () => {
  it('renders both app and Pool rows with formatted values', () => {
    render(<HeaderHashrateBox appPhs={12.345} poolPhs={11.111} />)
    expect(screen.getByText('12.345')).toBeInTheDocument()
    expect(screen.getByText('11.111')).toBeInTheDocument()
    expect(screen.getByText(WEBAPP_SHORT_NAME)).toBeInTheDocument()
    expect(screen.getByText('Pool')).toBeInTheDocument()
    expect(screen.getAllByText('PH/s')).toHaveLength(2)
  })

  it('drops the pool row when no pool hashrate is given', () => {
    render(<HeaderHashrateBox appPhs={12.345} />)
    expect(screen.queryByText('Pool')).not.toBeInTheDocument()
    expect(screen.getAllByText('PH/s')).toHaveLength(1)
  })

  it('renders one em-dash and no pool row when both values are undefined', () => {
    render(<HeaderHashrateBox />)
    expect(screen.getAllByText('—')).toHaveLength(1)
    expect(screen.queryByText('Pool')).not.toBeInTheDocument()
  })

  it('keeps the pool row when only the pool value is given', () => {
    render(<HeaderHashrateBox poolPhs={11.111} />)
    expect(screen.getByText('Pool')).toBeInTheDocument()
    expect(screen.getByText('11.111')).toBeInTheDocument()
  })

  it('holds the pool row open with showPool while the value loads', () => {
    render(<HeaderHashrateBox appPhs={12.345} showPool />)
    expect(screen.getByText('Pool')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('drops the pool row with showPool={false} even when a pool value is given', () => {
    render(<HeaderHashrateBox appPhs={12.345} poolPhs={11.111} showPool={false} />)
    expect(screen.queryByText('Pool')).not.toBeInTheDocument()
    expect(screen.queryByText('11.111')).not.toBeInTheDocument()
  })

  it('accepts a custom icon and unit override', () => {
    render(
      <HeaderHashrateBox
        icon={<span data-testid="hr-icon" />}
        unit="TH/s"
        appPhs={1}
        poolPhs={2}
      />,
    )
    expect(screen.getByTestId('hr-icon')).toBeInTheDocument()
    expect(screen.getAllByText('TH/s')).toHaveLength(2)
  })
})

describe('HeaderMinersBox', () => {
  it('renders all numeric fields when provided', () => {
    render(
      <HeaderMinersBox
        appTotal={2188}
        total={2188}
        online={158}
        error={12}
        offline={3}
        poolTotal={2200}
        poolOnline={2150}
        poolMismatch={4}
      />,
    )
    expect(screen.getByText(`${WEBAPP_SHORT_NAME} (2,188)`)).toBeInTheDocument()
    expect(screen.getByText('Pool (2,200)')).toBeInTheDocument()
    expect(screen.getAllByText('158')).toHaveLength(2)
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByText('2,150')).toBeInTheDocument()
    expect(screen.getByText('4')).toBeInTheDocument()
  })

  it('falls back to em-dashes for the app-side counts when every count is undefined', () => {
    const { container } = render(<HeaderMinersBox />)
    expect(container.querySelectorAll('.mdk-header-stat-box__success').length).toBeGreaterThan(0)
    expect(screen.getAllByText('—')).toHaveLength(4)
    expect(screen.getByText(`${WEBAPP_SHORT_NAME} (—)`)).toBeInTheDocument()
    expect(screen.queryByText('Pool (—)')).not.toBeInTheDocument()
  })

  it('keeps the online / total ratio when the pool counts are dropped', () => {
    render(<HeaderMinersBox total={2188} online={158} error={1} offline={57} appTotal={216} />)
    expect(screen.getAllByText('158')).toHaveLength(2)
    expect(screen.getByText('/ 2,188')).toBeInTheDocument()
    expect(screen.queryByText(/^Pool/)).not.toBeInTheDocument()
  })

  it('renders the pool counts when a single pool prop is given', () => {
    render(<HeaderMinersBox total={2188} online={158} poolOnline={2150} />)
    expect(screen.getByText('Pool (—)')).toBeInTheDocument()
    expect(screen.getByText('2,150')).toBeInTheDocument()
  })

  it('holds the pool counts open with showPool while they load', () => {
    render(<HeaderMinersBox total={2188} online={158} showPool />)
    expect(screen.getByText('Pool (—)')).toBeInTheDocument()
  })

  it('drops the pool counts with showPool={false} even when they are given', () => {
    render(<HeaderMinersBox total={2188} online={158} poolTotal={2200} showPool={false} />)
    expect(screen.queryByText(/^Pool/)).not.toBeInTheDocument()
    expect(screen.queryByText('2,200')).not.toBeInTheDocument()
  })

  it('uses the default miners icon when none is provided', () => {
    const { container } = render(<HeaderMinersBox />)
    expect(container.querySelector('.mdk-header-stat-box__icon')?.children.length).toBe(1)
  })

  it('accepts a custom icon override', () => {
    render(<HeaderMinersBox icon={<span data-testid="miners-icon" />} />)
    expect(screen.getByTestId('miners-icon')).toBeInTheDocument()
  })
})

describe('HeaderMinersBox pool inactive count', () => {
  it("shows the caller's inactive count as given", () => {
    render(<HeaderMinersBox poolTotal={2943} poolOnline={21} poolMismatch={7} />)
    expect(screen.getByText('7')).toBeInTheDocument()
  })

  it('shows a dash when no inactive count is given', () => {
    const { container } = render(<HeaderMinersBox poolTotal={2943} poolOnline={21} />)
    const danger = container.querySelectorAll('.mdk-header-stat-box__danger')
    expect(danger[danger.length - 1]).toHaveTextContent('—')
  })

  it('lets the keyboard reach every figure that explains itself on hover', () => {
    const { container } = render(
      <HeaderMinersBox online={1} error={2} offline={3} total={6} poolTotal={4} poolOnline={3} />,
    )
    expect(container.querySelectorAll('[tabindex="0"]')).toHaveLength(7)
  })

  it('draws all three circles of the default icon', () => {
    const { container } = render(<HeaderMinersBox />)
    const d = container.querySelector('.mdk-header-stat-box__icon path')?.getAttribute('d') ?? ''
    expect(d.match(/[Mm]/g)).toHaveLength(6)
  })
})

describe('poolInactiveOf', () => {
  it('works out the inactive workers as total minus active', () => {
    expect(poolInactiveOf(2943, 21)).toBe(2922)
  })

  it('never goes below 0', () => {
    expect(poolInactiveOf(5, 9)).toBe(0)
  })

  it('is unknown when either figure is missing', () => {
    expect(poolInactiveOf(undefined, 21)).toBeUndefined()
    expect(poolInactiveOf(2943, undefined)).toBeUndefined()
  })
})

describe('scaleHashrate', () => {
  it('shows a value under 1 PH/s in TH/s', () => {
    expect(scaleHashrate(0.103)).toEqual({ value: 103, unit: 'TH/s' })
  })

  it('shows a value from 1,000 PH/s in EH/s', () => {
    expect(scaleHashrate(1500)).toEqual({ value: 1.5, unit: 'EH/s' })
  })

  it('keeps PH/s in between, and for 0 or no value', () => {
    expect(scaleHashrate(354.7)).toEqual({ value: 354.7, unit: 'PH/s' })
    expect(scaleHashrate(0)).toEqual({ value: 0, unit: 'PH/s' })
    expect(scaleHashrate(undefined)).toEqual({ value: undefined, unit: 'PH/s' })
  })
})

describe('HeaderHashrateBox units', () => {
  it('shows each row in its own unit', () => {
    render(<HeaderHashrateBox appPhs={354.106} poolPhs={103} poolUnit="TH/s" />)
    expect(screen.getByText('354.106')).toBeInTheDocument()
    expect(screen.getByText('PH/s')).toBeInTheDocument()
    expect(screen.getByText('103.000')).toBeInTheDocument()
    expect(screen.getByText('TH/s')).toBeInTheDocument()
  })
})

describe('HeaderConsumptionBox levels', () => {
  const levels = { low: 2, medium: 4, high: 6, critical: 8 }

  it.each([
    [undefined, 'normal'],
    [0, 'normal'],
    [1, 'normal'],
    [2, 'low'],
    [4, 'medium'],
    [6, 'high'],
    [8, 'critical'],
    [9, 'critical'],
  ] as const)('puts %s MW in the %s band', (value, band) => {
    expect(consumptionLevelOf(value, levels)).toBe(band)
  })

  it('stays plain without levels', () => {
    expect(consumptionLevelOf(100, undefined)).toBe('normal')
  })

  it('marks the box with its band', () => {
    const { container } = render(<HeaderConsumptionBox valueMw={8.43} level="critical" />)
    expect(container.firstElementChild).toHaveAttribute('data-level', 'critical')
    expect(container.firstElementChild).toHaveClass('mdk-header-stat-box--level-critical')
  })

  it('swaps the stat icon for a warning icon when there is an alert', () => {
    const { container } = render(
      <HeaderConsumptionBox valueMw={1} icon={<span data-testid="c-icon" />} alert="Over limit" />,
    )
    expect(screen.queryByTestId('c-icon')).not.toBeInTheDocument()
    expect(container.querySelector('.mdk-header-stat-box__icon--alert svg')).not.toBeNull()
  })

  it('lets the keyboard reach the alert text', async () => {
    const { container } = render(<HeaderConsumptionBox valueMw={1} alert="Over limit" />)
    const icon = container.querySelector<HTMLElement>('.mdk-header-stat-box__icon--alert')!
    expect(icon).toHaveAttribute('tabindex', '0')
    fireEvent.focus(icon)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Over limit')
  })
})

describe('HeaderEfficiencyBox edge cases', () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY])('shows a dash for %s', (value) => {
    render(<HeaderEfficiencyBox valueWthS={value} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})
