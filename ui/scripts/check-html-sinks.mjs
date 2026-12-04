#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * Fail `npm run fullcheck` and CI's `lint-ui` job on a raw HTML sink in any
 * UI package's source.
 *
 * MDK renders names it did not choose: a device, container, PDU or pool name
 * comes back from the fleet, and a worker plugin or a spoofed device can set
 * one. Those strings land in the operator's authenticated session, so an HTML
 * sink there is not a cosmetic bug — it is privilege escalation into device
 * control, which is how `references/vuln-classes.md` already classifies this
 * boundary.
 *
 * The sink this was written for shipped for months: `LineChart` assembled its
 * tooltip as a template string and assigned it to `innerHTML`, which turned a
 * miner rename into script execution. React escapes by default and the rest of
 * the codebase builds DOM nodes, so there is no legitimate use left — compare
 * `primitives/utils/chart-tooltip.ts`, which builds the Chart.js tooltip with
 * `createElement` + `textContent`.
 *
 * Specs are exempt: a test asserting that a payload is *not* parsed has to
 * parse it somewhere to prove the point.
 *
 * Usage: node scripts/check-html-sinks.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

/* `fileURLToPath`, not `URL.pathname`: a pathname keeps the URL's percent
 * encoding, so a checkout under `/Users/Jane Doe/mdk` yields `Jane%20Doe` and
 * `readdirSync` throws instead of scanning — and on Windows a pathname is
 * `/C:/…`, which is not a path at all. `fullcheck` requires this script, so
 * either case would block a contributor rather than report a finding. */
const PACKAGES_DIR = fileURLToPath(new URL('../packages/', import.meta.url))
const UI_ROOT = fileURLToPath(new URL('..', import.meta.url))

/* Assignment forms that parse HTML. `+=` matters as much as `=` — appending to
 * `innerHTML` reparses the whole subtree — and the logical assignments are here
 * so the set is closed rather than a list of the two spellings someone thought
 * of. `(?!=)` keeps `==` and `===` out; `!==` never matches, since `!` is not
 * whitespace. See ASSIGNS_HTML_CASES, which proves each of these. */
const ASSIGNS_HTML = String.raw`\s*(?:\+|\|\||&&|\?\?)?=(?!=)`

/** Each sink, with the replacement a reviewer should ask for. */
const SINKS = [
  {
    pattern: new RegExp(String.raw`\.innerHTML${ASSIGNS_HTML}`),
    name: '.innerHTML =',
    fix: 'replaceChildren() with DOM nodes',
  },
  {
    pattern: new RegExp(String.raw`\.outerHTML${ASSIGNS_HTML}`),
    name: '.outerHTML =',
    fix: 'replaceWith() with DOM nodes',
  },
  {
    pattern: /\.insertAdjacentHTML\s*\(/,
    name: 'insertAdjacentHTML(',
    fix: 'insertAdjacentElement()',
  },
  {
    pattern: /dangerouslySetInnerHTML/,
    name: 'dangerouslySetInnerHTML',
    fix: 'render the value as a child',
  },
]

/**
 * Lines the patterns must flag, and lines they must not.
 *
 * Checked on every run, because a guard that silently stops matching is worse
 * than no guard: it reports a clean tree either way. `+= ` was missed by the
 * first version of this script and found in review — exactly the failure this
 * table exists to catch.
 */
const SELF_TEST = [
  ['el.innerHTML = value', true],
  ['el.innerHTML += value', true],
  ['el.innerHTML ||= value', true],
  ['el.innerHTML ??= value', true],
  ['node.outerHTML = value', true],
  ['node.outerHTML += value', true],
  ['el.insertAdjacentHTML("beforeend", value)', true],
  ['<div dangerouslySetInnerHTML={{ __html: value }} />', true],
  ['if (el.innerHTML === other) return', false],
  ['if (el.innerHTML !== other) return', false],
  ['const html = el.innerHTML', false],
  ['expect(el.outerHTML).toBe(x)', false],
]

const selfTestFailures = SELF_TEST.filter(
  ([line, shouldMatch]) => SINKS.some((s) => s.pattern.test(line)) !== shouldMatch,
)

if (selfTestFailures.length > 0) {
  console.error('✖ check-html-sinks self-test failed — the guard is not matching what it claims:')
  for (const [line, shouldMatch] of selfTestFailures) {
    console.error(`  ${shouldMatch ? 'missed' : 'false positive on'}: ${line}`)
  }
  process.exit(2)
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs'])

/** A test file, wherever the package happens to keep them. */
const isSpec = (path) =>
  /(^|\/)(specs|__tests__|test-utils)\//.test(path) || /\.(test|spec)\.[a-z]+$/.test(path)

const sourceFiles = (dir, acc = []) => {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.turbo') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) sourceFiles(full, acc)
    else if (SOURCE_EXTENSIONS.has(entry.slice(entry.lastIndexOf('.')))) acc.push(full)
  }
  return acc
}

const findings = []

for (const pkg of readdirSync(PACKAGES_DIR)) {
  const src = join(PACKAGES_DIR, pkg, 'src')
  let isDir = false
  try {
    isDir = statSync(src).isDirectory()
  } catch {
    continue
  }
  if (!isDir) continue

  for (const file of sourceFiles(src)) {
    const path = relative(UI_ROOT, file)
    if (isSpec(path)) continue

    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, i) => {
      // Comments describe sinks as often as they create them — this file does.
      if (/^\s*(?:\*|\/\/)/.test(line)) return
      for (const sink of SINKS) {
        if (sink.pattern.test(line)) {
          findings.push({ path, line: i + 1, sink, text: line.trim() })
        }
      }
    })
  }
}

if (findings.length === 0) {
  console.log('🧼 No raw HTML sinks in UI package source')
  process.exit(0)
}

console.error(`✖ ${findings.length} raw HTML sink(s) in UI package source:\n`)
for (const { path, line, sink, text } of findings) {
  console.error(`  ${path}:${line}  ${sink.name}`)
  console.error(`    ${text}`)
  console.error(`    → use ${sink.fix}; untrusted names reach these components\n`)
}
process.exit(1)
