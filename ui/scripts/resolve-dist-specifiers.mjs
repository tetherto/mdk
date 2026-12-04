#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * Give every import specifier in `dist/` the extension native ESM needs.
 *
 * `tsconfig.base.json` sets `"moduleResolution": "Bundler"`, so `tsc` accepts
 * `./store-hooks` and emits it verbatim. Bundlers resolve that; Node, SSR and
 * Jest do not — `dist/` is therefore not loadable without a bundler, which is
 * the whole promise of shipping ESM. Two kinds of specifier are affected:
 *
 *   - relative  `./store-hooks`     → `./store-hooks.js`
 *                `../apps/types`     → `../apps/types.js`
 *                `.`                 → `./index.js`
 *   - deep CJS  `lodash/isDate`      → `lodash/isDate.js`
 *     subpaths                         (a package with no `exports` map only
 *                                       resolves a subpath spelt as a real file)
 *
 * Doing it here rather than in source is deliberate: the alternative is writing
 * `./store-hooks.js` next to a file called `store-hooks.ts` in ~1,600 places,
 * which buys the same `dist/` and costs every reader of the source. The repo
 * already rewrites specifiers at build time for path aliases — see
 * `packages/react-devkit/scripts/resolve-path-aliases.mjs`, which runs first and
 * leaves relative specifiers to this script.
 *
 * `.d.ts` output is rewritten too: a consumer on `moduleResolution: NodeNext`
 * resolves the types the same way Node resolves the code.
 *
 * Idempotent. Usage: node ../../scripts/resolve-dist-specifiers.mjs [package-dir]
 */
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import process from 'node:process'

const SOURCE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.json', '.d.ts']

/* Specifiers in `from '…'`, `import '…'`, `import('…')`, `require('…')`. The
 * leading class rejects a quote so a string like `params.get('from')` is never
 * misread as an import. */
const SPECIFIER = /((?:^|[^\w'"`$.])(?:from|import|require)\s*\(?\s*)(['"])([^'"]+)\2/g

const root = resolve(process.argv[2] ?? '.')
const distDir = join(root, 'dist')
const requireFrom = createRequire(join(root, 'package.json'))

const alreadyHasExtension = (specifier) => /\.(?:js|mjs|cjs|json|css|scss|node)$/.test(specifier)

/**
 * Resolve a relative specifier against the emitted tree: a sibling module
 * becomes `<name>.js`, a directory becomes `<dir>/index.js`. Returns `null`
 * when neither exists, so a specifier is never guessed at.
 */
const resolveRelative = (fromFile, specifier) => {
  const base = resolve(fromFile, '..', specifier)
  for (const ext of SOURCE_EXTENSIONS) {
    if (existsSync(base + ext)) return `${specifier}${ext === '.d.ts' ? '.js' : ext}`
  }
  if (existsSync(base) && statSync(base).isDirectory()) {
    for (const ext of SOURCE_EXTENSIONS) {
      if (existsSync(join(base, `index${ext}`))) {
        const suffix = specifier.endsWith('/') ? 'index.js' : '/index.js'
        return `${specifier}${suffix}`
      }
    }
  }
  return null
}

/**
 * A deep import into a dependency that publishes no `exports` map (`lodash`,
 * and only `lodash` today) resolves under Node only when the subpath names a
 * real file. CJS interop then gives the default export, exactly as a bundler
 * does. A package *with* an `exports` map is left alone — its own map decides,
 * and appending `.js` there would break it.
 */
const resolveBareSubpath = (specifier) => {
  const segments = specifier.split('/')
  const name = specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]
  if (name === specifier) return null

  let manifest
  try {
    manifest = requireFrom(`${name}/package.json`)
  } catch {
    return null
  }
  if (manifest.exports) return null

  try {
    requireFrom.resolve(`${specifier}.js`)
    return `${specifier}.js`
  } catch {
    return null
  }
}

const findOutputFiles = (dir, acc = []) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) findOutputFiles(full, acc)
    else if (entry.endsWith('.d.ts') || extname(entry) === '.js') acc.push(full)
  }
  return acc
}

if (!existsSync(distDir)) {
  console.error(`✖ ${distDir} not found. Build first.`)
  process.exit(2)
}

let rewritten = 0
let touched = 0
const unresolved = new Set()

for (const file of findOutputFiles(distDir)) {
  const code = readFileSync(file, 'utf8')
  /* Line by line so a JSDoc `@example` keeps the import a *consumer* would
   * write — `tsc` carries doc comments into `dist`, and an example showing
   * `import('./DetailsTab')` names a file that was never ours to resolve. A
   * real multi-line import still carries its specifier on the `from '…'` line,
   * which is never a comment line. */
  const next = code
    .split('\n')
    .map((line) => {
      if (/^\s*(?:\*|\/\/)/.test(line)) return line
      return line.replace(SPECIFIER, (match, lead, quote, specifier) => {
        if (alreadyHasExtension(specifier)) return match

        const isRelative = specifier === '.' || specifier === '..' || /^\.\.?\//.test(specifier)
        const resolved = isRelative
          ? resolveRelative(file, specifier)
          : resolveBareSubpath(specifier)

        if (resolved === null) {
          if (isRelative) unresolved.add(`${relative(root, file)} → ${specifier}`)
          return match
        }
        rewritten += 1
        return `${lead}${quote}${resolved}${quote}`
      })
    })
    .join('\n')
  if (next !== code) {
    touched += 1
    writeFileSync(file, next, 'utf8')
  }
}

console.log(`🔗 Resolved ${rewritten} dist specifiers across ${touched} files`)
if (unresolved.size > 0) {
  console.error(`Unresolved relative specifiers:`)
  for (const line of unresolved) console.error(`  ${line}`)
  process.exit(1)
}
