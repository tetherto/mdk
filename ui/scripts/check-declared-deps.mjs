#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * Every package a workspace imports must be one it declares.
 *
 * npm hoists workspace dependencies to `ui/node_modules`, so a package can
 * import something a *sibling* declared and never notice — until the tarball
 * is installed on its own and the import resolves to nothing. That is exactly
 * how `@tetherto/mdk-react-adapter` shipped using `date-fns-tz` and `lodash`
 * without declaring either.
 *
 * The lockfile gate in CI cannot catch this: adding an undeclared import
 * touches neither `package.json` nor `package-lock.json`.
 *
 * Checks every publishable workspace (`"private": false`). Only non-test source
 * counts — a devDependency is enough for a spec, and specs are not published —
 * and only value imports: `import type` is erased before anything ships.
 *
 * Usage: node scripts/check-declared-deps.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const UI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKSPACE_GLOBS = ['packages', 'apps']
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs'])
const BUILTINS = new Set(builtinModules)

/* `from '…'`, `import '…'`, `import('…')`, `require('…')`. Deliberately not a
 * parser: a regex over source is enough to find specifiers, and a missed exotic
 * form fails open (no false positive) rather than blocking a build.
 *
 * The leading class rejects a quote, so `params.get('from') ?? ''` cannot be
 * read as an import of `) ?? `. */
const SPECIFIER = /(?:^|[^\w'"`$.])(?:from|import|require)\s*\(?\s*(['"])([^'"]+)\1/gm

/* `import type { X } from 'y'` / `export type { X } from 'y'`. Type-only
 * specifiers are erased by `verbatimModuleSyntax`, so they are never a runtime
 * dependency of the published JS. */
const TYPE_ONLY = /^\s*(?:import|export)\s+type\b/

const isTestFile = (path) =>
  /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
  || /(?:^|\/)(?:specs|__tests__|__mocks__|test-utils)(?:\/|$)/.test(path)

/* Type-only statements, including the multi-line brace form. Removed before
 * scanning so their specifiers never count. */
const TYPE_ONLY_STATEMENT = /^[ \t]*(?:import|export)[ \t]+type[ \t][\s\S]*?from[ \t]*['"][^'"]+['"]/gm

/**
 * tsconfig `paths` keys (`@primitives`, `@domain/*`, `@/*`) — in-package
 * aliases, not packages. Read from the package's own tsconfig so the list
 * cannot drift.
 */
const aliasPrefixes = (dir) => {
  const prefixes = []
  for (const name of ['tsconfig.json', 'tsconfig.build.json']) {
    let text
    try {
      text = readFileSync(join(dir, name), 'utf8')
    } catch {
      continue
    }
    // tsconfig files are JSONC; keep strings, drop comments and trailing commas.
    const json = text.replace(
      /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\/|,(?=\s*[}\]])/g,
      (match, string) => string ?? '',
    )
    const paths = JSON.parse(json).compilerOptions?.paths ?? {}
    for (const key of Object.keys(paths)) prefixes.push(key.replace(/\*$/, ''))
  }
  return prefixes
}

/**
 * `lodash/toLower` → `lodash`; `@scope/pkg/sub` → `@scope/pkg`. Relative,
 * absolute and aliased specifiers are not packages and resolve to `null`.
 */
const toPackageName = (specifier, aliases) => {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return null
  if (specifier.startsWith('node:')) return null
  if (aliases.some((prefix) => specifier === prefix || specifier.startsWith(prefix))) return null
  const segments = specifier.split('/')
  const name = specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]
  return BUILTINS.has(name) ? null : name
}

const walk = (dir, acc = []) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules' && entry !== 'dist') walk(full, acc)
    } else if (SOURCE_EXTENSIONS.has(entry.slice(entry.lastIndexOf('.')))) {
      acc.push(full)
    }
  }
  return acc
}

const listWorkspaces = () => {
  const found = []
  for (const group of WORKSPACE_GLOBS) {
    const groupDir = join(UI_ROOT, group)
    let entries
    try {
      entries = readdirSync(groupDir)
    } catch {
      continue
    }
    for (const entry of entries) {
      const dir = join(groupDir, entry)
      try {
        if (!statSync(join(dir, 'package.json')).isFile()) continue
      } catch {
        continue
      }
      found.push(dir)
    }
  }
  return found
}

let failed = false

for (const dir of listWorkspaces()) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  /* Only published tarballs can be broken by a missing declaration. An app is
   * built in place, against the hoisted tree, and never installed by anyone. */
  if (pkg.private !== false) continue
  const aliases = aliasPrefixes(dir)
  const srcDir = join(dir, 'src')
  let files
  try {
    files = walk(srcDir).filter((file) => !isTestFile(file.slice(srcDir.length)))
  } catch {
    continue
  }

  const declared = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
    ...Object.keys(pkg.optionalDependencies ?? {}),
    pkg.name,
  ])

  const missing = new Map()
  for (const file of files) {
    const code = readFileSync(file, 'utf8').replace(TYPE_ONLY_STATEMENT, '')
    for (const [, , specifier] of code.matchAll(SPECIFIER)) {
      const name = toPackageName(specifier, aliases)
      if (name === null || declared.has(name)) continue
      if (!missing.has(name)) missing.set(name, [])
      missing.get(name).push(`${file.slice(UI_ROOT.length + 1)} (${specifier})`)
    }
  }

  if (missing.size > 0) {
    failed = true
    console.error(`✗ ${pkg.name} imports packages it does not declare:`)
    for (const [name, where] of missing) {
      console.error(`    ${name}`)
      for (const line of where.slice(0, 3)) console.error(`      ${line}`)
      if (where.length > 3) console.error(`      … and ${where.length - 3} more`)
    }
  }
}

if (failed) {
  console.error(
    '\nAdd each package to that workspace’s `dependencies` (or `peerDependencies`),'
    + '\nor drop the import. Hoisting hides this inside the monorepo; a published'
    + '\ntarball installed on its own does not.',
  )
  process.exit(1)
}

console.log('✓ every workspace declares the packages its published source imports')
