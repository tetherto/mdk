import { render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../index'

describe('Select', () => {
  it('treats value={undefined} as controlled with no selection (defaultValue does not drive the visible value)', () => {
    render(
      <Select value={undefined} defaultValue="picked" onValueChange={vi.fn()}>
        <SelectTrigger>
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="picked">Picked item</SelectItem>
        </SelectContent>
      </Select>,
    )

    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveTextContent('Pick one')
    expect(trigger).not.toHaveTextContent('Picked item')
  })

  it('uses defaultValue for the initial selection when the value prop is omitted (uncontrolled)', () => {
    render(
      <Select defaultValue="picked">
        <SelectTrigger>
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="picked">Picked item</SelectItem>
        </SelectContent>
      </Select>,
    )

    expect(screen.getByRole('combobox')).toHaveTextContent('Picked item')
  })
})

describe('SelectTrigger with a long value', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // happy-dom lays nothing out, so a span's widths are stubbed: wider content than box is "cut"
  const stubWidths = (scroll: number, client: number) => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scroll)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(client)
  }

  const renderSelect = (triggerProps: { title?: string } = {}) =>
    render(
      <Select defaultValue="s21">
        <SelectTrigger {...triggerProps}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="s21">Antminer S21 Hydro (immersion, container rack A)</SelectItem>
        </SelectContent>
      </Select>,
    )

  it('shows the whole value in the hover title when it is cut short', async () => {
    stubWidths(400, 120)
    renderSelect()

    await waitFor(() =>
      expect(screen.getByRole('combobox')).toHaveAttribute(
        'title',
        'Antminer S21 Hydro (immersion, container rack A)',
      ),
    )
  })

  it('measures the value, not a span the caller puts before it', async () => {
    stubWidths(400, 120)
    render(
      <Select defaultValue="s21">
        <SelectTrigger>
          <span>Type:</span>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="s21">Antminer S21 Hydro (immersion, container rack A)</SelectItem>
        </SelectContent>
      </Select>,
    )

    const trigger = screen.getByRole('combobox')
    await waitFor(() =>
      expect(trigger).toHaveAttribute('title', 'Antminer S21 Hydro (immersion, container rack A)'),
    )
    expect(trigger.querySelector('.mdk-select__value')).toHaveTextContent('Antminer S21 Hydro')
    expect(trigger.querySelector('span:not(.mdk-select__value)')).not.toHaveClass(
      'mdk-select__value',
    )
  })

  it('has no title while the value fits', () => {
    stubWidths(120, 120)
    renderSelect()

    expect(screen.getByRole('combobox')).not.toHaveAttribute('title')
  })

  it("keeps the caller's own title", () => {
    stubWidths(400, 120)
    renderSelect({ title: 'Miner type' })

    expect(screen.getByRole('combobox')).toHaveAttribute('title', 'Miner type')
  })

  it('still forwards its ref', () => {
    const ref = createRef<HTMLButtonElement>()
    render(
      <Select>
        <SelectTrigger ref={ref}>
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
      </Select>,
    )

    expect(ref.current).toBe(screen.getByRole('combobox'))
  })
})
