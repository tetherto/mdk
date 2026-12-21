import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../src/skills/mdk-worker/scripts/worker-smoke.mjs', import.meta.url))

// A one-channel worker whose smoke.config.js setup() returns `spec`.
function worker (spec) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-worker-smoke-'))
  fs.mkdirSync(path.join(dir, 'src'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'smoke-rig', version: '0.1.0' }))
  fs.writeFileSync(path.join(dir, 'mdk-contract.json'), JSON.stringify({
    metadata: { provider: 'test', deviceFamily: 'miner', brand: 'Smoke', modelsSupported: ['S1'], overview: 'Fixture.' },
    capabilities: {
      telemetry: [{ name: 'power', type: 'number', handler: 'src/power.js', description: 'W' }],
      commands: [],
      health: { supportedStates: ['OK'] },
      errors: {}
    }
  }))
  fs.writeFileSync(path.join(dir, 'src', 'power.js'), "'use strict'\nmodule.exports = () => 1200\n")
  fs.writeFileSync(path.join(dir, 'smoke.config.js'), `'use strict'\nexports.setup = async () => (${spec})\n`)
  return dir
}

const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, dir, ...args], { encoding: 'utf8', timeout: 30_000 })

describe('worker-smoke.mjs teardown', () => {
  it('passes a setup() that returns a teardown(), and runs it', () => {
    const dir = worker("{ config: {}, teardown: () => require('fs').writeFileSync(__dirname + '/stopped', '') }")
    const result = run(dir)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /SMOKE PASS/)
    assert.ok(fs.existsSync(path.join(dir, 'stopped')))
  })

  it('fails a setup() that returns no teardown(), as mdk validate worker --smoke does', () => {
    const result = run(worker('{ config: {} }'))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /FAIL {2}setup\(\) returns a teardown\(\) that stops the mock — ERR_SMOKE_NO_TEARDOWN: .*plain device opts with --config/)
  })

  it('refuses a setup() that returns no spec object by name, not with a TypeError', () => {
    const result = run(worker('undefined'))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /^ERR_SMOKE_CONFIG_INVALID: setup\(\) must return an object/m)
  })

  it('asks no teardown of plain device opts, which start no mock', () => {
    const dir = worker('{ config: {} }')
    fs.writeFileSync(path.join(dir, 'opts.json'), '{}')
    fs.writeFileSync(path.join(dir, 'opts.js'), 'module.exports = {}\n')
    for (const config of ['{}', path.join(dir, 'opts.json'), path.join(dir, 'opts.js')]) {
      const result = run(dir, '--config', config)
      assert.equal(result.status, 0, result.stderr)
    }
  })
})
