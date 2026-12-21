import { describe, expect, it } from 'vitest'

import { formatDuration, humanizeToolName, toolLabel } from './tool-label'

describe('humanizeToolName', () => {
  it.each([
    ['summarize_site', 'Summarize site'],
    ['count_devices', 'Count devices'],
    ['get-device', 'Get device'],
    ['rankDevices', 'Rank devices'],
    ['act', 'Act'],
  ])('%s -> %s', (input, expected) => {
    expect(humanizeToolName(input)).toBe(expected)
  })

  it('returns the identifier unchanged when there is nothing to humanize', () => {
    expect(humanizeToolName('_')).toBe('_')
  })
})

describe('toolLabel', () => {
  it('prefers a supplied label', () => {
    expect(toolLabel('summarize_site', { summarize_site: 'Site status' })).toBe('Site status')
  })

  it('falls back for a tool the host did not name — tools come from the operator\'s MCP server', () => {
    expect(toolLabel('inspect_transformer', { summarize_site: 'Site status' })).toBe(
      'Inspect transformer',
    )
  })

  // The map is a plain object literal from the host, and the name comes from
  // whichever MCP server the operator points the agent at — so every one of
  // these is a tool name someone can ship, and every one of them resolves on
  // `Object.prototype` to a function or to the prototype itself. Returned as a
  // label it reaches `.toLowerCase()` in `describeApprovalIntent`.
  it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'])(
    'does not read %s off the prototype of the supplied map',
    (name) => {
      expect(toolLabel(name, { summarize_site: 'Site status' })).toBe(humanizeToolName(name))
    },
  )

  it('ignores an own value that is not a string', () => {
    // The map crosses a package boundary; nothing enforces its value type at runtime.
    expect(toolLabel('act', { act: 42 as unknown as string })).toBe('Act')
  })
})

describe('formatDuration', () => {
  it.each([
    [420, '0.4s'],
    [1300, '1.3s'],
    [90_000, '90s'],
  ])('%dms -> %s', (input, expected) => {
    expect(formatDuration(input)).toBe(expected)
  })

  it('is null for a step that has not finished', () => {
    expect(formatDuration(undefined)).toBeNull()
  })
})
