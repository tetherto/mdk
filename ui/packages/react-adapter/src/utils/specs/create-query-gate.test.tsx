import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { createQueryGate } from '../create-query-gate'
import type { QueryView } from '../query-view'

type Site = { name: string }

const gateFor = (view: QueryView<Site>) => {
  const useView = vi.fn(() => view)
  const gate = createQueryGate(useView, {
    name: 'Site',
    loading: <p>Loading site</p>,
    error: (message) => <p>Failed: {message}</p>,
  })
  return { ...gate, useView }
}

describe('createQueryGate', () => {
  it('shows the loading state until the resource is ready', () => {
    const { Gate } = gateFor({ status: 'loading' })
    render(
      <Gate>
        <p>page</p>
      </Gate>,
    )

    expect(screen.getByText('Loading site')).toBeTruthy()
    expect(screen.queryByText('page')).toBeNull()
  })

  it('shows nothing while loading without a loading state', () => {
    const gate = createQueryGate<Site>(() => ({ status: 'loading' }), {
      name: 'Site',
      error: () => null,
    })
    const { container } = render(
      <gate.Gate>
        <p>page</p>
      </gate.Gate>,
    )
    expect(container.innerHTML).toBe('')
  })

  it('shows the error state with the error line', () => {
    const { Gate } = gateFor({ status: 'error', message: '/site answered HTTP 502' })
    render(
      <Gate>
        <p>page</p>
      </Gate>,
    )

    expect(screen.getByText('Failed: /site answered HTTP 502')).toBeTruthy()
    expect(screen.queryByText('page')).toBeNull()
  })

  it('hands the ready resource to the page', () => {
    const { Gate, useGated } = gateFor({ status: 'ready', data: { name: 'Site A' } })
    const Page = () => <p>{useGated().name}</p>
    render(
      <Gate>
        <Page />
      </Gate>,
    )

    expect(screen.getByText('Site A')).toBeTruthy()
  })

  it('wraps a page, passing its props, with withGate', () => {
    const { withGate, useGated } = gateFor({ status: 'ready', data: { name: 'Site A' } })
    const Page = ({ suffix }: { suffix: string }) => (
      <p>
        {useGated().name}
        {suffix}
      </p>
    )
    Page.displayName = 'Page'
    const Wrapped = withGate(Page)
    render(<Wrapped suffix="!" />)

    expect(screen.getByText('Site A!')).toBeTruthy()
    expect(Wrapped.displayName).toBe('WithSite(Page)')
  })

  it('throws when the resource is read outside its gate', () => {
    const { useGated } = gateFor({ status: 'ready', data: { name: 'Site A' } })
    const Page = () => <p>{useGated().name}</p>
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(() => render(<Page />)).toThrow('useSite is only available inside its SiteGate')
  })
})
