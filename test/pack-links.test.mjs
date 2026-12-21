import test from 'node:test'
import assert from 'node:assert/strict'

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

// The gate: each wired package's rewrite pins what does not ship. Packed without it, the same check must find
// dead links, or the first assertion proves nothing. The test runs the rewrite itself and packs with --ignore-scripts,
// so it does not build: the CLI's prepack builds first, and the compat matrix runs that full pack.
const PACK_LINKS = path.join(import.meta.dirname, '../docs/scripts/pack-links.mjs')
const uiPkg = (name) => path.join(import.meta.dirname, '../ui/packages', name)
const DEVKIT = uiPkg('react-devkit')
const CLI = path.join(import.meta.dirname, '../packages/cli')
const GATED = [
  ['react-devkit', DEVKIT],
  ['the CLI', CLI],
  ['ui-foundation', uiPkg('ui-foundation')],
  ['react-adapter', uiPkg('react-adapter')],
  ['ui-agent', uiPkg('ui-agent')]
]

// Hardcoded, not derived from package.json: deriving would drop a package if its hooks were removed, the very
// break this gate is for. This tripwire fails on any change to which packages wire the hooks, so another one
// gets its own gate.
test('the packages whose prepack runs pack-links.mjs are exactly the ones the gate below covers', () => {
  const root = path.join(import.meta.dirname, '..')
  const wired = execFileSync('git', ['ls-files', '*package.json'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean).map((f) => path.join(root, f))
    .filter((f) => JSON.parse(readFileSync(f, 'utf8')).scripts?.prepack?.includes('pack-links.mjs'))
  assert.deepEqual(wired.sort(), GATED.map(([, d]) => path.join(d, 'package.json')).sort(), 'add every package listed to GATED')
})

function packed (t, pkgDir, { rewrite }) {
  const dest = mkdtempSync(path.join(tmpdir(), 'pack-links-tgz-'))
  t.after(() => rmSync(dest, { recursive: true, force: true }))
  if (rewrite) {
    // The rewrite edits the real checkout; a test that fails before restore must not leave it rewritten.
    // A backup already there is not this test's: leave it, and the rewrite refuses as it should.
    // An interrupted run (Ctrl+C, a CI timeout) never reaches t.after, so the checkout stays rewritten and every later
    // pack refuses. A left-behind `.pack-originals.json` names the package; restore that one from the repo root, e.g.
    //   cd ui/packages/react-devkit && node ../../../docs/scripts/pack-links.mjs restore
    //   cd packages/cli && node ../../docs/scripts/pack-links.mjs restore
    // or sweep every gated package at once, from the repo root. `find`, not `git ls-files`: the backup is
    // generated and .gitignore'd (`.pack-originals.json`, line 77), so git does not list it and the sweep
    // would report success having restored nothing.
    //   find . -name .pack-originals.json -not -path '*/node_modules/*' -printf '%h\0' |
    //     xargs -0 -r -I{} sh -c 'cd "$1" && node "$0/docs/scripts/pack-links.mjs" restore' "$PWD" {}
    if (!existsSync(path.join(pkgDir, '.pack-originals.json'))) t.after(() => restorePackage(pkgDir))
    execFileSync('node', [PACK_LINKS, 'rewrite'], { cwd: pkgDir, stdio: ['ignore', 'ignore', 'inherit'] })
  }
  const [{ filename, files }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', dest], { cwd: pkgDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }))
  execFileSync('tar', ['-xzf', path.join(dest, filename), '-C', dest])
  // Only the text comes from the extracted copy; deadLinks resolves links against pkgDir.
  return { files: files.map((f) => f.path), read: (f) => readFileSync(path.join(dest, 'package', f), 'utf8') }
}

for (const [name, pkgDir] of GATED) {
  test(`${name} packed after its rewrite ships no Markdown linking to a file it does not ship`, (t) => {
    assert.deepEqual(deadLinks({ pkgDir, ...packed(t, pkgDir, { rewrite: true }) }), [])
  })

  test(`${name} packed without it does, so the check above can fail`, (t) => {
    assert.notDeepEqual(deadLinks({ pkgDir, ...packed(t, pkgDir, { rewrite: false }) }), [],
      `none found: is ${path.relative(path.join(import.meta.dirname, '..'), pkgDir)} still rewritten by an aborted pack? Restore it, as the comment in packed() says`)
  })
}

// The templates' Markdown is the generated project's README, not the CLI's: a link in it means a file of that project.
test('the CLI ships its templates\' Markdown as written', (t) => {
  const templates = readdirSync(path.join(CLI, 'templates'), { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => `templates/${f}`)
  const source = templates.map((f) => readFileSync(path.join(CLI, f), 'utf8'))
  const { read } = packed(t, CLI, { rewrite: true })
  assert.ok(templates.length)
  assert.deepEqual(templates.map(read), source)
})
