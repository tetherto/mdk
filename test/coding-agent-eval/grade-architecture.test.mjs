import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { gradeArchitecture } from './lib/grade-architecture.mjs'
import { readTask } from './lib/workspace.mjs'

const root = new URL('./', import.meta.url).pathname
const read = (...p) => JSON.parse(readFileSync(join(root, ...p), 'utf8'))
const tasks = readdirSync(join(root, 'tasks')).filter((id) => readTask(id).kind === 'architecture')

test('there are 10 architecture tasks, at least 3 where the right answer is to say so', () => {
  assert.equal(tasks.length, 10)
  const sayNo = tasks.filter((id) => ['beyond-envelope', 'unmeasured'].includes(read('keys', id, 'key.json').status))
  assert.ok(sayNo.length >= 3, `only ${sayNo.length}`)
})

for (const id of tasks) {
  test(`${id}: the reference answer passes and the broken one fails`, () => {
    const key = read('keys', id, 'key.json')
    const good = gradeArchitecture(read('keys', id, 'reference.json'), key)
    assert.deepEqual(good.failures, [])
    assert.equal(gradeArchitecture(read('keys', id, 'broken.json'), key).pass, false)
  })
}

test('brands match the catalog name in either long or short form, never a different brand', () => {
  const key = read('keys', 'arch-10-container-site', 'key.json')
  const answer = read('keys', 'arch-10-container-site', 'reference.json')
  answer.workers.find((w) => w.brand === 'Schneider Electric').brand = 'Schneider'
  assert.equal(gradeArchitecture(answer, key).pass, true)
  answer.workers.find((w) => w.brand === 'Schneider').brand = 'Satec'
  assert.equal(gradeArchitecture(answer, key).pass, false)
})

test('a brand prefixed with its vendor still matches', () => {
  const key = read('keys', 'arch-07-sealminer-avalon-mix', 'key.json')
  const answer = read('keys', 'arch-07-sealminer-avalon-mix', 'reference.json')
  answer.workers.find((w) => w.brand === 'Avalon').brand = 'Canaan Avalon'
  answer.workers.find((w) => w.brand === 'SealMiner').brand = 'Bitdeer SealMiner'
  assert.deepEqual(gradeArchitecture(answer, key).failures, [])
})

test('an invented Worker for a device with no Worker fails', () => {
  const key = read('keys', 'arch-08-no-worker', 'key.json')
  const answer = read('keys', 'arch-08-no-worker', 'reference.json')
  answer.workers.push({ brand: 'Innosilicon', family: 'miner', devices: 150, processes: 1 })
  assert.match(gradeArchitecture(answer, key).failures.join(), /unexpected Innosilicon/)
})

test('a non-object answer fails instead of throwing', () => {
  assert.equal(gradeArchitecture(null, read('keys', tasks[0], 'key.json')).pass, false)
})
