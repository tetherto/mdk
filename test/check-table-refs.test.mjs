import { test } from 'node:test'
import assert from 'node:assert/strict'

import { findTables, extractIdentifiers, isPackageSource, unusedSkips, existsAsToken } from '../docs/scripts/check-table-refs.mjs'

const table = (header) => [
  `| ${header.join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  '| `ERR_A` / `ERR_B` | x | y |'
]

test('findTables: a Code-first table is an error table, whatever its second column', () => {
  for (const second of ['Fires when', 'Status']) {
    const [t] = findTables(table(['Code', second, 'Fix']))
    assert.equal(t.kind, 'error', second)
  }
  assert.equal(findTables(table(['Option', 'Status', 'Notes']))[0].kind, 'option')
})

test('extractIdentifiers: every code in an error cell, slash- or comma-separated', () => {
  assert.deepEqual(extractIdentifiers('error', '`ERR_A` / `ERR_B`, `ERR_C`'), ['ERR_A', 'ERR_B', 'ERR_C'])
})

const pkg = 'backend/core/foo'
const inPkg = (f) => isPackageSource(pkg, `${pkg}/${f}`)

test('isPackageSource: files under a tests/, test/ or __tests__/ directory do not count', () => {
  for (const f of ['tests/unit/foo.js', 'test/foo.js', 'lib/__tests__/foo.js', 'lib/test/fixtures/data.json']) {
    assert.equal(inPkg(f), false, f)
  }
})

test('isPackageSource: *.test.* and *.spec.* files do not count', () => {
  for (const f of ['lib/foo.test.js', 'src/foo.spec.ts', 'src/Foo.test.tsx', 'lib/foo.spec.mjs', 'lib/foo.test.cjs', 'lib/foo.test.json', 'scripts/foo.spec.sh']) {
    assert.equal(inPkg(f), false, f)
  }
})

test('isPackageSource: ordinary source counts', () => {
  for (const f of ['index.js', 'lib/utils.js', 'lib/testing-utils.js', 'lib/contest.js', 'workers/foo.js', 'config/base.json']) {
    assert.equal(inPkg(f), true, f)
  }
  assert.equal(inPkg('README.md'), false)
})

test('isPackageSource: paths are judged relative to the package, so a package named test or tests keeps its source, and a mock package is not excluded', () => {
  for (const dir of ['backend/workers/mock', 'backend/workers/mocks', 'examples/tests', 'tools/test']) {
    assert.equal(isPackageSource(dir, `${dir}/index.js`), true, dir)
    assert.equal(isPackageSource(dir, `${dir}/lib/device.js`), true, dir)
    assert.equal(isPackageSource(dir, `${dir}/test/device.js`), false, dir)
  }
})

test('isPackageSource: an openapi.json does not count, whatever folder it sits in', () => {
  // generate-api-reference.mjs copies the Gateway's shared error responses into
  // every app's openapi.json, so the file names codes the package does not own.
  assert.equal(inPkg('docs/openapi.json'), false)
  assert.equal(inPkg('backend/gateway-plugins/site/docs/openapi.json'), false)
  assert.equal(inPkg('api/openapi.json'), false, 'not tied to the generator writing into docs/')
  assert.equal(inPkg('openapi.json'), false)
  assert.equal(inPkg('mdk-plugin.json'), true)
  assert.equal(inPkg('lib/openapi.js'), true)
})

test('unusedSkips: a skip entry no table row used is reported, so a moved or removed row cannot leave it behind', () => {
  const skips = [{ file: 'a/README.md', identifier: 'ERR_A' }, { file: 'b/README.md', identifier: 'ERR_B' }]
  assert.deepEqual(unusedSkips(skips, new Set(['a/README.md::ERR_A'])), [skips[1]])
  assert.deepEqual(unusedSkips(skips, new Set(['a/README.md::ERR_A', 'b/README.md::ERR_B'])), [])
})

test('unusedSkips: an entry in a skipFiles file is never read, so it is not reported as unused', () => {
  const skips = [{ file: 'a/README.md', identifier: 'ERR_A' }, { file: 'b/README.md', identifier: 'ERR_B' }]
  assert.deepEqual(unusedSkips(skips, new Set(), [/^a\/README\.md$/]), [skips[1]])
})

test('extractIdentifiers: a wildcard code keeps its * and suffix; a bare ERR_* names no code', () => {
  assert.deepEqual(extractIdentifiers('error', '`ERR_TANK_*_INVALID`, `ERR_PLUGIN_*`, `ERR_X`'), ['ERR_TANK_*_INVALID', 'ERR_PLUGIN_*', 'ERR_X'])
  assert.deepEqual(extractIdentifiers('error', 'Each route answers with an `ERR_*`'), [])
})

test('existsAsToken: * stands for one or more code characters, and the rest of the pattern still has to match', () => {
  const src = "throw new Error('ERR_TANK_INDEX_INVALID')"
  assert.equal(existsAsToken('ERR_TANK_*_INVALID', src), true)
  assert.equal(existsAsToken('ERR_TANK_*', src), true)
  assert.equal(existsAsToken('ERR_TANK_*_MISSING', src), false)
  assert.equal(existsAsToken('ERR_SWITCH_*_INVALID', src), false)
  assert.equal(existsAsToken('ERR_TANK', src), false, 'a code without * is still matched whole')
})

test('a code with two wildcards is extracted whole and both * are wildcards', () => {
  assert.deepEqual(extractIdentifiers('error', '`ERR_A_*_B_*_C`'), ['ERR_A_*_B_*_C'])
  assert.equal(existsAsToken('ERR_A_*_B_*_C', 'ERR_A_X_B_Y_C'), true)
})
