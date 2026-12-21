import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const styles = readFileSync(join(import.meta.dirname, '../styles.scss'), 'utf8')

describe('Tabs styles', () => {
  it('spaces the content 0.5rem under the strip unless --mdk-tabs-content-margin-top is set', () => {
    expect(styles).toContain('margin-top: var(--mdk-tabs-content-margin-top, 0.5rem);')
  })
})
