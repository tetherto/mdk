import { describe, expect, it } from 'vitest'

import { hasContent } from '../has-content'

describe('hasContent', () => {
  it('is false for what renders nothing', () => {
    expect(hasContent(null)).toBe(false)
    expect(hasContent(undefined)).toBe(false)
    expect(hasContent(false)).toBe(false)
    expect(hasContent('')).toBe(false)
  })

  it('is true for anything that renders', () => {
    expect(hasContent(0)).toBe(true)
    expect(hasContent('Wire pool')).toBe(true)
    expect(hasContent(true)).toBe(true)
  })
})
