'use strict'

const test = require('brittle')
const { isMapping, deepMerge } = require('../../lib/utils')

test('isMapping is true for plain objects only', (t) => {
  t.ok(isMapping({}))
  for (const v of [null, undefined, [], 'x', 1]) t.absent(isMapping(v), `${JSON.stringify(v)} is not a mapping`)
})

test('deepMerge merges mappings at any depth; anything else replaces', (t) => {
  const base = { a: 1, history: { retentionDays: 10, sampleIntervalMs: 1000, nested: { x: 1, y: 2 } }, tags: ['a', 'b'] }
  const merged = deepMerge(base, { history: { retentionDays: 200, nested: { y: 3 } }, tags: ['c'], b: 2 })
  t.alike(merged, { a: 1, b: 2, history: { retentionDays: 200, sampleIntervalMs: 1000, nested: { x: 1, y: 3 } }, tags: ['c'] })
  t.alike(deepMerge({ k: { x: 1 } }, { k: null }), { k: null }, 'a non-mapping override replaces a mapping')
  t.alike(deepMerge({ k: 1 }, { k: { x: 1 } }), { k: { x: 1 } }, 'a mapping override replaces a non-mapping')
  t.alike(base.history, { retentionDays: 10, sampleIntervalMs: 1000, nested: { x: 1, y: 2 } }, 'the base is not mutated')
})

test('deepMerge skips an own __proto__ key instead of swapping the prototype', (t) => {
  const override = JSON.parse('{"__proto__": {"polluted": 1}, "a": 1}')
  const merged = deepMerge({ b: 1 }, override)
  t.alike(merged, { b: 1, a: 1 })
  t.is(Object.getPrototypeOf(merged), Object.prototype)
  t.absent('polluted' in merged)
})
