// The UI manifests feed the docs site's generated reference pages. These tests run each
// generator against the real package source and read the manifest it writes, so a JSDoc
// tag the generator drops (a category, a deprecation) fails here, not as a missing page.
//
// They need ui/'s own dependencies (tsx, ts-morph), which the root `npm ci` does not install, so they
// skip without them. The docs-freshness workflow installs ui/ and runs this file, so CI does run them.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const UI_ROOT = path.join(REPO_ROOT, 'ui')
const TSX = path.join(UI_ROOT, 'node_modules', '.bin', 'tsx')
const skip = !fs.existsSync(TSX) && 'ui/ dependencies are not installed (npm --prefix ui ci)'

const generate = (pkg, script, manifest) => {
  const dir = path.join(UI_ROOT, 'packages', pkg)
  execFileSync(TSX, [path.join('scripts', script)], { cwd: dir, stdio: 'pipe' })
  return JSON.parse(fs.readFileSync(path.join(dir, 'dist', manifest), 'utf8'))
}

test('react-adapter hooks manifest keeps the data category', { skip }, () => {
  const { hooks } = generate('react-adapter', 'generate-hooks.mts', 'hooks.json')
  const byName = Object.fromEntries(hooks.map((h) => [h.name, h]))
  for (const name of ['useQueryView', 'useMappedView', 'useRefreshAction']) {
    assert.equal(byName[name]?.category, 'data', `${name} should be filed under data`)
  }
})

test('ui-foundation manifest carries @deprecated, and omits it for a current export', { skip }, () => {
  const { utilities } = generate('ui-foundation', 'generate-stores.mts', 'stores.json')
  const byName = Object.fromEntries(utilities.map((u) => [u.name, u]))
  // The register ID leads the tag's text; the rest (replacement, removal) is the source's wording.
  assert.match(byName.gatewayRedirectAuth?.deprecated ?? '', /^MDK-DEP-\d{4}: \S/)
  assert.equal('deprecated' in byName.passwordAuth, false)
})
