import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const styles = readFileSync(join(import.meta.dirname, '../styles.scss'), 'utf8')

/**
 * Every sizing custom property falls back to the value the table had before it
 * was added, so a table that sets none of them renders as it always did.
 */
describe('dataTable styles', () => {
  it.each([
    ['margin', 'var(--mdk-table-margin, 10px 0)'],
    ['padding', 'var(--mdk-table-header-cell-padding, 10px 16px)'],
    ['font-size', 'var(--mdk-table-header-font-size, 12px)'],
    ['font-weight', 'var(--mdk-table-header-font-weight, 600)'],
    ['line-height', 'var(--mdk-table-header-line-height, #{$cell-line-height})'],
    ['padding', 'var(--mdk-table-cell-padding, 16px)'],
    ['font-size', 'var(--mdk-table-cell-font-size, 14px)'],
    ['line-height', 'var(--mdk-table-cell-line-height, #{$cell-line-height})'],
    ['width', 'var(--mdk-table-row-chevron-size, 16px)'],
    ['height', 'var(--mdk-table-row-chevron-size, 16px)'],
    ['min-width', 'var(--mdk-table-row-chevron-sort-slot, #{$sort-icon-size})'],
  ])('reads %s from %s', (property, value) => {
    expect(styles).toContain(`${property}: ${value};`)
  })

  it('keeps the line height the default falls back to', () => {
    expect(styles).toContain('$cell-line-height: 1.5715;')
  })

  it('pads the chevron cell like any body cell unless told otherwise', () => {
    expect(styles).toMatch(
      /padding: var\(\s*--mdk-table-row-chevron-cell-padding,\s*var\(--mdk-table-cell-padding, 16px\)\s*\);/,
    )
  })
})
