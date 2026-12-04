import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildCatalog, render } from '../docs/scripts/generate-package-catalog.mjs'

function fixture (files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'package-catalog-'))
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return root
}

test('an integration takes its section, name, purpose, and models from its contract', () => {
  const root = fixture({
    'backend/workers/miners/x/package.json': { name: '@t/x', description: 'Miner X' },
    'backend/workers/miners/x/plugin/mdk-contract.json': {
      metadata: { deviceFamily: 'miner', brand: 'Xminer', modelsSupported: ['A1', 'A2'], overview: 'Controls Xminer miners over HTTP. Mind the fans.' }
    },
    'backend/workers/miners/x/README.md': '# X'
  })

  const { entries, errors } = buildCatalog(root, ['backend/workers/miners/x/package.json'])

  assert.deepEqual(errors, [])
  assert.deepEqual(entries, [{
    group: 'Extensions',
    section: 'Miners',
    name: '@t/x',
    label: 'Xminer',
    purpose: 'Controls Xminer miners over HTTP.',
    availability: 'publishable',
    docs: 'backend/workers/miners/x/README.md',
    models: ['A1', 'A2'],
    exports: null
  }])
})

test('unlistable packages are reported', () => {
  const root = fixture({
    'backend/core/a/package.json': { name: '@t/a', private: true },
    'backend/core/b/package.json': { name: '@t/a', description: 'same name' },
    'backend/workers/miners/c/package.json': { name: '@t/c', description: 'c' },
    'backend/workers/miners/c/mdk-contract.json': '{ not json'
  })
  const manifests = ['backend/core/a', 'backend/core/b', 'backend/workers/miners/c']
    .map((dir) => `${dir}/package.json`)

  const { entries, errors } = buildCatalog(root, manifests)

  assert.equal(errors.length, 3)
  assert.equal(errors[0], 'backend/core/a/package.json: missing description')
  assert.equal(errors[1], 'backend/core/b/package.json: duplicate package name @t/a')
  assert.match(errors[2], /^backend\/workers\/miners\/c\/package\.json: mdk-contract\.json: /)
  assert.deepEqual(entries.map((e) => e.name), ['@t/a', '@t/a', '@t/c'])
})

test('render keeps the ref a package link already has and writes main for a new package', () => {
  const entry = (name, docs) => ({ group: 'Core', section: null, name, purpose: 'Core', availability: 'publishable', docs, models: [] })
  const existing = '<!-- docs@tether.io: mdk-core → https://github.com/tetherto/mdk/blob/v0.14.0/backend/core/kernel/README.md -->'
  const out = render([entry('@tetherto/mdk-core', 'backend/core/kernel/README.md'), entry('@tetherto/mdk-new', 'backend/core/new/README.md')], existing)
  assert.match(out, /docs@tether\.io: mdk-core → https:\/\/github\.com\/tetherto\/mdk\/blob\/v0\.14\.0\/backend\/core\/kernel\/README\.md -->/)
  assert.match(out, /docs@tether\.io: mdk-new → https:\/\/github\.com\/tetherto\/mdk\/blob\/main\/backend\/core\/new\/README\.md -->/)
  assert.equal(render([entry('@tetherto/mdk-core', 'backend/core/kernel/README.md')]).includes('/blob/main/backend/core/kernel/README.md'), true)
})

test('export subpaths are the keys of the exports map, and its sugar forms open the root alone', () => {
  const root = fixture({
    'backend/core/map/package.json': { name: '@t/map', description: 'm', exports: { './plugin': './plugin.js', './internal/*': null, './package.json': './package.json' } },
    'backend/core/string/package.json': { name: '@t/string', description: 's', exports: './index.js' },
    'backend/core/conditions/package.json': { name: '@t/conditions', description: 'c', exports: { import: './index.mjs', default: './index.js' } },
    'backend/core/array/package.json': { name: '@t/array', description: 'a', exports: ['./index.js'] },
    'backend/core/open/package.json': { name: '@t/open', description: 'o', main: 'index.js' },
    'backend/core/null/package.json': { name: '@t/null', description: 'n', exports: null },
    'backend/core/empty/package.json': { name: '@t/empty', description: 'e', exports: {} },
    'backend/core/shut/package.json': { name: '@t/shut', description: 's', exports: { './a': null } }
  })
  const manifests = ['array', 'conditions', 'empty', 'map', 'null', 'open', 'shut', 'string'].map((dir) => `backend/core/${dir}/package.json`)

  const { entries, errors } = buildCatalog(root, manifests)

  assert.deepEqual(errors, [])
  assert.deepEqual(entries.map((e) => [e.name, e.exports]), [
    ['@t/array', ['.']],
    ['@t/conditions', ['.']],
    ['@t/empty', []],
    ['@t/map', ['./plugin', './package.json']],
    ['@t/null', null],
    ['@t/open', null],
    ['@t/shut', []],
    ['@t/string', ['.']]
  ])
})

test('render tables the subpaths of each package with an exports map and skips the rest', () => {
  const entry = (name, exports) => ({ group: 'Core', section: null, name, purpose: 'Core', availability: 'publishable', docs: `backend/core/${name.slice(3)}/README.md`, models: [], exports })
  const out = render([entry('@t/kernel', ['.', './dht']), entry('@t/open', null), entry('@t/shut', [])])

  assert.match(out, /^## Export subpaths$/m)
  assert.equal(out.includes('| [`@t/kernel`][kernel] | `.`, `./dht` |\n'), true)
  assert.equal(out.match(/\[`@t\/open`\]\[open\]/g).length, 1)
  assert.equal(out.match(/^\[kernel\]: /gm).length, 1)
  assert.equal(out.includes('| [`@t/shut`][shut] | `None` |\n'), true)
  assert.equal(render([entry('@t/open', null)]).includes('## Export subpaths'), false)
})
