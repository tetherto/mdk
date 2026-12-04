import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ControlGroup } from '../index'

describe('ControlGroup', () => {
  it('labels a row of controls and names the group by its label', () => {
    render(
      <ControlGroup label="Miner type" className="extra">
        <button type="button">All</button>
      </ControlGroup>,
    )

    const group = screen.getByRole('group', { name: 'Miner type' })
    expect(group).toHaveClass('mdk-control-group', 'extra')
    expect(group.querySelector('.mdk-control-group__label')).toHaveTextContent('Miner type')
    expect(group.querySelector('.mdk-control-group__row')).toContainElement(
      screen.getByRole('button', { name: 'All' }),
    )
  })
})
