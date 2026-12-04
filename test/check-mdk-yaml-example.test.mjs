import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

import {
  APP_NAME,
  PAGE,
  checkExample,
  compareWithGenerated,
  extractExample,
  generateStack,
  refProblems,
  unwrittenKeyProblems
} from '../docs/scripts/check-mdk-yaml-example.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const minimal = [
  'apiVersion: mdk/v1',
  'kind: Stack',
  'metadata:',
  '  name: my-site',
  'spec:',
  '  kernel:',
  '    port: 3848',
  '  gateway:',
  '    port: 3847',
  ''
].join('\n')

const page = (...blocks) => ['# Page', '', ...blocks.map(b => '```yaml\n' + b + '```\n')].join('\n')

/** A page whose yaml block carries `# [n]` refs, with one `### [n]` heading per entry of `headings`. */
const refPage = (yaml, headings) => page(yaml) + headings.map(n => `\n### [${n}] Note\n\nText.\n`).join('')

const annotated = [
  'apiVersion: mdk/v1',
  'kind: Stack',
  'spec:',
  '  kernel:',
  '    port: 3848 # [1]',
  '  gateway: # [2]',
  '    port: 3847',
  ''
].join('\n')

test('extractExample: returns the one yaml block on the page', () => {
  assert.equal(extractExample(page(minimal)), minimal)
})

test('extractExample: a page with no yaml block, or with a second copy, is refused', () => {
  assert.throws(() => extractExample('# Page\n\n```bash\nmdk run\n```\n'), /exactly one/)
  assert.throws(() => extractExample(page(minimal, minimal)), /exactly one/)
})

test('checkExample: the minimal example loads through the CLI parser', async () => {
  const r = await checkExample(minimal)
  assert.deepEqual(r.errors, [])
  assert.equal(r.ok, true)
})

test('checkExample: an example without apiVersion fails with the CLI loader message', async () => {
  const r = await checkExample(minimal.replace('apiVersion: mdk/v1\n', ''))
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('apiVersion')), r.errors.join('\n'))
})

test('checkExample: an unset ${VAR} in the example stops the load', async () => {
  const r = await checkExample(minimal.replace('    port: 3847', '    port: 3847\n    config:\n      token: ${MDK_GATE_UNSET_VAR}'))
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('MDK_GATE_UNSET_VAR')), r.errors.join('\n'))
})

test('generateStack: onboard, then the avalon Worker by path, then the site app with its grant', async () => {
  const doc = parse(await generateStack())
  assert.equal(doc.spec.workers.length, 1)
  assert.equal(doc.spec.workers[0].name, 'avalon')
  assert.equal(doc.spec.workers[0].config.devices[0].id, 'avalon-0')
  assert.deepEqual(doc.spec.apps.map(a => [a.name, a.serviceAccount]), [[APP_NAME, `app:${APP_NAME}`]])
  assert.ok(doc.spec.rbac.roles.some(r => r.name === `app-${APP_NAME}`))
})

test('compareWithGenerated: the generated file matches itself, whatever relative path the package has', async () => {
  const text = await generateStack()
  assert.deepEqual(await compareWithGenerated(text), [])
  const moved = text.replace(/^( {6}package: )\.\S*$/m, '$1../somewhere/else/avalon')
  assert.notEqual(moved, text)
  assert.deepEqual(await compareWithGenerated(moved), [])
})

test('compareWithGenerated: a changed value, a missing key or an extra key fails, naming its path', async () => {
  const text = await generateStack()
  const changed = await compareWithGenerated(text.replace('port: 31737', 'port: 49737'))
  assert.ok(changed.some(e => e.startsWith('spec.network.dht.port:')), changed.join('\n'))
  const missing = await compareWithGenerated(text.replace(/^ {6}permissionsDigest: .*\n/m, ''))
  assert.ok(missing.some(e => e.startsWith('spec.apps[0].permissionsDigest:')), missing.join('\n'))
  const extra = await compareWithGenerated(text.replace('        mock: true\n', '        mock: true\n        telemetryPollIntervalMs: 60000\n'))
  assert.ok(extra.some(e => e.startsWith('spec.workers[0].config.telemetryPollIntervalMs:')), extra.join('\n'))
})

test('compareWithGenerated: another apiVersion, or a spec key the loader ignores, fails', async () => {
  const text = await generateStack()
  const version = await compareWithGenerated(text.replace('apiVersion: mdk/v1', 'apiVersion: mdk.example.io/v1'))
  assert.ok(version.some(e => e.startsWith('apiVersion:')), version.join('\n'))
  const renamed = await compareWithGenerated(text.replace(/^ {2}kernel:/m, '  kernal:'))
  assert.ok(renamed.some(e => e.startsWith('spec.kernal:')), renamed.join('\n'))
})

test('compareWithGenerated: a package that is not a relative path fails', async () => {
  const text = await generateStack()
  const r = await compareWithGenerated(text.replace(/^( {6}package: )\.\S*$/m, '$1"@tetherto/mdk-worker-avalon"'))
  assert.ok(r.some(e => e.startsWith('spec.workers[0].package:')), r.join('\n'))
})

test('refProblems: every spec key has a ref, and refs and headings pair up one to one', () => {
  assert.deepEqual(refProblems(refPage(annotated, [1, 2])), [])
})

test('refProblems: a spec key without a ref fails', () => {
  const r = refProblems(refPage(annotated.replace('  gateway: # [2]', '  gateway:'), [1]))
  assert.deepEqual(r, ['spec.gateway has no # [n] ref in the yaml block'])
})

test('refProblems: a ref without a heading, and a heading without a ref, fail', () => {
  assert.deepEqual(refProblems(refPage(annotated, [1])), ['ref [2] has no ### [2] heading'])
  assert.deepEqual(refProblems(refPage(annotated, [1, 2, 3])), ['heading ### [3] has no # [3] ref in the yaml block'])
})

test('refProblems: a repeated ref or heading fails', () => {
  const twice = annotated.replace('    port: 3847', '    port: 3847 # [2]')
  assert.deepEqual(refProblems(refPage(twice, [1, 2])), ['ref [2] is used more than once in the yaml block'])
  assert.deepEqual(refProblems(refPage(annotated, [1, 2, 2])), ['ref [2] has more than one ### [2] heading'])
})

test('the reference page carries one example that the CLI parser accepts', async () => {
  const md = readFileSync(path.join(ROOT, PAGE), 'utf8')
  const r = await checkExample(extractExample(md))
  assert.deepEqual(r.errors, [])
})

test('the reference page example is the file the guide commands generate', async () => {
  const md = readFileSync(path.join(ROOT, PAGE), 'utf8')
  assert.deepEqual(await compareWithGenerated(extractExample(md)), [])
})

test('the reference page has a ref on every spec key and one note per ref', () => {
  const md = readFileSync(path.join(ROOT, PAGE), 'utf8')
  assert.deepEqual(refProblems(md), [])
})

const keysTable = (...keys) => [
  '## Keys the CLI doesn\'t write',
  '',
  '| Key | What it does | Taught by |',
  '| --- | --- | --- |',
  ...keys.map(k => `| ${k} | x | y |`),
  '',
  '## Next steps',
  '',
  '| `spec.mcp` | a table in another section is not read |',
  ''
].join('\n')

test('unwrittenKeyProblems: a row naming a key the CLI writes fails', async () => {
  assert.deepEqual(await unwrittenKeyProblems(keysTable('`spec.mcp`')), ['`spec.mcp` is in the keys-the-CLI-doesn\'t-write table, but the CLI writes it'])
  assert.deepEqual(await unwrittenKeyProblems(keysTable('`spec.workers[].config.mock`')), ['`spec.workers[].config.mock` is in the keys-the-CLI-doesn\'t-write table, but the CLI writes it'])
  assert.deepEqual(await unwrittenKeyProblems(keysTable('`spec.rbac.bindings[].subjects[].kind: ServiceAccount`')), ['`spec.rbac.bindings[].subjects[].kind: ServiceAccount` is in the keys-the-CLI-doesn\'t-write table, but the CLI writes it'])
})

test('unwrittenKeyProblems: full paths and values the CLI does not write pass', async () => {
  const md = keysTable('`spec.mcp.allowTools`', '`spec.rbac.bindings[].subjects[].kind: Group`', '`spec.workers[].config.metadata`, `spec.workers[].config.devices[].metadata`', '`${VAR}` in `spec.gateway.config`')
  assert.deepEqual(await unwrittenKeyProblems(md), [])
})

test('unwrittenKeyProblems: a page without the table fails', async () => {
  assert.deepEqual(await unwrittenKeyProblems('# Page\n'), ['the page has no "## Keys the CLI doesn\'t write" table'])
})

test('the reference page lists only keys the CLI does not write', async () => {
  const md = readFileSync(path.join(ROOT, PAGE), 'utf8')
  assert.deepEqual(await unwrittenKeyProblems(md), [])
})
