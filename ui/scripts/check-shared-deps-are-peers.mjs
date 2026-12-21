#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * A package that carries module state must be installed once, not once per
 * consumer. For those packages a published workspace declares a
 * `peerDependency`, never a `dependency`.
 *
 * `dependencies` lets a package manager give each consumer its own copy. For
 * ordinary libraries that is harmless. For these it is not: every one of them
 * holds state at module scope, and a second instance splits that state without
 * raising anything.
 *
 *   @tetherto/mdk-ui-foundation  `authStore`, the active-auth-store registry
 *                                `mdkFetch` reads, and the session epoch
 *   @tetherto/mdk-react-adapter  `MdkContext` — a React context only matches a
 *                                provider from the same module instance
 *   @tetherto/mdk-react-devkit   pulls the two above in, so a second copy of it
 *                                is a second copy of them
 *   @tanstack/react-query        `QueryClientProvider`'s context, same rule
 *   zustand                      the vanilla stores above are created by it
 *
 * The failure is silent: the co-pilot watches store A while the app's
 * `passwordAuth()` claimed store B, the sign-out wipe never fires, and
 * `mdkFetch` sends no token.
 *
 * Nothing is duplicated under npm today — every range is `^1.0.0` and npm
 * dedupes — so this does not fail in CI by accident. It is here because the
 * guarantee is one a lockfile cannot express: pnpm's isolated layout, Yarn PnP,
 * `npm link`, or a consumer pinning one package a major behind all reintroduce
 * the duplicate, and `dependencies` is what lets them.
 *
 * This only says where a declaration may not live. `check-declared-deps.mjs`
 * says there must be one at all, for anything the published source imports —
 * so between them, an import of one of these resolves to `peerDependencies` or
 * the build fails.
 *
 * Usage: node scripts/check-shared-deps-are-peers.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const UI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_DIR = join(UI_ROOT, 'packages')

/**
 * ui-foundation is the root of the graph: it is a peer of everything above it,
 * so a consumer resolves one copy of it, and one copy of what it alone pulls
 * in. Those two may stay plain dependencies *there* — and nowhere else.
 *
 * The exemption is deliberately one package and two names. It is not "whoever
 * owns the singleton gets to keep it": `@tanstack/react-query` has no such
 * owner. react-adapter re-exports `QueryClientProvider`, but the consumer calls
 * `useQuery` itself, so the instance has to be the app's — carrying it as a
 * dependency is the duplicate-context bug, not an exemption from it.
 */
const ROOT_PACKAGE = '@tetherto/mdk-ui-foundation'
const ROOT_OWNED = new Set(['zustand', '@tanstack/query-core'])

/** Shared outright — no workspace may depend on one of these non-peer-wise. */
const SHARED = ['@tanstack/query-core', '@tanstack/react-query', 'zustand']

/** The names a published package must not list under `dependencies`. */
const offendersIn = (pkg, workspaceNames) => {
  const dependencies = pkg.dependencies ?? {}
  const exempt = (name) => pkg.name === ROOT_PACKAGE && ROOT_OWNED.has(name)
  return [...workspaceNames, ...SHARED].filter(
    (name) => name !== pkg.name && name in dependencies && !exempt(name),
  )
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

const workspaceNames = new Set()
const manifests = []

for (const entry of readdirSync(PACKAGES_DIR)) {
  const dir = join(PACKAGES_DIR, entry)
  let pkg
  try {
    if (!statSync(join(dir, 'package.json')).isFile()) continue
    pkg = readJson(join(dir, 'package.json'))
  } catch {
    continue
  }
  workspaceNames.add(pkg.name)
  /* Only a published tarball can be installed twice. An app is built in place
   * against the hoisted tree and never installed by anyone. */
  if (pkg.private === false) manifests.push({ dir: `packages/${entry}`, pkg })
}

/* The exempt package must still be a workspace, so renaming or dropping it
 * cannot leave a stale exemption behind that silently re-allows a dependency. */
if (!workspaceNames.has(ROOT_PACKAGE)) {
  console.error(`✗ ${ROOT_PACKAGE} is exempt for ${[...ROOT_OWNED].join(', ')} but is not a workspace in ui/packages.`)
  process.exit(1)
}

/*
 * Run the rule over known-good and known-bad manifests before reporting on the
 * real ones. A guard that stops biting reports a clean tree, which is worse
 * than no guard — and the way it stops biting is an exemption widened by one
 * name, which is a one-line edit nobody reviews twice.
 *
 * The first case is the one this file was added for: @tanstack/react-query
 * back under react-adapter's dependencies. It passed both packaging checks
 * until the exemption above was narrowed to ui-foundation.
 */
const SELF_TEST = [
  { offends: true, name: '@tetherto/mdk-react-adapter', dependencies: { '@tanstack/react-query': '^5.59.0' } },
  { offends: true, name: '@tetherto/mdk-react-adapter', dependencies: { '@tetherto/mdk-ui-foundation': '^1.0.0' } },
  { offends: true, name: '@tetherto/mdk-react-devkit', dependencies: { '@tetherto/mdk-react-adapter': '^1.0.0' } },
  { offends: true, name: '@tetherto/mdk-ui-agent', dependencies: { zustand: '^5.0.0' } },
  { offends: true, name: '@tetherto/mdk-ui-foundation', dependencies: { '@tanstack/react-query': '^5.59.0' } },
  { offends: false, name: '@tetherto/mdk-ui-foundation', dependencies: { zustand: '^5.0.0', '@tanstack/query-core': '^5.59.0' } },
  { offends: false, name: '@tetherto/mdk-react-adapter', dependencies: { 'date-fns-tz': '^3.2.0' } },
]

for (const { offends, ...pkg } of SELF_TEST) {
  const got = offendersIn(pkg, workspaceNames).length > 0
  if (got !== offends) {
    console.error(
      `✗ this check no longer works: ${pkg.name} with ${JSON.stringify(pkg.dependencies)}`
      + ` under "dependencies" should ${offends ? 'fail' : 'pass'}, and does not.`
      + '\n  Fix the rule rather than the case -- the case is the thing being guarded.',
    )
    process.exit(1)
  }
}

let failed = false

for (const { dir, pkg } of manifests) {
  const offenders = offendersIn(pkg, workspaceNames)

  if (offenders.length > 0) {
    failed = true
    console.error(`✗ ${pkg.name} (${dir}/package.json) carries shared packages under "dependencies":`)
    for (const name of offenders) console.error(`    ${name}: ${pkg.dependencies[name]}`)
  }
}

if (failed) {
  console.error(
    '\nMove each one to "peerDependencies" with the same range, and add a matching'
    + '\n"devDependencies" entry so the workspace still installs it to build and test'
    + '\nagainst. A consumer then resolves exactly one copy — which is the whole'
    + '\npoint, since these packages hold state at module scope.',
  )
  process.exit(1)
}

console.log(
  `✓ no published UI package carries a shared singleton under "dependencies"`
  + ` (${SELF_TEST.length} self-test cases first)`,
)
