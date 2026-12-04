'use strict'

const test = require('brittle')
const { validateParams, normalizeParams } = require('../../params')

const DECLARED = [
  { name: 'pct', type: 'number', required: true, min: 0, max: 100 },
  { name: 'mode', type: 'string', enum: ['low', 'normal', 'high'] },
  { name: 'force', type: 'boolean' },
  { name: 'pools', type: 'object' },
  { name: 'note', type: 'custom' }
]

test('validateParams - accepts params that match their declarations, and undeclared keys', (t) => {
  t.is(validateParams(DECLARED, { pct: 50, mode: 'high', force: true, pools: [{ url: 'x' }], note: 1, extra: 'kept' }), null)
  t.is(validateParams(DECLARED, { pct: 0, mode: null }), null, 'an optional param may be null')
  t.is(validateParams(undefined, { anything: 1 }), null, 'no declarations, nothing to check')
  t.is(validateParams([null, { type: 'number' }], {}), null, 'malformed declarations are skipped')
})

test('validateParams - names the first offending param', (t) => {
  t.is(validateParams(DECLARED, null), 'ERR_PARAMS_INVALID')
  t.is(validateParams(DECLARED, []), 'ERR_PARAMS_INVALID')
  t.is(validateParams(DECLARED, {}), 'ERR_PARAM_REQUIRED: pct')
  t.is(validateParams(DECLARED, { pct: '50' }), 'ERR_PARAM_TYPE: pct must be number')
  t.is(validateParams(DECLARED, { pct: Infinity }), 'ERR_PARAM_TYPE: pct must be number')
  t.is(validateParams(DECLARED, { pct: -1 }), 'ERR_PARAM_RANGE: pct below min 0')
  t.is(validateParams(DECLARED, { pct: 101 }), 'ERR_PARAM_RANGE: pct above max 100')
  t.is(validateParams(DECLARED, { pct: 1, mode: 'turbo' }), 'ERR_PARAM_ENUM: mode')
  t.is(validateParams(DECLARED, { pct: 1, force: 'yes' }), 'ERR_PARAM_TYPE: force must be boolean')
  t.is(validateParams(DECLARED, { pct: 1, mode: 2 }), 'ERR_PARAM_TYPE: mode must be string')
  t.is(validateParams(DECLARED, { pct: 1, pools: 'x' }), 'ERR_PARAM_TYPE: pools must be object')
})

test('normalizeParams - maps positional { value } / { args } / arrays onto the declared names', (t) => {
  const declared = [{ name: 'ip' }, { name: 'port' }]
  t.alike(normalizeParams(declared, { value: '10.0.0.1' }), { ip: '10.0.0.1' })
  t.alike(normalizeParams(declared, { args: ['10.0.0.1', 4028] }), { ip: '10.0.0.1', port: 4028 })
  t.alike(normalizeParams(declared, ['10.0.0.1']), { ip: '10.0.0.1' })
})

test('normalizeParams - leaves named params, and commands without declared params, alone', (t) => {
  const declared = [{ name: 'ip' }, { name: 'port' }]
  const named = { ip: '10.0.0.1', port: 1 }
  t.is(normalizeParams(declared, named), named)
  t.alike(normalizeParams(declared, undefined), {})
  t.alike(normalizeParams([], { value: 1 }), { value: 1 })
  t.alike(normalizeParams(undefined, undefined), {})
  t.alike(normalizeParams([{ name: 'value' }], { value: 1 }), { value: 1 }, 'a param really named value')
  t.alike(normalizeParams([{ name: 'args' }], { args: [1] }), { args: [1] }, 'a param really named args')
})
