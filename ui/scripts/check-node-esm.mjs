#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * Guard the promise that a package's `dist/` loads in plain Node, with no
 * bundler.
 *
 * Imports every entry of the package's `exports` map by the package's own name
 * (Node resolves a package's self-reference through `exports`), so it checks
 * what a consumer actually gets: a relative or `@/` specifier `tsc` emitted
 * verbatim, an `exports` path that points nowhere, or a JSON file the generator
 * stopped writing. A `types` file that is missing fails it too.
 *
 * This is the runtime half of the ESM guard — `check-esm-specifiers.mjs` is the
 * static half and catches the same defect before a build runs.
 *
 * Stylesheet and `package.json` entries are checked for existence only: Node
 * cannot `import` a `.css`/`.scss` file, and that is not a defect.
 *
 * Runs as the last step of each package's `npm run build`. Needs `dist/` built.
 *
 * Usage: node ../../scripts/check-node-esm.mjs [package-dir]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

const IMPORTABLE = /\.(?:js|mjs|cjs|json)$/

const root = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const failures = []
let loaded = 0

for (const [subpath, target] of Object.entries(pkg.exports)) {
  const specifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`
  const file = typeof target === 'string' ? target : target.import
  const types = typeof target === 'string' ? null : target.types

  if (types && !existsSync(join(root, types))) {
    failures.push(`${subpath}: types file ${types} is missing`)
  }

  if (!IMPORTABLE.test(file)) {
    /* A stylesheet or the manifest itself — Node will not import it, but a
     * consumer's bundler resolves the path, so it still has to exist. */
    if (!existsSync(join(root, file))) failures.push(`${subpath}: ${file} is missing`)
    continue
  }

  try {
    const mod = file.endsWith('.json')
      ? await import(specifier, { with: { type: 'json' } })
      : await import(specifier)
    if (Object.keys(mod).length === 0) failures.push(`${subpath}: loaded, but exports nothing`)
    loaded += 1
  } catch (err) {
    failures.push(`${subpath}: ${err.code || err.name}: ${err.message.split('\n')[0]}`)
  }
}

if (failures.length) {
  console.error(`✗ ${pkg.name} dist/ does not load in plain Node:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`✓ ${pkg.name}: all ${loaded} importable exports load in plain Node`)
