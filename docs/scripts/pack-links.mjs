#!/usr/bin/env node
// Pins the relative links in a package's shipped Markdown at pack time, then puts the source back.
//
// Usage, from a package folder (wired as its prepack / postpack):
//   node <repo>/docs/scripts/pack-links.mjs rewrite
//   node <repo>/docs/scripts/pack-links.mjs restore
//
// Source keeps relative links, the house style. An installed package holds only what `npm pack` ships,
// so a link to anything else is dead in node_modules. `rewrite` asks npm what ships, rewrites every
// link in shipped Markdown whose target does not ship to https://github.com/.../blob|tree/v<root version>/<path>
// (the release tag; release:bump sets the root version), and saves the originals; `restore` writes them back.
// A pack that fails between the two leaves the originals file in place, and the next `rewrite` refuses.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Imported from a workspace package, not docs/scripts/lib/: mdk-skill ships to npm and runs the same
// rewrite when it assembles, so the function lives there, and a published package cannot import from docs/scripts/.
import { rewriteRepoLinks } from '../../packages/mdk-skill/src/index.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ORIGINALS = '.pack-originals.json'
// The ref deadLinks pins each dead link to, then searches for; one constant keeps the pin and the search in step.
const CHECK_REF = 'check'
const CHECK_PINNED = new RegExp(`/(?:blob|tree)/${CHECK_REF}/([^)\\s>#]+)`, 'g')

// True for an absolute path that ships: a listed file, a folder holding one, or the package root.
function shipsFrom (pkgDir, files) {
  const shipped = new Set(files)
  return (abs) => {
    const rel = path.relative(pkgDir, abs).split(path.sep).join('/')
    return rel === '' || shipped.has(rel) || files.some((f) => f.startsWith(`${rel}/`))
  }
}

/**
 * List each link in shipped Markdown to a repo file outside `files`, as `<file>:<line> -> <repo path>`.
 * `read(file)` returns the shipped text (from the tarball); links resolve against `pkgDir` in the source tree,
 * because a link out of an extracted copy points at nothing and would be left alone.
 * Only links whose target exists but does not ship: a target that exists nowhere is left alone here and is
 * caught by `npm run link-check`, which resolves every in-repo link on every pull request.
 */
export function deadLinks ({ pkgDir, files, read, repoRoot = REPO_ROOT }) {
  const ships = shipsFrom(pkgDir, files)
  const dead = []
  for (const file of files.filter((f) => f.endsWith('.md'))) {
    const abs = path.join(pkgDir, file)
    const lines = read(file).split('\n')
    const pinned = rewriteRepoLinks(lines.join('\n'), { distFile: abs, srcFile: abs, ref: CHECK_REF, repoRoot, ships }).split('\n')
    // Each dead link is now pinned to .../blob|tree/<CHECK_REF>/<repo path>; name each one, not the whole line.
    lines.forEach((line, i) => {
      if (line === pinned[i]) return
      for (const [, target] of pinned[i].matchAll(CHECK_PINNED)) dead.push(`${file}:${i + 1} -> ${target}`)
    })
  }
  return dead
}

/**
 * Rewrite the shipped Markdown in `pkgDir`; `files` are the shipped paths, relative to it.
 * Returns how many files changed.
 */
export function rewritePackage ({ pkgDir, files, ref, repoRoot = REPO_ROOT }) {
  const saved = path.join(pkgDir, ORIGINALS)
  if (fs.existsSync(saved)) throw new Error(`${saved} is left from an aborted pack; run \`restore\` first (it writes the saved originals back over these files)`)
  const ships = shipsFrom(pkgDir, files)
  const originals = {}
  const rewritten = {}
  for (const file of files.filter((f) => f.endsWith('.md'))) {
    const abs = path.join(pkgDir, file)
    const body = fs.readFileSync(abs, 'utf8')
    const next = rewriteRepoLinks(body, { distFile: abs, srcFile: abs, ref, repoRoot, ships })
    if (next !== body) [originals[file], rewritten[file]] = [body, next]
  }
  // Save every original before writing any rewrite, so an interrupted run can always be restored.
  // Nothing to rewrite means nothing to restore, so no file that would block the next run.
  if (Object.keys(originals).length) fs.writeFileSync(saved, JSON.stringify(originals))
  for (const [file, next] of Object.entries(rewritten)) fs.writeFileSync(path.join(pkgDir, file), next)
  return Object.keys(rewritten).length
}

/**
 * Put back what rewritePackage saved. Safe to run when there is nothing to restore.
 */
export function restorePackage (pkgDir) {
  const saved = path.join(pkgDir, ORIGINALS)
  if (!fs.existsSync(saved)) return
  for (const [file, body] of Object.entries(JSON.parse(fs.readFileSync(saved, 'utf8')))) {
    fs.writeFileSync(path.join(pkgDir, file), body)
  }
  fs.rmSync(saved)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkgDir = process.cwd()
  const command = process.argv[2]
  if (command === 'restore') {
    restorePackage(pkgDir)
  } else if (command === 'rewrite') {
    // --ignore-scripts: asking npm what ships must not run this prepack again.
    const [{ files }] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: pkgDir, encoding: 'utf8' }))
    const { version } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
    const changed = rewritePackage({ pkgDir, files: files.map((f) => f.path), ref: `v${version}` })
    // stderr: stdout belongs to npm, and `npm pack --json` must stay parseable.
    console.error(`pack-links: ${changed} shipped Markdown file(s) pinned to v${version}`)
  } else {
    console.error('usage: pack-links.mjs rewrite|restore')
    process.exit(2)
  }
}
