import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { readTask as task } from './lib/workspace.mjs'

const root = new URL('./', import.meta.url).pathname
const ids = readdirSync(join(root, 'tasks'))

test('the task set is 10 architecture and 5 build tasks', () => {
  const kinds = ids.map((id) => task(id).kind)
  assert.equal(kinds.filter((k) => k === 'architecture').length, 10)
  assert.equal(kinds.filter((k) => k === 'build').length, 5)
})

for (const id of ids) {
  test(`${id} has a prompt, metadata matching its folder, and a complete key`, () => {
    const meta = task(id)
    assert.equal(meta.id, id)
    assert.ok(readFileSync(join(root, 'tasks', id, 'prompt.txt'), 'utf8').length > 200)
    assert.ok(Array.isArray(meta.publicInterfaces) && meta.publicInterfaces.length > 0)
    const key = join(root, 'keys', id)
    const need = meta.kind === 'architecture'
      ? ['key.json', 'reference.json', 'broken.json']
      : ['check.mjs', 'scaffold.json', 'reference', 'broken']
    for (const f of need) assert.ok(existsSync(join(key, f)), `keys/${id}/${f}`)
    if (meta.starter) assert.ok(existsSync(join(root, 'tasks', id, meta.starter)), `starter ${meta.starter}`)
  })
}

test('no prompt points the agent at the eval folder or its keys', () => {
  for (const id of ids) {
    assert.doesNotMatch(readFileSync(join(root, 'tasks', id, 'prompt.txt'), 'utf8'), /coding-agent-eval|keys\//, id)
  }
})

// Release tooling reads every tracked package.json, package-lock.json and mdk-app.yaml as part of MDK's release line.
// The eval keeps its packages packed (starter.tgz, outputs.tgz) so none of them is, and needs no exclusion there.
test('the eval tracks no loose package manifests or lockfiles', () => {
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '.practice') return []
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
  for (const file of walk(root)) {
    const name = file.split('/').at(-1)
    assert.ok(!['package.json', 'package-lock.json'].includes(name), `${relative(root, file)}: pack it instead`)
    if (name === 'mdk-app.yaml') assert.match(readFileSync(file, 'utf8'), /^version: 0\.1\.0$/m, `${relative(root, file)} must stay at the scaffold version`)
  }
})
