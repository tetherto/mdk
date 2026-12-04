#!/usr/bin/env node
// Render the verification report from run-checks.mjs output.
//
//   node render-report.mjs --results <out>/results.json --out VERIFICATION-REPORT-<date>.md
//   node render-report.mjs --results <out>/results.json --blueprint <out>/blueprint.json --notes <out>/notes.json --out <file> --force
//
// --blueprint and --notes default to blueprint.json and notes.json beside results.json, when present.
// Refuses to overwrite an existing file (or follow a symlink) unless --force; --force still refuses symlinks.

import fs from 'node:fs'
import path from 'node:path'
import { renderReport } from './lib.mjs'

const argv = process.argv.slice(2)
const flags = {}
for (let i = 0; i < argv.length; i++) {
  const key = argv[i].replace(/^--/, '')
  if (key === 'force') flags.force = true
  else if (['results', 'blueprint', 'notes', 'out'].includes(key) && argv[i + 1] != null) flags[key] = argv[++i]
  else fail(`unknown or incomplete flag ${argv[i]}`)
}
if (!flags.results) fail('--results <results.json> is required')

function fail (msg) {
  console.error(`render-report: ${msg}`)
  process.exit(2)
}

function load (file, required) {
  if (!file || !fs.existsSync(file)) {
    if (required) fail(`${file} not found`)
    return null
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    fail(`${file} is not valid JSON: ${err.message}`)
  }
}

const resultsPath = path.resolve(flags.results)
const dir = path.dirname(resultsPath)
const results = load(resultsPath, true)
const blueprint = load(flags.blueprint ? path.resolve(flags.blueprint) : path.join(dir, 'blueprint.json'), !!flags.blueprint)
const notes = load(flags.notes ? path.resolve(flags.notes) : path.join(dir, 'notes.json'), !!flags.notes) || {}

const out = path.resolve(flags.out || path.join(dir, `VERIFICATION-REPORT-${results.date}.md`))
let stat = null
try { stat = fs.lstatSync(out) } catch {}
if (stat?.isSymbolicLink()) fail(`${out} is a symlink; refusing to write through it`)
if (stat && !flags.force) fail(`${out} already exists; pass --force to replace it`)

fs.writeFileSync(out, renderReport(results, { blueprint, notes }))
console.error(`wrote ${out}`)
