import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

import { KERNEL, check, coreNames, guideApps } from '../docs/scripts/check-pm2-services-example.mjs'

const require = createRequire(import.meta.url)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pm2-services-'))

test('the example, the PM2 file it writes, and the guide that runs it agree', () => {
  assert.deepEqual(check(), [])
})

test('coreNames: the names a script takes from @tetherto/mdk-core', () => {
  assert.deepEqual(coreNames("const { a, b: c, d } = require('@tetherto/mdk-core')"), ['a', 'b', 'd'])
})

test('guideApps: the PM2 apps the guide starts by name', () => {
  assert.deepEqual(guideApps('pm2 start ecosystem.config.js --only one\n\npm2 start ecosystem.config.js --only two,three\n'), ['one', 'two', 'three'])
})

test('kernel.js joins the bootstrap that MDK_DHT_BOOTSTRAP and MDK_DHT_HOST name, as the generated services do', () => {
  const out = execFileSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(KERNEL)}).dht))`], {
    env: { ...process.env, MDK_DHT_BOOTSTRAP: '127.0.0.1:31800', MDK_DHT_HOST: '127.0.0.1' }
  })
  assert.deepEqual(JSON.parse(out), { bootstrap: ['127.0.0.1:31800'], dhtHost: '127.0.0.1' })
})

test('kernel.js writes a topic file when there is none, and keeps one that is there', () => {
  const { ensureTopicFile } = require(KERNEL)
  const file = path.join(tmp(), 'mdk', '.dht-topic')
  ensureTopicFile(file)
  const topic = fs.readFileSync(file, 'utf8')
  assert.match(topic, /^[0-9a-f]{64}$/)
  ensureTopicFile(file)
  assert.equal(fs.readFileSync(file, 'utf8'), topic)
})

test('kernel.js uses a topic file that appears after its check, and leaves no temporary file', (t) => {
  const { ensureTopicFile } = require(KERNEL)
  const dir = tmp()
  const file = path.join(dir, '.dht-topic')
  const theirs = 'ab'.repeat(32)
  fs.writeFileSync(file, theirs)
  // Another process writes the file between kernel.js's check and its own write.
  t.mock.method(fs, 'existsSync', () => false)
  ensureTopicFile(file)
  t.mock.restoreAll()
  assert.equal(fs.readFileSync(file, 'utf8'), theirs)
  assert.deepEqual(fs.readdirSync(dir), ['.dht-topic'])
})
