#!/usr/bin/env node
// Dependency hygiene for the backend packages (every tracked backend/**/package.json). Prints one
// line per problem and exits 1 if there are any.
//
// Usage: npm run check:deps
//
// Checks:
//   exact      a third-party runtime dependency (`dependencies`) is pinned to an exact version.
//              Internal @tetherto/mdk-* pins are release:check's business (^<version>); `npm:`,
//              `file:` and git specs are left alone. peerDependencies stay ranges.
//   same       a dependency has the same spec in every backend package and field that lists it.
//   undeclared a module a package requires is not in its manifest: runtime code needs it in
//              `dependencies` (or `peerDependencies`), tests/mocks/fixtures in any field. A
//              monorepo install hoists everything, so this would only fail for someone installing
//              the package from npm.
//   unused     a declared dependency is never required: a runtime dependency by runtime code, a
//              dev dependency by anything (a dev tool counts as used when a `scripts` entry runs it).
//
// A Worker package's (one with an mdk-contract.json) `mock/` is runtime code: `mdk run` with
// `mock: true` loads the installed package's mock/server.js, so what it requires must be in
// `dependencies`.
//
// It reads only the files, so it needs no install. Imports are found with a few regexes (require,
// static and dynamic import); comments are skipped.

import fs from 'node:fs'
import path from 'node:path'
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'

import { INTERNAL_PREFIX, REPO_ROOT, readManifest, trackedFiles } from './release/lib.mjs'

// Dev tools whose command differs from their package name (and its last segment), so a `scripts`
// entry cannot be matched to them by name alone. Only these need listing; `brittle`, `c8`, `vitest`
// and the like are found by name.
const COMMANDS = new Map([['bfx-lint-js', '@bitfinex/lint-js']])

// Specifiers a plugin loader hands to the files it loads (createModuleContext's `ambient`): they are
// intercepted by name and never resolved, so nothing has to be installed for them.
const AMBIENT = new Set(['@tetherto/mdk-gateway/plugin', '@tetherto/mdk-worker/device', '@tetherto/mdk-mcp/plugin'])

// Paths (relative to the package) that are not shipped runtime code.
const NON_RUNTIME = /(^|\/)(tests?|mock|mocks|fixtures|scripts|scenarios|bench|coverage)(\/|$)|\.test\.[cm]?js$|(^|\/)(eslint|smoke)\.config\.[cm]?js$/

// A Worker's top-level mock/ is loaded by the CLI at runtime (see the header); anything test-like
// inside it is still not.
export function isRuntime(rel, isWorker) {
  if (isWorker && rel.startsWith('mock/')) return !NON_RUNTIME.test(rel.slice('mock/'.length))
  return !NON_RUNTIME.test(rel)
}

// Package names the package's own npm scripts invoke, by command name.
export function scriptTools(scripts = {}) {
  const out = new Set()
  for (const cmd of Object.values(scripts)) {
    if (typeof cmd !== 'string') continue
    for (const word of cmd.split(/[\s;&|()'"`]+/)) {
      if (!word || word.startsWith('-')) continue
      const bin = word.split('/').pop()
      out.add(COMMANDS.get(bin) ?? bin)
    }
  }
  return out
}
const runByScript = (name, tools) => tools.has(name) || tools.has(name.split('/').pop())

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))

const IMPORT_RES = [
  // `require(…)`, and lazy/injectable loaders such as `this._require(…)`
  /(?:\b|_)require\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\.resolve\(\s*['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  /^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm,
  /^\s*export\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/gm,
]

function packageName(spec) {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) return null
  if (BUILTINS.has(spec) || BUILTINS.has(spec.split('/')[0])) return null
  return spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
}

// Line comments and JSDoc/block-comment lines only: stripping /* … */ spans would also eat code
// after a string such as '/*'.
function stripComments(src) {
  return src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n')
}

export function importsOf(src) {
  const out = new Set()
  const code = stripComments(src)
  for (const re of IMPORT_RES) {
    for (const m of code.matchAll(re)) {
      if (AMBIENT.has(m[1])) continue
      const name = packageName(m[1])
      if (name) out.add(name)
    }
  }
  return out
}

function sourceFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (fs.existsSync(path.join(full, 'package.json'))) continue // a nested package checks itself
      sourceFiles(full, base, out)
    } else if (/\.[cm]?js$/.test(entry.name)) {
      out.push(path.relative(base, full).split(path.sep).join('/'))
    }
  }
  return out
}

const isExact = (spec) => /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(spec)
const isRegistryRange = (spec) => !/^(npm:|file:|link:|workspace:|git\+|git:|github:|https?:)/.test(spec) && !spec.includes('/')

export function checkDeps(cwd = REPO_ROOT) {
  const problems = []
  const manifests = trackedFiles('backend/*package.json', cwd)
    .filter((file) => path.basename(file) === 'package.json')
    .map((file) => ({ file, dir: path.dirname(file), json: readManifest(file, cwd) }))

  const specs = new Map() // name -> Map(spec -> [file:field])
  for (const { file, dir, json } of manifests) {
    const deps = json.dependencies ?? {}
    const dev = json.devDependencies ?? {}
    const peer = json.peerDependencies ?? {}

    for (const [name, spec] of Object.entries(deps)) {
      if (!name.startsWith(INTERNAL_PREFIX) && isRegistryRange(spec) && !isExact(spec)) {
        problems.push(`exact\t${file}\tdependencies.${name}@${spec} (pin an exact version)`)
      }
    }
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [name, spec] of Object.entries(json[field] ?? {})) {
        if (name.startsWith(INTERNAL_PREFIX)) continue
        if (!specs.has(name)) specs.set(name, new Map())
        const bySpec = specs.get(name)
        if (!bySpec.has(spec)) bySpec.set(spec, [])
        bySpec.get(spec).push(`${file}:${field}`)
      }
    }

    const isWorker = fs.existsSync(path.join(cwd, dir, 'mdk-contract.json'))
    const runtime = new Map()
    const other = new Map()
    for (const rel of sourceFiles(path.join(cwd, dir))) {
      const target = isRuntime(rel, isWorker) ? runtime : other
      for (const name of importsOf(fs.readFileSync(path.join(cwd, dir, rel), 'utf8'))) {
        if (name === json.name) continue
        if (!target.has(name)) target.set(name, rel)
      }
    }

    for (const [name, rel] of runtime) {
      if (name in deps || name in peer) continue
      const where = name in dev ? ' (only in devDependencies)' : ''
      problems.push(`undeclared\t${file}\t${name} required by ${rel}${where}`)
    }
    for (const [name, rel] of other) {
      if (name in deps || name in dev || name in peer) continue
      problems.push(`undeclared\t${file}\t${name} required by ${rel} (add it to devDependencies)`)
    }
    for (const name of Object.keys(deps)) {
      if (!runtime.has(name)) {
        const where = other.has(name) ? ' (only tests use it: move it to devDependencies)' : ''
        problems.push(`unused\t${file}\tdependencies.${name} is never required at runtime${where}`)
      }
    }
    const tools = scriptTools(json.scripts)
    for (const name of Object.keys(dev)) {
      if (runtime.has(name) || other.has(name) || runByScript(name, tools)) continue
      problems.push(`unused\t${file}\tdevDependencies.${name} is never required`)
    }
  }

  for (const [name, bySpec] of specs) {
    if (bySpec.size < 2) continue
    const list = [...bySpec].map(([spec, where]) => `${spec} (${where.join(', ')})`).join('; ')
    problems.push(`same\t${name}\tone version across backend packages, found: ${list}`)
  }

  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkDeps()
  for (const p of problems) console.log(p)
  console.log(problems.length ? `check:deps FAILED (${problems.length} problem(s))` : 'check:deps OK')
  process.exit(problems.length ? 1 : 0)
}
