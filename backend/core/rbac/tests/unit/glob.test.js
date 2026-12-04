'use strict'

const test = require('brittle')
const { compileGlob, compileGlobs } = require('../../lib/glob')

test('glob: `*` alone matches everything, no `*` is equality', (t) => {
  t.ok(compileGlob('*')('anything/at/all'))
  t.ok(compileGlob('*')(''))
  t.ok(compileGlob('miner')('miner'))
  t.absent(compileGlob('miner')('miners'))
  t.absent(compileGlob('miner')('a-miner'))
})

test('glob: anchored at both ends, `*` crosses `/`', (t) => {
  const m = compileGlob('miner/*')
  t.ok(m('miner/antminer/antminer-a/AM-001'))
  t.ok(m('miner/'))
  t.absent(m('miner'))
  t.absent(m('xminer/a'))
  t.ok(compileGlob('*-a')('antminer-a'))
  t.absent(compileGlob('*-a')('antminer-ab'))
  t.ok(compileGlob('dev*')('devices'), 'documented: dev* matches devices')
})

test('glob: several stars match parts in order without overlap', (t) => {
  const m = compileGlob('site-*-rack-*-m*z')
  t.ok(m('site-1-rack-2-m3z'))
  t.ok(m('site--rack--mz'))
  t.absent(m('site-1-rack-2-m3'))
  t.absent(m('site-1-m3z-rack-2'))
  t.ok(compileGlob('a*a')('aa'))
  t.absent(compileGlob('a*a')('a'), 'head and tail may not share a character')
  t.ok(compileGlob('ab*ba')('abba'))
  t.absent(compileGlob('ab*ba')('aba'))
  t.ok(compileGlob('a**b')('ab'), 'consecutive stars act as one')
  t.ok(compileGlob('*x*')('x'))
  t.absent(compileGlob('*x*')('y'))
  t.absent(compileGlob('a*b*c')('acb'))
})

test('glob: regex metacharacters are literal', (t) => {
  t.ok(compileGlob('a.b*')('a.bc'))
  t.absent(compileGlob('a.b*')('axbc'))
  t.ok(compileGlob('(x)*[y]')('(x)z[y]'))
  t.absent(compileGlob('a*')(undefined))
})

test('glob: linear time on a long near-miss', (t) => {
  const m = compileGlob('a*b*c*d*e')
  const value = 'a' + 'bcd'.repeat(300000) // ~900 KB, never ends in e
  const start = process.hrtime.bigint()
  t.absent(m(value))
  const ms = Number(process.hrtime.bigint() - start) / 1e6
  t.ok(ms < 200, `took ${ms.toFixed(1)} ms`)
})

test('globs: any pattern in the list', (t) => {
  const m = compileGlobs(['miner/*', 'container/x'])
  t.ok(m('miner/a'))
  t.ok(m('container/x'))
  t.absent(m('container/y'))
})
