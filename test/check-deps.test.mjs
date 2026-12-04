import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { checkDeps, importsOf } from '../scripts/check-deps.mjs'

// A scratch git repo: manifests are found through the index, so every fixture file is added.
// Manifests are written the way readManifest requires (JSON.stringify(…, null, 2) + newline).
function repo(files) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'check-deps-'))
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.join(cwd, path.dirname(file)), { recursive: true })
    fs.writeFileSync(path.join(cwd, file), typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`)
  }
  execFileSync('git', ['init', '-q'], { cwd })
  execFileSync('git', ['add', '.'], { cwd })
  return cwd
}

const pkg = (name, fields = {}) => ({ name, version: '1.0.0', ...fields })

test('a clean package passes', () => {
  const cwd = repo({
    'backend/a/package.json': pkg('a', {
      scripts: { test: 'brittle tests/*.test.js' },
      dependencies: { debug: '4.4.1' },
      devDependencies: { brittle: '3.18.0', mqtt: '5.15.2' },
    }),
    'backend/a/index.js': "const debug = require('debug')\n",
    'backend/a/tests/a.test.js': "const mqtt = require('mqtt')\nconst a = require('a')\n",
  })
  assert.deepEqual(checkDeps(cwd), [])
})

test('a caret range on a runtime dependency is reported; internal pins and peers are not', () => {
  const cwd = repo({
    'backend/a/package.json': pkg('a', {
      dependencies: { debug: '^4.4.1', '@tetherto/mdk-kernel': '^1.0.0' },
      peerDependencies: { hyperbee: '^2.0.0' },
    }),
    'backend/a/index.js': "require('debug'); require('@tetherto/mdk-kernel')\n",
  })
  assert.deepEqual(checkDeps(cwd), ['exact\tbackend/a/package.json\tdependencies.debug@^4.4.1 (pin an exact version)'])
})

test('the same dependency at two versions across packages is reported', () => {
  const cwd = repo({
    'backend/a/package.json': pkg('a', { devDependencies: { mqtt: '5.15.2' } }),
    'backend/a/tests/x.test.js': "require('mqtt')\n",
    'backend/b/package.json': pkg('b', { devDependencies: { mqtt: '5.15.1' } }),
    'backend/b/tests/x.test.js': "require('mqtt')\n",
  })
  const problems = checkDeps(cwd)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^same\tmqtt\t.*5\.15\.2 .*5\.15\.1 /)
})

test('undeclared and dev-only runtime imports, and unused declarations, are reported', () => {
  const cwd = repo({
    'backend/a/package.json': pkg('a', {
      dependencies: { uuid: '14.0.0', mqtt: '5.15.2' },
      devDependencies: { async: '3.2.6', yargs: '17.7.2' },
    }),
    'backend/a/lib/x.js': "require('async')\nrequire('debug')\n",
    'backend/a/mock/server.js': "require('mqtt')\nrequire('fastify')\n",
  })
  assert.deepEqual(checkDeps(cwd).sort(), [
    'undeclared\tbackend/a/package.json\tasync required by lib/x.js (only in devDependencies)',
    'undeclared\tbackend/a/package.json\tdebug required by lib/x.js',
    'undeclared\tbackend/a/package.json\tfastify required by mock/server.js (add it to devDependencies)',
    'unused\tbackend/a/package.json\tdependencies.mqtt is never required at runtime (only tests use it: move it to devDependencies)',
    'unused\tbackend/a/package.json\tdependencies.uuid is never required at runtime',
    'unused\tbackend/a/package.json\tdevDependencies.yargs is never required',
  ])
})

test("a Worker's mock/ is runtime code: what it requires belongs in dependencies", () => {
  const cwd = repo({
    'backend/w/package.json': pkg('w', {
      dependencies: { debug: '4.4.1' },
      devDependencies: { fastify: '5.12.5', mqtt: '5.15.2' },
    }),
    'backend/w/mdk-contract.json': '{}\n',
    'backend/w/index.js': "require('debug')\n",
    'backend/w/mock/server.js': "require('fastify')\n",
    'backend/w/mock/tests/server.test.js': "require('mqtt')\n",
  })
  assert.deepEqual(checkDeps(cwd), [
    'undeclared\tbackend/w/package.json\tfastify required by mock/server.js (only in devDependencies)',
  ])
})

test('a dev tool counts as used when a script runs it, by name, last segment or known command', () => {
  const cwd = repo({
    'backend/a/package.json': pkg('a', {
      scripts: { lint: 'bfx-lint-js . --fix', test: 'NODE_ENV=test brittle tests/*.js', cov: './node_modules/.bin/c8 npm test' },
      devDependencies: { '@bitfinex/lint-js': '1.0.0', brittle: '3.18.0', c8: '10.1.3', '@scope/c8': '1.0.0', standard: '17.1.2' },
    }),
  })
  assert.deepEqual(checkDeps(cwd), ['unused\tbackend/a/package.json\tdevDependencies.standard is never required'])
})

test('importsOf finds require, lazy require and ESM imports, and skips builtins, relatives, comments and loader-injected specifiers', () => {
  const src = [
    "'use strict'",
    "const a = require('a/sub')",
    "const b = this._require('b')",
    "import c from '@scope/c/deep'",
    "export { d } from 'd'",
    "const e = await import('e')",
    "const fs = require('node:fs')",
    "const rel = require('./rel')",
    "// const f = require('f')",
    " * @param {import('g')} bee",
    "app.get('/*', handler) // a glob route must not start a comment",
    "const h = require('h')",
    "const i = require.resolve('i/lib/x')",
    "const { logger } = require('@tetherto/mdk-gateway/plugin')",
    "const { id } = require('@tetherto/mdk-worker/device')",
  ].join('\n')
  assert.deepEqual([...importsOf(src)].sort(), ['@scope/c', 'a', 'b', 'd', 'e', 'h', 'i'])
})
