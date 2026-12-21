import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SocketLegend } from '../socket-legend'

describe('SocketLegend stateLabels', () => {
  it('renames only the states it is given', () => {
    render(<SocketLegend stateLabels={{ sleep: 'Sleeping' }} />)

    expect(screen.getByText('Sleeping')).toBeInTheDocument()
    expect(screen.queryByText('Sleep')).not.toBeInTheDocument()
    expect(screen.getByText('Mining with Error')).toBeInTheDocument()
  })

  it('keeps the devkit labels without it', () => {
    render(<SocketLegend />)

    expect(screen.getByText('Sleep')).toBeInTheDocument()
  })
})
