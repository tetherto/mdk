import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SiteStatsBar } from '../site-stats-bar'

describe('SiteStatsBar', () => {
  it('names the site and its readings', () => {
    render(
      <SiteStatsBar title="Shadow Site" power={1_248_000} totalHashrate={92.3} minerCount={1024} />,
    )

    expect(screen.getByText('Shadow Site')).toBeInTheDocument()
    expect(screen.getByText('Miners')).toBeInTheDocument()
  })

  describe('what the site calls its units', () => {
    it('says Containers unless told otherwise', () => {
      render(<SiteStatsBar title="Site" containerCount={4} />)

      expect(screen.getByText('Containers')).toBeInTheDocument()
    })

    it("takes the site's own word for them", () => {
      // A deployment that groups its miners into pods should not be told by a
      // label it cannot change that it has containers.
      render(<SiteStatsBar title="Site" containerCount={4} containerLabel="Pods" />)

      expect(screen.getByText('Pods')).toBeInTheDocument()
      expect(screen.queryByText('Containers')).not.toBeInTheDocument()
    })
  })
})
