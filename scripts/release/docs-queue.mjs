#!/usr/bin/env node
// The release's docs queue: merged PRs still labelled docs-required or docs-review-required, scoped to this release.
// Exit 1 holds the release (docs/reference/maintainers/README.md#docs-code-parity); exit 2: cannot decide (bad ref, no
// previous tag, shallow clone, gh failure).
//
// Usage: npm run release:docs-queue -- <version> [--ref <ref>]
//        npm run release:docs-queue -- --all
//
// --all prints every labelled merged PR, oldest release first; always exits 0.
//
// <ref> (default HEAD) is the release branch tip. A PR is in the release when its merge commit is in <ref> (merged to
// develop before the cut, or hotfixed onto the release branch), and carried over when it is already in the previous
// vX.Y.Z tag.

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { REPO_ROOT, assertSemver, git } from './lib.mjs'

const LABELS = ['docs-required', 'docs-review-required']
const DEFERRED = 'docs-deferred'
const FETCH_LIMIT = 1000

export function parseArgs (args) {
  let ref = 'HEAD'
  let all = false
  const rest = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--all') all = true
    else if (args[i] === '--ref') {
      ref = args[++i]
      if (!ref || ref.startsWith('--')) throw new Error('--ref needs a value: --ref <ref>')
    } else if (args[i].startsWith('--')) {
      throw new Error(`unknown option ${args[i]}`)
    } else rest.push(args[i])
  }
  if (!all) assertSemver(rest[0])
  return { version: rest[0], ref, all }
}

const parse = (v) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number)
const below = (a, b) => {
  const [x, y] = [parse(a), parse(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]
  return false
}
const PLAIN = /^v\d+\.\d+\.\d+$/
const byVersion = (a, b) => (below(a, b) ? -1 : 1)

// The highest plain release tag (vX.Y.Z, no pre-release) below <version>, or null.
export function previousTag (version, tags) {
  return tags
    .filter((t) => PLAIN.test(t) && below(t, version))
    .sort(byVersion)
    .at(-1) ?? null
}

// Items in the release, split into carried (already shipped once, owing docs) and fresh.
export function queueOf (items, { tip, prev, isAncestor }) {
  if (!prev) throw new Error('no previous release tag: fetch the tags (git fetch --tags upstream)')
  const unplaced = items.find((i) => !i.sha)
  if (unplaced) throw new Error(`${prRef(unplaced)} has no merge commit from gh; cannot place it in a release`)
  const shipped = (i) => isAncestor(i.sha, prev)
  const inThis = items.filter((i) => isAncestor(i.sha, tip))
  return { carried: inThis.filter(shipped), fresh: inThis.filter((i) => !shipped(i)) }
}

const prRef = (i) => `${i.repo}#${i.number}`

// One item per PR, with every docs label it carries.
export function mergeLabelled (items) {
  const byRef = new Map()
  for (const i of items) {
    const seen = byRef.get(prRef(i))
    if (seen) seen.labels = [...new Set([...seen.labels, ...i.labels])]
    else byRef.set(prRef(i), { ...i, labels: [...i.labels] })
  }
  return [...byRef.values()]
}

// x.0.0 or x.0.0-<pre-release>, from 1.0.0: the releases that docs-code parity bars from deferring docs
// (docs/reference/maintainers/README.md#docs-code-parity).
export function isMajor (version) {
  const m = /^v?(\d+)\.0\.0(?:-.+)?$/.exec(version ?? '')
  return m !== null && Number(m[1]) >= 1
}

export function verdict ({ carried, fresh }, { major = false } = {}) {
  const freshReason = (i) => major
    ? `${prRef(i)} ${i.title}: new; clear it, a MAJOR and its release candidates take no deferral`
    : `${prRef(i)} ${i.title}: new; clear it, or add ${DEFERRED} to ship it without its docs`
  const reasons = [
    ...carried.map((i) => `${prRef(i)} ${i.title}: carried over from the previous release; it has used its one deferral`),
    ...fresh.filter((i) => major || !i.labels.includes(DEFERRED)).map(freshReason)
  ]
  return { ok: reasons.length === 0, reasons }
}

export function formatQueue ({ carried, fresh }) {
  const all = [...carried.map((i) => [i, ', carried over']), ...fresh.map((i) => [i, ''])]
  if (all.length === 0) return '- Docs queue: none'
  return ['- Docs queue:', ...all.map(([i, note]) => `  - [${prRef(i)}](${i.url}) ${i.title} (${i.labels.join(', ')}${note})`)].join('\n')
}

// The earliest plain release tag among the tags that contain a PR's merge commit, or null when none has shipped it.
export function firstRelease (tagsContaining) {
  return tagsContaining.filter((t) => PLAIN.test(t)).sort(byVersion)[0] ?? null
}

// Where a PR sits for the worklist. Only 'released' carries a release tag.
export function placeOf (sha, { inClone, tagsContaining }) {
  if (!sha) return { placement: 'no-merge-commit' }
  if (!inClone(sha)) return { placement: 'not-in-clone' }
  const release = firstRelease(tagsContaining(sha))
  return release ? { placement: 'released', release } : { placement: 'unreleased' }
}

// Worklist order and wording for each placement, oldest debt first.
const PLACEMENTS = {
  released: { rank: 0, where: (i) => `shipped in ${i.release}` },
  unreleased: { rank: 1, where: () => 'not released yet' },
  'not-in-clone': { rank: 2, where: () => 'merge commit not in this clone: fetch upstream' },
  'no-merge-commit': { rank: 3, where: () => 'no merge commit from gh' }
}

export function formatWorklist (items) {
  if (items.length === 0) return '- Docs worklist: none'
  const order = (i) => [PLACEMENTS[i.placement].rank, ...(i.release ? parse(i.release) : [0, 0, 0]), i.number]
  const sorted = [...items].sort((a, b) => {
    const [x, y] = [order(a), order(b)]
    const k = x.findIndex((v, n) => v !== y[n])
    return k === -1 ? 0 : x[k] - y[k]
  })
  return ['- Docs worklist:', ...sorted.map((i) =>
    `  - [${prRef(i)}](${i.url}) ${i.title} (${i.labels.join(', ')}; ${PLACEMENTS[i.placement].where(i)})`)].join('\n')
}

export function resolveCommit (rev, cwd = REPO_ROOT) {
  try {
    return git(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], cwd).trim()
  } catch {
    throw new Error(`${rev} is not a commit in this clone: fetch it, or check --ref`)
  }
}

const inClone = (sha, cwd = REPO_ROOT) => {
  try { git(['cat-file', '-e', `${sha}^{commit}`], cwd); return true } catch { return false }
}

// True or false from git; a commit not in this clone is not in the release. Any other git failure throws.
export function isAncestor (sha, tip, cwd = REPO_ROOT) {
  if (!inClone(sha, cwd)) return false
  try {
    git(['merge-base', '--is-ancestor', sha, tip], cwd)
    return true
  } catch (err) {
    if (err.status === 1) return false
    throw err
  }
}

function gh (args) {
  return execFileSync('gh', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

// gh stops at --limit without saying so; a full page may be a cut-off queue, so it cannot be trusted.
export function assertComplete (list, limit, what) {
  if (list.length >= limit) throw new Error(`${what}: reached the fetch limit of ${limit}; cannot confirm the full list`)
}

function listLabelled (repo, label) {
  const json = gh(['pr', 'list', '-R', repo, '--label', label, '--state', 'merged', '--limit', String(FETCH_LIMIT),
    '--json', 'number,title,url,mergeCommit,labels'])
  const prs = JSON.parse(json)
  assertComplete(prs, FETCH_LIMIT, `${repo} ${label}`)
  const docsLabels = (p) => p.labels.map((l) => l.name).filter((n) => LABELS.includes(n) || n === DEFERRED)
  return prs.map((p) => ({ repo, number: p.number, title: p.title, url: p.url, sha: p.mergeCommit?.oid, labels: docsLabels(p) }))
}

function main (args) {
  const { version, ref, all } = parseArgs(args)
  if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    throw new Error('shallow clone: ancestry needs full history (git fetch --unshallow)')
  }
  // From a fork, list the parent's PRs.
  const self = gh(['repo', 'view', '--json', 'nameWithOwner,parent', '--jq', '.parent.nameWithOwner // .nameWithOwner']).trim()
  const items = mergeLabelled(LABELS.flatMap((label) => listLabelled(self, label)))
  if (all) {
    const tagsContaining = (sha) => git(['tag', '--contains', sha, '--list', 'v*']).split('\n').filter(Boolean)
    console.log(formatWorklist(items.map((i) => ({ ...i, ...placeOf(i.sha, { inClone, tagsContaining }) }))))
    return 0
  }
  const tip = resolveCommit(ref)
  const prev = previousTag(version, git(['tag', '-l', 'v*']).split('\n').filter(Boolean))
  const queue = queueOf(items, { tip, prev, isAncestor })
  const { ok, reasons } = verdict(queue, { major: isMajor(version) })

  console.log(formatQueue(queue))
  for (const r of reasons) console.log(`HOLD\t${r}`)
  console.log(ok
    ? `release:docs-queue OK for ${version} (previous release ${prev})`
    : `release:docs-queue HOLD for ${version}: ${reasons.length} item(s) must clear first`)
  return ok ? 0 : 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (err) {
    console.error(`release:docs-queue: ${err.message}`)
    process.exit(2)
  }
}
