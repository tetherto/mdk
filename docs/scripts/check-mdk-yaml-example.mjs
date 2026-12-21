#!/usr/bin/env node
// CI gate: the annotated `mdk.yaml` on docs/reference/setup/mdk-yaml.md is the
// file the CLI generates for a new project with the bundled avalon Worker and a
// `site` app, and every block under `spec` carries a numbered note. In CI it runs
// as the "the reference page ..." tests in test/check-mdk-yaml-example.test.mjs
// (`npm run test:scripts`), where a failure shows as a test diff; run this script
// for the full list of errors.
//
//   node docs/scripts/check-mdk-yaml-example.mjs           # the reference page
//   node docs/scripts/check-mdk-yaml-example.mjs <page.md> # a draft of it, from the repo root
//
// Print the file the CLI generates, to copy into the page:
//
//   node -e "import('./docs/scripts/check-mdk-yaml-example.mjs').then(m => m.generateStack()).then(console.log)"
//
// When it fails: if your PR changed the CLI on purpose, copy the new file into the
// yaml block and update its `### [n]` notes. If your PR changed only the page, make
// the page match. If neither, the CLI changed by accident: fix the CLI.
//
// The checks:
//
// 1. The page holds exactly one ```yaml block.
// 2. That block loads with the CLI's own loader (loadStackSpec in
//    packages/cli/src/lib/spec.ts), so the page can't pass where `mdk run` would
//    fail. An unset `${VAR}` fails: the CLI never writes one, so remove it.
// 3. Parsed, it equals the file the commands generate: buildStackSpec as
//    `mdk onboard` calls it, then the functions behind
//    `mdk add worker --path backend/workers/miners/avalon` (addPackage) and
//    `mdk create app site` (createApp, without npm install). `mdk onboard` itself
//    is not driven: it needs a terminal and installs packages and skills.
//    `mdk rbac init` is left out: on this stack every binding and the site grant
//    already exist, so it changes nothing, and it tries to reach a running Kernel.
//    `spec.workers[].package` is a path relative to the project, so it differs by
//    machine: both sides only have to hold a relative path there.
// 4. Refs: every top-level key under `spec` carries a `# [n]` comment in the
//    block, every `[n]` has one `### [n] ...` heading, every heading has a marker,
//    and no marker or heading repeats.
// 5. The "Keys the CLI doesn't write" table: in a row whose first cell starts with a
//    `spec.` path, no such path exists in the generated file (`[]` stands for any list item, and
//    `path: value` also matches the value). This proves the CLI doesn't write the key, not that
//    the key is real: a misspelt path such as `spec.apps[].mout` passes.
//
// Exit codes: 0 the page passes; 1 it does not.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { parse, stringify } from 'yaml'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** The page that owns the example, relative to the repo root. */
export const PAGE = 'docs/reference/setup/mdk-yaml.md'

/** The Worker the reference page declares with `mdk add worker --path`. */
export const WORKER_PATH = 'backend/workers/miners/avalon'

/** The app the reference page scaffolds with `mdk create app`. */
export const APP_NAME = 'site'

const cliModules = {}
function loadCli (file) {
  cliModules[file] ??= tsImport(pathToFileURL(path.join(REPO_ROOT, 'packages/cli/src/lib', file)).href, import.meta.url)
  return cliModules[file]
}

/**
 * A copy of what onboard.ts passes to buildStackSpec with default answers: its
 * fixed ports, the default stack name, and no Workers or apps selected. Update it
 * when onboard.ts changes them.
 */
const ONBOARD_ANSWERS = { stackName: 'my-stack', gatewayPort: 3847, kernelPort: 3848, workerBasePort: 3850, workerPackages: [], appPackages: [] }

/** What `mdk onboard` writes, from buildStackSpec with no Workers or apps. */
async function onboardSpec () {
  const { buildStackSpec } = await loadCli('spec.ts')
  return buildStackSpec(ONBOARD_ANSWERS)
}

let generated
/**
 * The `mdk.yaml` text the guide's commands leave in a new project: `mdk onboard`,
 * `mdk add worker --path <avalon>`, `mdk create app site`. Built once per process.
 */
export function generateStack () {
  generated ??= (async () => {
    const fail = (msg) => { throw new Error(`could not generate mdk.yaml (a CLI or repo problem, not the page): ${msg}`) }
    const [{ addPackage }, { createApp }] = await Promise.all([loadCli('add-package.ts'), loadCli('app-scaffold.ts')])
    const dir = mkdtempSync(path.join(tmpdir(), 'check-mdk-yaml-gen-'))
    try {
      // onboard.ts writes `toYaml(spec)` with the same `yaml` package.
      writeFileSync(path.join(dir, 'mdk.yaml'), stringify(await onboardSpec()))
      const worker = await addPackage({ kind: 'worker', source: '', dir, path: path.join(REPO_ROOT, WORKER_PATH) })
      if (!worker.ok) fail(`mdk add worker --path ${WORKER_PATH}: ${worker.message}`)
      const app = createApp({ name: APP_NAME, parentDir: dir, install: false })
      if (!app.ok) fail(`mdk create app ${APP_NAME}: ${app.message} ${app.detail ?? ''}`.trim())
      return readFileSync(path.join(dir, 'mdk.yaml'), 'utf8')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })()
  return generated
}

/** The single ```yaml block in `markdown`; throws unless there is exactly one. */
export function extractExample (markdown) {
  const blocks = [...markdown.matchAll(/^```ya?ml[^\n]*\n([\s\S]*?)^```/gm)].map(m => m[1])
  if (blocks.length !== 1) throw new Error(`expected exactly one yaml block, found ${blocks.length}`)
  return blocks[0]
}

/** -> { ok, errors }: the CLI loader's verdict on `yamlText`. */
export async function checkExample (yamlText) {
  const { loadStackSpec } = await loadCli('spec.ts')
  const dir = mkdtempSync(path.join(tmpdir(), 'check-mdk-yaml-'))
  try {
    writeFileSync(path.join(dir, 'mdk.yaml'), yamlText)
    loadStackSpec(dir)
    return { ok: true, errors: [] }
  } catch (err) {
    return { ok: false, errors: [err.message.replaceAll(dir, '<project>')] }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const isRelativePath = (value) => typeof value === 'string' && value.startsWith('.')

/** Each place `page` and `want` differ, as `<path>: ...` lines. */
function differences (page, want, at, out) {
  const show = (v) => (v === undefined ? 'nothing' : JSON.stringify(v))
  const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  if (Array.isArray(page) && Array.isArray(want)) {
    if (page.length !== want.length) out.push(`${at}: the page lists ${page.length} items; the CLI writes ${want.length}`)
    for (let i = 0; i < Math.min(page.length, want.length); i++) differences(page[i], want[i], `${at}[${i}]`, out)
  } else if (isMap(page) && isMap(want)) {
    for (const key of new Set([...Object.keys(want), ...Object.keys(page)])) {
      differences(page[key], want[key], at ? `${at}.${key}` : key, out)
    }
  } else if (/^spec\.workers\[\d+\]\.package$/.test(at) && isRelativePath(page) && isRelativePath(want)) {
    // A path relative to the project: differs by machine, compared as "a relative path".
  } else if (JSON.stringify(page) !== JSON.stringify(want)) {
    out.push(`${at}: the page has ${show(page)}; the CLI writes ${show(want)}`)
  }
  return out
}

/** -> errors: where the parsed `yamlText` differs from the file the guide's commands generate. */
export async function compareWithGenerated (yamlText) {
  return differences(parse(yamlText), parse(await generateStack()), '', [])
}

/**
 * -> errors: the `# [n]` refs in the page's yaml block against its `### [n]`
 * headings. Each top-level key under `spec` needs a marker somewhere in its block.
 */
export function refProblems (markdown) {
  const errors = []
  const lines = extractExample(markdown).split('\n')
  const markers = []
  const markersByKey = new Map()
  let key = null
  let inSpec = false
  for (const line of lines) {
    if (/^\S/.test(line)) inSpec = /^spec:/.test(line)
    const top = inSpec && /^ {2}([A-Za-z]+):/.exec(line)
    if (top) {
      key = top[1]
      markersByKey.set(key, [])
    } else if (!inSpec || /^ ?\S/.test(line)) {
      key = null
    }
    const marker = /#\s*\[(\d+)\]\s*$/.exec(line)
    if (!marker) continue
    markers.push(marker[1])
    if (key) markersByKey.get(key).push(marker[1])
  }
  const headings = [...markdown.matchAll(/^###\s+\[(\d+)\]/gm)].map(m => m[1])
  for (const [k, found] of markersByKey) if (!found.length) errors.push(`spec.${k} has no # [n] ref in the yaml block`)
  const repeated = (list) => [...new Set(list.filter((n, i) => list.indexOf(n) !== i))]
  for (const n of repeated(markers)) errors.push(`ref [${n}] is used more than once in the yaml block`)
  for (const n of repeated(headings)) errors.push(`ref [${n}] has more than one ### [${n}] heading`)
  for (const n of new Set(markers)) if (!headings.includes(n)) errors.push(`ref [${n}] has no ### [${n}] heading`)
  for (const n of new Set(headings)) if (!markers.includes(n)) errors.push(`heading ### [${n}] has no # [${n}] ref in the yaml block`)
  return errors
}

const KEYS_HEADING = "## Keys the CLI doesn't write"

/** The values at a `spec.a[].b` path in `root`, where `[]` stands for every list item. */
function valuesAt (root, keyPath) {
  let nodes = [root]
  for (const segment of keyPath.split('.')) {
    const name = segment.replace(/\[\]$/, '')
    nodes = nodes.map(n => (n !== null && typeof n === 'object' ? n[name] : undefined)).filter(v => v !== undefined)
    if (segment.endsWith('[]')) nodes = nodes.flatMap(n => (Array.isArray(n) ? n : []))
  }
  return nodes
}

/**
 * -> errors: each `spec.` path (optionally `path: value`) in the first cell of the
 * "Keys the CLI doesn't write" table that the generated file in fact holds.
 */
export async function unwrittenKeyProblems (markdown) {
  const start = markdown.indexOf(`${KEYS_HEADING}\n`)
  if (start === -1) return [`the page has no "${KEYS_HEADING}" table`]
  const end = markdown.indexOf('\n## ', start + KEYS_HEADING.length)
  const section = markdown.slice(start, end === -1 ? undefined : end)
  const want = parse(await generateStack())
  const errors = []
  for (const row of section.split('\n').filter(line => line.startsWith('|'))) {
    const spans = [...(row.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1])
    // A row led by something else, such as `${VAR}` in `spec.gateway.config`, describes a value, not a key.
    if (!spans[0]?.startsWith('spec.')) continue
    for (const span of spans) {
      const [keyPath, value] = span.split(/:\s+/)
      const found = valuesAt(want, keyPath)
      const written = value === undefined ? found.length > 0 : found.some(v => String(v) === value)
      if (written) errors.push(`\`${span}\` is in the keys-the-CLI-doesn't-write table, but the CLI writes it`)
    }
  }
  return errors
}

async function main (argv) {
  const file = path.resolve(REPO_ROOT, argv[0] ?? PAGE)
  const rel = path.relative(REPO_ROOT, file)
  const md = readFileSync(file, 'utf8')
  const errors = []
  try {
    const yamlText = extractExample(md)
    errors.push(...(await checkExample(yamlText)).errors)
    errors.push(...(await compareWithGenerated(yamlText)))
    errors.push(...refProblems(md))
    errors.push(...(await unwrittenKeyProblems(md)))
  } catch (err) {
    errors.push(err.message)
  }
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${rel}`)
  for (const e of errors) console.log(`  error: ${e}`)
  return errors.length ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
