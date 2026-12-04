#!/usr/bin/env node
// Compile capacity profiles into references/envelope.json.
//
//   node compile-envelope.mjs                     # every run in DEFAULT_FROM
//   node compile-envelope.mjs --from ../../../../../backend/tests/benchmark/results
//   node compile-envelope.mjs --from <dir> [--from <dir> ...] --out ../references/envelope.json
//
// DEFAULT_FROM lists the published runs the shipped envelope is built from. When
// a run is published under backend/tests/benchmark/published/, add it here,
// recompile, and re-run eval-held-out.mjs. Any --from replaces the list.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileEnvelope } from './lib.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = path.resolve(SCRIPT_DIR, '..')
const REPO_ROOT = path.resolve(SKILL_DIR, '..', '..', '..', '..', '..')
const PUBLISHED = path.join(REPO_ROOT, 'backend', 'tests', 'benchmark', 'published')
const DEFAULT_FROM = [
  path.join(PUBLISHED, '2026-08-26-epyc7b12'),
  path.join(PUBLISHED, '2026-10-27-m3max')
]
const DEFAULT_OUT = path.join(SKILL_DIR, 'references', 'envelope.json')
const NO_TIMESTAMP = '1970-01-01T00:00:00.000Z'

const args = process.argv.slice(2)
const fromDirs = []
let outPath = DEFAULT_OUT
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--from') fromDirs.push(path.resolve(args[++i]))
  else if (args[i] === '--out') outPath = path.resolve(args[++i])
  else {
    console.error(`unknown flag ${args[i]}`)
    process.exit(2)
  }
}
if (!fromDirs.length) fromDirs.push(...DEFAULT_FROM)

const raw = []
for (const dir of fromDirs) {
  if (!fs.existsSync(dir)) {
    console.error(`compile-envelope: source dir missing: ${dir}`)
    process.exit(1)
  }
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()
  if (!files.length) {
    console.error(`compile-envelope: no .json profiles in ${dir}`)
    process.exit(1)
  }
  for (const n of files) raw.push(JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')))
}

// The newest run's end time, not the wall clock, so recompiling the same
// reports writes a byte-identical envelope.
const ends = raw.map((r) => r.timestamps?.endUtc).filter(Boolean).sort()
const compiledAt = ends.length ? ends[ends.length - 1] : NO_TIMESTAMP

const sourceLabel = fromDirs.map((dir) => {
  const relative = path.relative(REPO_ROOT, dir)
  return relative.startsWith('..') ? path.basename(dir) : relative.split(path.sep).join('/')
}).join(', ')

const envelope = compileEnvelope(raw, { compiledAt, sourceLabel })
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(envelope, null, 2) + '\n')
console.error(`compiled ${envelope.profiles.length} profile(s) from ${raw.length} report(s) -> ${outPath} (${envelope.provenance.kind})`)
