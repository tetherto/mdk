import test from 'node:test'
import assert from 'node:assert/strict'

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { deadLinks, restorePackage, rewritePackage } from '../docs/scripts/pack-links.mjs'

const BASE = 'https://github.com/tetherto/mdk'

// A throwaway repo root holding `files` (path -> content), with the package under test at ui/pkg.
function tree (t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'pack-links-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.join(root, path.dirname(f)), { recursive: true })
    writeFileSync(path.join(root, f), text)
  }
  return { root, pkgDir: path.join(root, 'ui/pkg') }
}

const USAGE = [
  '# Thing',
  '[sibling](../other/USAGE.md) [types](./types.ts#Props) [outside](../../../../docs/guide.md#setup)',
  '[folder](../../../../examples/app) [gone](./gone.ts) [web](https://example.com/x) [self](#thing)',
  '[root](../../) [built](../../dist)',
  '',
  '[ref]: ./types.ts',
  '```md',
  '[fenced](./types.ts)',
  '```'
].join('\n')

const FILES = {
  'ui/pkg/src/thing/USAGE.md': USAGE,
  'ui/pkg/src/thing/types.ts': '',
  'ui/pkg/src/other/USAGE.md': '# Other\n',
  'docs/guide.md': '## Setup\n',
  'ui/pkg/dist/index.js': '',
  'examples/app/index.js': ''
}
const SHIPPED = ['package.json', 'dist/index.js', 'src/thing/USAGE.md', 'src/other/USAGE.md']

test('rewritePackage pins links to what does not ship and leaves shipped (files, folders, the root), external, missing and fenced links alone', (t) => {
  const { root, pkgDir } = tree(t, FILES)
  assert.equal(rewritePackage({ pkgDir, files: SHIPPED, ref: 'v1.2.3', repoRoot: root }), 1, 'one file changed')
  const out = readFileSync(path.join(pkgDir, 'src/thing/USAGE.md'), 'utf8').split('\n')
  assert.equal(out[1], `[sibling](../other/USAGE.md) [types](${BASE}/blob/v1.2.3/ui/pkg/src/thing/types.ts#Props) ` +
    `[outside](${BASE}/blob/v1.2.3/docs/guide.md#setup)`)
  assert.equal(out[2], `[folder](${BASE}/tree/v1.2.3/examples/app) [gone](./gone.ts) [web](https://example.com/x) [self](#thing)`)
  assert.equal(out[3], '[root](../../) [built](../../dist)', 'the package root and a shipped folder ship')
  assert.equal(out[5], `[ref]: ${BASE}/blob/v1.2.3/ui/pkg/src/thing/types.ts`)
  assert.equal(out[7], '[fenced](./types.ts)')
  assert.equal(readFileSync(path.join(pkgDir, 'src/other/USAGE.md'), 'utf8'), '# Other\n', 'a file with nothing to pin is untouched')
})

test('rewritePackage with nothing to pin saves no originals, so a failed pack does not block the next one', (t) => {
  const { root, pkgDir } = tree(t, FILES)
  assert.equal(rewritePackage({ pkgDir, files: ['package.json', 'src/other/USAGE.md'], ref: 'v1.2.3', repoRoot: root }), 0)
  assert.equal(existsSync(path.join(pkgDir, '.pack-originals.json')), false)
  assert.doesNotThrow(() => rewritePackage({ pkgDir, files: SHIPPED, ref: 'v1.2.3', repoRoot: root }))
})

test('rewritePackage refuses to run over an aborted pack; restorePackage puts the originals back and is safe to run twice', (t) => {
  const { root, pkgDir } = tree(t, FILES)
  rewritePackage({ pkgDir, files: SHIPPED, ref: 'v1.2.3', repoRoot: root })
  assert.throws(() => rewritePackage({ pkgDir, files: SHIPPED, ref: 'v1.2.3', repoRoot: root }), /restore/)
  restorePackage(pkgDir)
  restorePackage(pkgDir)
  assert.equal(readFileSync(path.join(pkgDir, 'src/thing/USAGE.md'), 'utf8'), USAGE)
  assert.equal(existsSync(path.join(pkgDir, '.pack-originals.json')), false, 'nothing is left behind')
})

test('deadLinks names each shipped Markdown line that links to a file the tarball does not hold, ignoring fenced, external and missing targets', (t) => {
  const { root, pkgDir } = tree(t, FILES)
  const fromSource = (f) => readFileSync(path.join(pkgDir, f), 'utf8')
  assert.deepEqual(deadLinks({ pkgDir, files: SHIPPED, read: fromSource, repoRoot: root }), [
    'src/thing/USAGE.md:2 -> ui/pkg/src/thing/types.ts',
    'src/thing/USAGE.md:2 -> docs/guide.md',
    'src/thing/USAGE.md:3 -> examples/app',
    'src/thing/USAGE.md:6 -> ui/pkg/src/thing/types.ts'
  ], 'one entry per dead link, naming its target; the shipped sibling on line 2 is not listed')
  rewritePackage({ pkgDir, files: SHIPPED, ref: 'v1.2.3', repoRoot: root })
  assert.deepEqual(deadLinks({ pkgDir, files: SHIPPED, read: fromSource, repoRoot: root }), [], 'the rewritten text passes')
})

// The gate: react-devkit's prepack pins what does not ship. Packed with --ignore-scripts, the same check
// must find dead links, or the first assertion proves nothing.
const DEVKIT = path.join(import.meta.dirname, '../ui/packages/react-devkit')

// Hardcoded, not derived from package.json: deriving would drop react-devkit if its hooks were removed, the very
// break this gate is for. This tripwire fails on any change to which packages wire the hooks, so a second one
// gets its own gate.
test('react-devkit is the only package whose prepack runs pack-links.mjs, so the gate below covers them all', () => {
  const root = path.join(import.meta.dirname, '..')
  const wired = execFileSync('git', ['ls-files', '*package.json'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean).map((f) => path.join(root, f))
    .filter((f) => JSON.parse(readFileSync(f, 'utf8')).scripts?.prepack?.includes('pack-links.mjs'))
  assert.deepEqual(wired, [path.join(DEVKIT, 'package.json')], 'extend the react-devkit tests below to every package listed')
})

function packedDeadLinks (t, ...flags) {
  const dest = mkdtempSync(path.join(tmpdir(), 'pack-links-tgz-'))
  t.after(() => rmSync(dest, { recursive: true, force: true }))
  // The pack hooks edit the real checkout; a pack that fails before postpack must not leave it rewritten.
  // A backup already there is not this test's: leave it, and the pack refuses as it should.
  // An interrupted run (Ctrl+C, a CI timeout) never reaches t.after, so the checkout stays rewritten and every later pack
  // refuses. Put it back with `node ../../../docs/scripts/pack-links.mjs restore` from ui/packages/react-devkit.
  if (!existsSync(path.join(DEVKIT, '.pack-originals.json'))) t.after(() => restorePackage(DEVKIT))
  const [{ filename, files }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dest, ...flags], { cwd: DEVKIT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }))
  // Only the text comes from the extracted copy; deadLinks resolves links against DEVKIT.
  execFileSync('tar', ['-xzf', path.join(dest, filename), '-C', dest])
  const read = (f) => readFileSync(path.join(dest, 'package', f), 'utf8')
  return deadLinks({ pkgDir: DEVKIT, files: files.map((f) => f.path), read })
}

test('react-devkit packed normally ships no Markdown linking to a file it does not ship', (t) => {
  assert.deepEqual(packedDeadLinks(t), [])
})

test('react-devkit packed with --ignore-scripts does, so the check above can fail', (t) => {
  assert.notDeepEqual(packedDeadLinks(t, '--ignore-scripts'), [])
})
