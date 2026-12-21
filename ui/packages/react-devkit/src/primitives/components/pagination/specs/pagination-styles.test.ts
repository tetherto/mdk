import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const styles = readFileSync(join(import.meta.dirname, '../styles.scss'), 'utf8')

describe('Pagination styles', () => {
  it('falls back to the 32px item size when no size is set', () => {
    expect(styles).toContain('$_item-width: var(--mdk-pagination-item-width, 32px);')
    expect(styles).toContain('$_item-height: var(--mdk-pagination-item-height, 32px);')
  })

  it('sizes the buttons and the ellipsis only through those two values', () => {
    // A hard-coded 32px left on an item would ignore the custom properties.
    const itemRules = styles.slice(styles.indexOf('&__ellipsis {'))
    const sizeChanger = itemRules.indexOf('&__size-changer {')
    const button = itemRules.indexOf('&__button {')
    const withoutSizeChanger = itemRules.slice(0, sizeChanger) + itemRules.slice(button)

    expect(withoutSizeChanger).not.toMatch(/(width|height): 32px/)
  })
})
