import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Tag } from '../index'

describe('Tag', () => {
  it('uses the dark variant by default', () => {
    render(<Tag>Default</Tag>)

    expect(screen.getByText('Default')).toHaveClass('mdk-tag', 'mdk-tag--dark')
  })

  it('applies a named variant', () => {
    render(<Tag color="green">Active</Tag>)

    const tag = screen.getByText('Active')
    expect(tag).toHaveClass('mdk-tag--green')
    expect(tag.style.getPropertyValue('--mdk-tag-color')).toBe('')
  })

  it('tints the tag with any other colour', () => {
    render(
      <Tag color="#72f59e" style={{ minWidth: 64 }}>
        1,204
      </Tag>,
    )

    const tag = screen.getByText('1,204')
    expect(tag).toHaveClass('mdk-tag', 'mdk-tag--tinted')
    expect(tag).not.toHaveClass('mdk-tag--#72f59e')
    expect(tag.style.getPropertyValue('--mdk-tag-color')).toBe('#72f59e')
    expect(tag.style.minWidth).toBe('64px')
  })

  it("keeps the consumer's style on a named variant", () => {
    render(
      <Tag color="red" style={{ minWidth: 64 }}>
        Error
      </Tag>,
    )

    expect(screen.getByText('Error').style.minWidth).toBe('64px')
  })
})
